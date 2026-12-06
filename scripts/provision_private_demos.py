"""Operator-only provisioning of six isolated MarketStudio demo tenants."""
from __future__ import annotations

import argparse
from datetime import datetime, time, timedelta
import hmac
import os
from pathlib import Path
import secrets
import sys
from zoneinfo import ZoneInfo

from app.db import _import_psycopg, is_private_or_local_pg_host, resolve_db_config
from app.domain import DomainError
from app.migrations import verify_migrations_current
from app.service import BaselineService, _record_audit, _utc_now
from app.v3 import _save_workspace_profile_tx
from scripts.backup_restore import compute_sha256
from scripts.seed_sembako_demo import PRODUCTS

# Name, model, and (name, price, cost, unit) rows. A service has unit cost
# configured on the offering and does not create inventory movements.
SCENARIOS = (
    ("Toko Sembako", "Perdagangan", "goods", PRODUCTS),
    ("Kedai Kopi", "Makanan dan Minuman", "goods", (
        ("Kopi Susu", 24000, 10000, "gelas"), ("Kopi Hitam", 18000, 7000, "gelas"),
        ("Roti Panggang", 22000, 9000, "porsi"), ("Teh Lemon", 16000, 6500, "gelas"),
    )),
    ("Studio Desain", "Jasa Kreatif", "service", (
        ("Desain Logo", 400000, 170000, "paket"), ("Poster Digital", 200000, 65000, "paket"),
        ("Desain Kemasan", 350000, 110000, "paket"), ("Foto Produk", 280000, 90000, "sesi"),
    )),
    ("Bengkel Sepeda", "Perbaikan dan Perawatan", "hybrid", (
        ("Ban Dalam", 42000, 26000, "pcs"), ("Rantai Sepeda", 95000, 58000, "pcs"),
        ("Servis Ringan", 65000, 22000, "layanan"), ("Setel Rem", 45000, 15000, "layanan"),
    )),
    ("Laundry Kiloan", "Jasa Rumah Tangga", "service", (
        ("Cuci Kering", 8000, 3500, "kg"), ("Cuci Setrika", 11000, 4500, "kg"),
        ("Cuci Sepatu", 45000, 17000, "pasang"), ("Cuci Bed Cover", 38000, 13000, "pcs"),
    )),
    ("Toko Tanaman", "Hortikultura", "goods", (
        ("Sirih Gading", 35000, 17000, "pot"), ("Monstera", 85000, 42000, "pot"),
        ("Media Tanam", 20000, 10000, "pak"), ("Pupuk Organik", 27000, 12000, "pak"),
    )),
)


