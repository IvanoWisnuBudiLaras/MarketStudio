"""Server-side CLI for provisioning verified MarketStudio admin accounts without exposing passwords in argv/logs."""

from __future__ import annotations

import argparse
import getpass
import json
import sys
from typing import TextIO

from app.db import init_db, resolve_db_config
from app.domain import DomainError
from app.service import BaselineService


def _read_password(*, password_stdin: bool, stdin: TextIO | None = None) -> str:
    stream = stdin if stdin is not None else sys.stdin
    if password_stdin:
        raw = stream.readline()
        password = raw.rstrip("\r\n")
        if not password:
            raise DomainError(422, "validation_error", "Password dari stdin wajib diisi.")
        return password
    if not sys.stdin.isatty():
        raise DomainError(
            422,
            "interactive_tty_required",
            "Gunakan terminal interaktif atau flag --password-stdin agar kata sandi tidak masuk argumen/log.",
        )
    first = getpass.getpass("Kata sandi admin: ")
    confirm = getpass.getpass("Ulangi kata sandi admin: ")
    if first != confirm:
        raise DomainError(422, "validation_error", "Konfirmasi kata sandi tidak cocok.")
    return first


def main(argv: list[str] | None = None, *, stdin: TextIO | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="MarketStudio server-side admin provisioning CLI (password never accepted via CLI flags)"
    )
    parser.add_argument("--database-url", default=None, help="PostgreSQL DSN (default: DATABASE_URL)")
    parser.add_argument("--db-path", default=None, help="SQLite path (default: MARKETSTUDIO_DB_PATH)")
    parser.add_argument("--backend", default=None, choices=("sqlite", "postgres"), help="Database backend override")

    sub = parser.add_subparsers(dest="command", required=True)
    prov = sub.add_parser(
        "provision-admin",
        help="Provision a verified active admin user (reads password interactively or via --password-stdin)",
    )
    prov.add_argument("--email", required=True, help="Admin email address")
    prov.add_argument("--full-name", required=True, help="Admin full name")
    prov.add_argument("--npwp", default=None, help="Optional NPWP (15 or 16 digits)")
    prov.add_argument("--workspace-name", default=None, help="Optional initial workspace name")
    prov.add_argument(
        "--business-type",
        default="hybrid",
        choices=("goods", "service", "hybrid"),
        help="Optional initial workspace business type (default: hybrid)",
    )
    super_admin = sub.add_parser("provision-super-admin", help="Promote one existing active, verified user using privileged database credentials")
    super_admin.add_argument("--user-id", required=True, help="Existing user ID")
    prov.add_argument(
        "--password-stdin",
        action="store_true",
        help="Read password from a single line on stdin instead of interactive prompt",
    )

    reconcile = sub.add_parser("reconcile-ai-quota", help="Inspect or settle one historical orphan after verifying provider evidence")
    reconcile.add_argument("--admin-id", required=True)
    reconcile.add_argument("--reservation-id", required=True)
    reconcile.add_argument("--outcome", required=True, choices=("committed", "refunded"))
    reconcile.add_argument("--evidence-sha256", required=True)
    reconcile.add_argument("--tokens", type=int, default=0)
    reconcile.add_argument("--apply", action="store_true", help="Write the reviewed settlement and audit event; default is read-only")

    tax_migration = sub.add_parser("migrate-tax-identities", help="Encrypt legacy tax identities; stop all older application writers first")
    tax_migration.add_argument("--apply", action="store_true", required=True, help="Apply the migration in one transaction")

    args = parser.parse_args(argv)
    try:
        password = _read_password(password_stdin=args.password_stdin, stdin=stdin) if args.command == "provision-admin" else None
        db_cfg = resolve_db_config(
            db_path=args.db_path,
            database_url=args.database_url,
            backend=args.backend,
        )
        service = BaselineService(db_cfg)
        try:
            if args.command == "migrate-tax-identities":
                from app.tax_identity import migrate
                with service._tx(immediate=True) as conn:
                    converted = migrate(conn)
                print(json.dumps({"converted": converted}))
                return 0
            if args.command == "reconcile-ai-quota":
                print(json.dumps(service.reconcile_historical_ai_quota(
                    args.admin_id, args.reservation_id, args.outcome, args.evidence_sha256, tokens=args.tokens, apply=args.apply,
                )))
                return 0
            init_db(service.db_config)
            if args.command == "provision-super-admin":
                print(json.dumps(service.provision_super_admin(args.user_id)))
                return 0
            result = service.provision_admin_user(
                full_name=args.full_name,
                npwp=args.npwp,
                email=args.email,
                password=password,
                workspace_name=args.workspace_name,
                business_type=args.business_type,
            )
            print(
                json.dumps(
                    {
                        "target": service.db_config.display_target,
                        "backend": service.backend,
                        **result,
                    },
                    indent=2,
                )
            )
            return 0
        finally:
            service.close()
    except DomainError as exc:
        print(json.dumps({"code": exc.code, "message": exc.message, "field_errors": exc.field_errors}), file=sys.stderr)
        return 1
    except Exception as exc:  # noqa: BLE001
        print(json.dumps({"code": "provision_error", "message": str(exc)}), file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
