"""Reconcile a SQLite backup against a fresh, local PostgreSQL 17 cutover rehearsal."""
from __future__ import annotations

import argparse
from contextlib import closing
from datetime import datetime, timezone
from decimal import Decimal
import hashlib
import hmac
import json
import os
from pathlib import Path
import sqlite3
import sys
from urllib.parse import urlsplit

from app.db import _import_psycopg
from app.migrations import verify_migrations_current
from app.policies import BASELINE_USER_CAPABILITIES
from scripts.backup_restore import compute_sha256

# Parent tables precede children. Runtime sessions are deliberately invalidated
# at the boundary. The legacy backup remains the historical record.
TABLES = (
    "users", "workspaces", "workspace_memberships", "tax_identities",
    "email_verification_tokens", "password_reset_tokens", "auth_rate_limits",
    "user_security_roles", "user_feature_entitlements", "runtime_settings",
    "offerings", "purchases", "inventory_batches", "inventory_pools",
    "sales", "sale_lines", "stock_movements", "cash_movements", "idempotency_keys",
    "pricing_decisions", "audit_events", "v3_pending_business_names",
    "v3_workspace_profiles", "v3_worksheets", "v3_workbooks", "v3_batch_expiry",
    "creative_assets", "creative_image_attempts", "poster_drafts", "catalog_versions", "transaction_reversals",
)
LOCAL_ONLY = {"local_migration_markers", "sessions"}
ISOLATED_DATABASES = {"marketstudio_sqlite_transfer_test", "marketstudio_sqlite_fixture_test"}
LOOPBACK = {"127.0.0.1", "::1"}


class TransferError(Exception):
    """A precondition or reconciliation failure safe to report without row data."""


def _cast(value, kind):
    if value is None:
        return None
    if kind == "boolean":
        if type(value) is bool or type(value) is int and value in (0, 1):
            return bool(value)
        raise ValueError("invalid boolean")
    if kind in ("smallint", "integer", "bigint"):
        if type(value) is not int:
            raise ValueError("invalid integer")
        return value
    if kind == "numeric":
        if type(value) not in (Decimal, int, str, float):
            raise ValueError("invalid number")
        number = Decimal(str(value))
        if not number.is_finite():
            raise ValueError("non-finite number")
        return number
    if kind == "timestamp with time zone":
        parsed = value if isinstance(value, datetime) else datetime.fromisoformat(value)
        return (parsed if parsed.tzinfo else parsed.replace(tzinfo=timezone.utc)).astimezone(timezone.utc)
    if kind == "bytea" and isinstance(value, (bytes, bytearray, memoryview)):
        return bytes(value)
    if kind == "text" and isinstance(value, str):
        return value
    raise ValueError("unsupported value or column type")


def _canonical(value):
    if isinstance(value, Decimal):
        fixed = format(value, "f")
        return (fixed.rstrip("0").rstrip(".") if "." in fixed else fixed) if value else "0"
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, bytes):
        return hashlib.sha256(value).hexdigest()
    return value


def _row_digest(row):
    # Compare row multisets without writing hashes or sensitive row values to any log.
    return hashlib.sha256(json.dumps([_canonical(v) for v in row], ensure_ascii=True).encode()).digest()


def _transfer_table(source, target, table, sql):
    sqlite_cols = [row[1] for row in source.execute("SELECT * FROM pragma_table_info(?)", (table,))]
    pg_cols = {name: (kind, nullable, default) for name, kind, nullable, default in target.execute("""
        SELECT column_name, data_type, is_nullable, column_default
        FROM information_schema.columns WHERE table_schema = 'public' AND table_name = %s
    """, (table,))}
    if set(sqlite_cols) - pg_cols.keys() or any(
        nullable == "NO" and default is None and name not in sqlite_cols
        for name, (_, nullable, default) in pg_cols.items()
    ):
        raise TransferError(f"Kolom sumber dan target perlu pemetaan eksplisit pada tabel {table}.")

    # Column names come from SQLite metadata and must exist in PostgreSQL.
    pg_columns = sql.SQL(", ").join(map(sql.Identifier, sqlite_cols))
    pg_table = sql.Identifier("public", table)
    sqlite_projection = ", ".join('"' + name.replace('"', '""') + '"' for name in sqlite_cols)
    kinds = [pg_cols[name][0] for name in sqlite_cols]
    expected = []
    try:
        with target.cursor().copy(sql.SQL("COPY {} ({}) FROM STDIN").format(pg_table, pg_columns)) as transfer:
            for row in source.execute(f'SELECT {sqlite_projection} FROM "{table}"'):
                converted = tuple(_cast(value, kind) for value, kind in zip(row, kinds, strict=True))
                expected.append(_row_digest(converted))
                transfer.write_row(converted)
        with target.cursor(name=f"reconcile_{table}") as cursor:
            cursor.execute(sql.SQL("SELECT {} FROM {}").format(pg_columns, pg_table))
            observed = [
                _row_digest(tuple(_cast(value, kind) for value, kind in zip(row, kinds, strict=True)))
                for row in cursor
            ]
    except Exception:
        raise TransferError(f"Transfer atau konversi gagal pada tabel {table}. Transaksi dibatalkan.") from None
    if sorted(expected) != sorted(observed):
        raise TransferError(f"Rekonsiliasi per baris gagal pada tabel {table}. Transaksi dibatalkan.")
    return len(expected)