def _seed_account(service, slot, scenario):
    name, category, model, products = scenario
    with service._tx() as conn:
        account = conn.execute("""
            SELECT d.*, u.created_at FROM private_demo_accounts d
            JOIN users u ON u.user_id = d.user_id WHERE d.slot = ?
        """, (slot,)).fetchone()
    if account and account["seeded_at"]:
        return
    if account:
        user_id = account["user_id"]
    else:
        user_id = service.provision_admin_user(
            full_name=f"Demo {name}", email=f"review-demo-{slot}@marketstudio.invalid",
            password=secrets.token_urlsafe(36) + "aA9!", demo_slot=slot,
        )["user_id"]

    workspace_id = account["workspace_id"] if account else None
    if not workspace_id:
        profile = {"business_name": name, "business_category": category, "business_type": model}
        workspace_id = service.complete_business_onboarding(
            user_id, profile, private_demo=True,
            post_insert_hook=lambda conn, row: _save_workspace_profile_tx(conn, row["workspace_id"], profile),
        )["workspace_id"]

    # Use the persisted registration day on retries so idempotency inputs stay stable.
    with service._tx() as conn:
        created = conn.execute("SELECT created_at FROM users WHERE user_id = ?", (user_id,)).fetchone()["created_at"]
        bound = conn.execute("""
            SELECT w.is_demo, m.role FROM workspaces w
            JOIN private_demo_accounts d ON d.workspace_id = w.workspace_id
            JOIN workspace_memberships m ON m.workspace_id = w.workspace_id AND m.actor_id = d.user_id
            WHERE d.slot = ? AND w.workspace_id = ? AND m.revoked_at IS NULL
        """, (slot, workspace_id)).fetchone()
        if not bound or not bound["is_demo"] or bound["role"] != "owner":
            raise DomainError(409, "demo_workspace_mismatch", "Workspace demo tidak cocok dengan slot.")
    tz = ZoneInfo("Asia/Jakarta")
    today = datetime.combine(datetime.fromisoformat(created).astimezone(tz).date(), time.min, tz)
    offerings = []
    for index, (label, price, cost, unit) in enumerate(products):
        is_service = model == "service" or (model == "hybrid" and unit == "layanan")
        payload = {"name": label, "offering_type": "service" if is_service else "goods",
                   "unit": unit, "unit_price_idr": price}
        if is_service:
            payload["service_cost_idr"] = cost
        _, item = service.create_offering(workspace_id, user_id, payload, idempotency_key=f"private-demo-offering-{index}")
        offering = item["offering_id"]
        offerings.append((offering, price, cost if is_service else None))
        if not is_service:
            service.create_purchase(workspace_id, user_id, {
                "offering_id": offering, "qty": "100", "total_cost_idr": cost * 100,
                "occurred_at": (today - timedelta(days=31)).isoformat(),
            }, idempotency_key=f"private-demo-purchase-{index}", actor=user_id)
    for day in range(31):
        lines = [
            {"offering_id": offering, "qty": "2", "total_price_idr": price * 2,
             **({"direct_cost_idr": cost * 2} if cost is not None else {})}
            for offering, price, cost in (offerings[(day + offset) % len(offerings)] for offset in range(2))
        ]
        service.create_sale(workspace_id, user_id, {
            "lines": lines, "occurred_at": (today - timedelta(days=30 - day)).isoformat(),
        }, idempotency_key=f"private-demo-sale-{day}", actor=user_id)
    with service._tx(immediate=True) as conn:
        conn.execute("UPDATE private_demo_accounts SET seeded_at = ? WHERE slot = ?", (_utc_now(), slot))
        _record_audit(conn, workspace_id, "operator:provision-cli", "demo.private_seed_completed", "workspace", workspace_id, {})


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--confirm-target", required=True, help="Exact server IP:port/database as seen by PostgreSQL")
    modes = parser.add_mutually_exclusive_group(required=True)
    modes.add_argument("--isolated", action="store_true", help="Use loopback with database marketstudio_pr119_test")
    modes.add_argument("--approved-cutover", action="store_true", help="Only after Product Owner approves production cutover")
    parser.add_argument("--backup", type=Path, help="Verified pre-cutover pg_dump custom archive")
    parser.add_argument("--backup-sha256", help="SHA-256 from the successful restore drill")
    args = parser.parse_args(argv)
    try:
        dsn = os.environ.get("DIRECT_DATABASE_URL", "").strip()
        if not dsn:
            raise ValueError("DIRECT_DATABASE_URL wajib tersedia melalui konfigurasi operator.")
        psycopg, _ = _import_psycopg()
        cfg = resolve_db_config(database_url=dsn, backend="postgres")
        params = psycopg.conninfo.conninfo_to_dict(cfg.target)
        if not params.get("host") or not is_private_or_local_pg_host(params["host"]) or any(
            key in params for key in ("hostaddr", "service", "options")
        ):
            raise ValueError("Gunakan satu alamat PostgreSQL privat eksplisit.")
        if args.isolated:
            if params.get("host") not in {"localhost", "127.0.0.1", "::1"} or params.get("dbname") != "marketstudio_pr119_test":
                raise ValueError("Mode isolated hanya untuk marketstudio_pr119_test di loopback.")
        else:
            if os.environ.get("MARKETSTUDIO_ENV") != "production":
                raise ValueError("Konfigurasi operator production wajib aktif.")
            if not args.backup or not args.backup_sha256:
                raise ValueError("Arsip backup dan SHA-256 dari restore drill wajib tersedia.")
            with args.backup.open("rb") as archive:
                if archive.read(5) != b"PGDMP" or args.backup.stat().st_mode & 0o077:
                    raise ValueError("Gunakan backup custom PostgreSQL dengan izin file privat.")
            if not hmac.compare_digest(compute_sha256(args.backup), args.backup_sha256.lower()):
                raise ValueError("SHA-256 arsip tidak cocok.")
        with psycopg.connect(cfg.target, autocommit=True) as lock:
            version, host, port, database, role, session_role = lock.execute("""
                SELECT current_setting('server_version_num')::int, host(inet_server_addr()),
                       inet_server_port(), current_database(), current_user, session_user
            """).fetchone()
            target = f"{host}:{port}/{database}"
            if not 170000 <= version < 180000 or not host or not is_private_or_local_pg_host(host) or role != session_role:
                raise ValueError("Diperlukan PostgreSQL 17 dengan koneksi langsung.")
            if target != args.confirm_target:
                raise ValueError(f"Target aktual {target} berbeda dari konfirmasi.")
            if not args.isolated and database == "marketstudio_pr119_test":
                raise ValueError("Gunakan mode isolated untuk database pengujian.")
            current, _, _ = verify_migrations_current(lock)
            if not current:
                raise ValueError("Terapkan migration yang disetujui sebelum provisioning.")
            if not lock.execute("SELECT has_table_privilege(current_user, 'private_demo_accounts', 'INSERT')").fetchone()[0]:
                raise ValueError("Provisioning memerlukan role migrator.")
            if not lock.execute("SELECT pg_try_advisory_lock(hashtextextended(%s, 0))",
                                ("marketstudio:provision-private-demos",)).fetchone()[0]:
                raise ValueError("Provisioning lain sedang berjalan.")
            service = BaselineService(cfg, registration_mode="closed")
            try:
                for slot, scenario in enumerate(SCENARIOS, start=1):
                    _seed_account(service, slot, scenario)
            finally:
                service.close()
        print("Enam slot demo siap ditugaskan.")
        return 0
    except (OSError, ValueError, DomainError) as exc:
        print(exc.message if isinstance(exc, DomainError) else "Provisioning dibatalkan. " +
              (str(exc) if isinstance(exc, ValueError) else "Arsip backup tidak dapat dibaca."), file=sys.stderr)
        return 1
    except Exception:
        print("Provisioning gagal. Periksa konfigurasi database dan skema melalui kanal operator.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