def transfer(source, target, database, checksum, sqlite_path, sql):
    target.execute("SET LOCAL search_path = public")
    db, version, matching_role = target.execute("""
        SELECT current_database(), current_setting('server_version_num')::int, current_user = session_user
    """).fetchone()
    if db != database or not 170000 <= version < 180000 or not matching_role:
        raise TransferError("Identitas database rehearsal atau versi PostgreSQL berbeda.")
    if not verify_migrations_current(target)[0]:
        raise TransferError("Skema target belum current hingga migration 0019.")
    if source.execute("PRAGMA integrity_check").fetchall() != [("ok",)] or source.execute("PRAGMA foreign_key_check").fetchone():
        raise TransferError("Integritas backup SQLite gagal.")
    tables = {row[0] for row in source.execute(
        "SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'sqlite_*'"
    )}
    if tables - set(TABLES) - LOCAL_ONLY or not {"users", "workspaces", "workspace_memberships"} <= tables:
        raise TransferError("Cakupan tabel SQLite belum dikenali. Perlukan pemetaan sebelum transfer.")
    all_target_tables = (*TABLES, "sessions", "private_demo_accounts")
    target.execute(sql.SQL("LOCK TABLE {} IN ACCESS EXCLUSIVE MODE").format(
        sql.SQL(", ").join(sql.Identifier("public", name) for name in all_target_tables)
    ))
    for table in all_target_tables:
        if target.execute(sql.SQL("SELECT 1 FROM {} LIMIT 1").format(sql.Identifier("public", table))).fetchone():
            raise TransferError("Target rehearsal harus kosong. Baris yang sudah ada dipertahankan.")

    counts = {table: _transfer_table(source, target, table, sql) for table in TABLES if table in tables}
    if "user_feature_entitlements" not in tables:
        # Replay the known baseline grant for a pre-entitlement schema. Current
        # sources instead keep the exact ACL, including missing and denied grants.
        non_ai = [f for f in BASELINE_USER_CAPABILITIES if not (f.startswith("ai.") or f == "creative.generate")]
        target.execute("""
            INSERT INTO user_feature_entitlements (user_id, feature_key, enabled)
            SELECT user_id, feature, TRUE FROM users CROSS JOIN unnest(%s::text[]) AS feature
        """, (non_ai,))
    if not hmac.compare_digest(compute_sha256(sqlite_path), checksum):
        raise TransferError("Backup berubah selama transfer. Transaksi dibatalkan.")
    orphaned = target.execute("""
        SELECT count(*) FROM workspaces w WHERE NOT EXISTS (
            SELECT 1 FROM workspace_memberships m JOIN users u ON u.user_id = m.actor_id
            WHERE m.workspace_id = w.workspace_id AND m.revoked_at IS NULL AND m.role = 'owner'
        )
    """).fetchone()[0]
    return counts, orphaned


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, required=True, help="Offline SQLite backup")
    parser.add_argument("--sha256", required=True, help="SHA-256 of the offline backup")
    parser.add_argument("--confirm-target", required=True, choices=sorted(ISOLATED_DATABASES))
    args = parser.parse_args(argv)
    try:
        path = args.source.resolve(strict=True)
        checksum = args.sha256.lower()
        if not path.is_file() or any(Path(f"{path}{suffix}").exists() for suffix in ("-wal", "-shm", "-journal")):
            raise TransferError("Gunakan backup SQLite standalone tanpa sidecar.")
        if not hmac.compare_digest(compute_sha256(path), checksum):
            raise TransferError("Checksum backup SQLite tidak cocok.")
        dsn = os.environ.get("MARKETSTUDIO_TRANSFER_DATABASE_URL", "")
        parsed = urlsplit(dsn)
        if (parsed.scheme not in ("postgres", "postgresql") or parsed.hostname not in LOOPBACK
                or not parsed.port or parsed.query or parsed.fragment or parsed.path != f"/{args.confirm_target}"):
            raise TransferError("DSN harus menunjuk database rehearsal bernama khusus pada port loopback.")
        psycopg, _ = _import_psycopg()
        # Override libpq endpoint-related environment defaults with the validated DSN.
        with closing(sqlite3.connect(path.as_uri() + "?mode=ro&immutable=1", uri=True)) as source:
            with psycopg.connect(dsn, hostaddr=parsed.hostname, options="") as target:
                counts, orphaned = transfer(source, target, args.confirm_target, checksum, path, psycopg.sql)
        print(json.dumps({
            "reconciled_rows": counts, "workspaces_without_registered_owner": orphaned,
            "legacy_sessions_copied": 0,
        }, sort_keys=True))
        return 0
    except TransferError as exc:
        print(exc, file=sys.stderr)
    except Exception:
        print("Transfer rehearsal gagal. Periksa file, akses migrator, skema dan konfigurasi lokal.", file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
