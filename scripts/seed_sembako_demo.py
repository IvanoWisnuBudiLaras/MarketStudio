#!/usr/bin/env python3
"""Populate an explicitly isolated demo database through MarketStudio domain operations."""

from __future__ import annotations

import os
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qsl, urlsplit

from app.db import _import_psycopg
from app.service import BaselineService, _record_audit

PRODUCTS = (
    ("Beras Premium 5 kg", 78000, 65000, "pak"),
    ("Beras Medium 5 kg", 69000, 58500, "pak"),
    ("Minyak Goreng 1 liter", 21000, 17500, "botol"),
    ("Minyak Goreng 2 liter", 40500, 35000, "botol"),
    ("Gula Pasir 1 kg", 19000, 16000, "pak"),
    ("Tepung Terigu 1 kg", 14000, 11000, "pak"),
    ("Telur Ayam 1 kg", 32000, 27500, "kg"),
    ("Garam Beryodium 500 g", 6000, 4000, "pak"),
    ("Kopi Bubuk 200 g", 23000, 18000, "pak"),
    ("Teh Celup 25 kantong", 10500, 8000, "kotak"),
    ("Susu UHT 1 liter", 22000, 18000, "kotak"),
    ("Susu Kental Manis 370 g", 15000, 12000, "kaleng"),
    ("Mi Instan Goreng", 4000, 3000, "bungkus"),
    ("Mi Instan Kuah", 4000, 3000, "bungkus"),
    ("Kecap Manis 600 ml", 24000, 19000, "botol"),
    ("Saus Sambal 340 ml", 17000, 13000, "botol"),
    ("Air Mineral 600 ml", 4000, 2500, "botol"),
    ("Air Mineral 1500 ml", 7000, 5000, "botol"),
    ("Biskuit Kelapa", 12000, 9000, "pak"),
    ("Roti Tawar", 18000, 14000, "pak"),
    ("Sabun Mandi Batang", 6000, 4500, "pcs"),
    ("Sabun Cuci Piring 750 ml", 16000, 12500, "botol"),
    ("Deterjen Bubuk 800 g", 19000, 15000, "pak"),
    ("Pasta Gigi 190 g", 16000, 12500, "pcs"),
    ("Tisu Wajah 200 lembar", 15000, 11500, "pak"),
    ("Kacang Hijau 500 g", 17000, 13500, "pak"),
    ("Beras Ketan 1 kg", 23000, 18000, "pak"),
    ("Sarden Kaleng 155 g", 12000, 9000, "kaleng"),
    ("Santan Instan 65 ml", 6000, 4000, "kotak"),
    ("Bumbu Kaldu Ayam", 5000, 3500, "pak"),
)


def main() -> None:
    dsn = os.environ.get("DATABASE_URL", "")
    parsed = urlsplit(dsn)
    query_keys = [key.lower() for key, _ in parse_qsl(parsed.query, keep_blank_values=True)]
    if (os.environ.get("MARKETSTUDIO_DEMO_SEED") != "1"
        or os.environ.get("MARKETSTUDIO_DEMO_OFFLINE") != "1"
        or parsed.scheme not in {"postgres", "postgresql"}
        or parsed.hostname != "127.0.0.1"
        or parsed.path != "/marketstudio_demo"
        or parsed.username != "marketstudio_demo_runtime"
        or any(key != "sslmode" for key in query_keys)):
        raise SystemExit("Fixture hanya boleh dijalankan opt-in pada database marketstudio_demo terisolasi.")
    psycopg, _ = _import_psycopg()
    lock_conn = psycopg.connect(dsn, autocommit=True)
    identity = lock_conn.execute(
        "SELECT current_database(), current_user, session_user, r.rolsuper, r.rolbypassrls "
        "FROM pg_roles r WHERE r.rolname = current_user"
    ).fetchone()
    if identity != ("marketstudio_demo", "marketstudio_demo_runtime", "marketstudio_demo_runtime", False, False):
        lock_conn.close()
        raise SystemExit("Identitas database demo tidak cocok; fixture dibatalkan.")
    if not lock_conn.execute("SELECT pg_try_advisory_lock(hashtextextended(%s, 0))", ("marketstudio:demo-sembako-seed",)).fetchone()[0]:
        lock_conn.close()
        raise SystemExit("Seed demo lain sedang berjalan.")
    svc = BaselineService(database_url=dsn, backend="postgres", registration_mode="closed")
    try:
        with svc._tx(immediate=True) as conn:
            user = conn.execute("SELECT user_id FROM users WHERE email = ?", ("demo@marketstudio.local",)).fetchone()
            if not user:
                raise SystemExit("Provision akun demo terlebih dahulu melalui prompt password.")
            actor = str(user["user_id"])
            ws = conn.execute("SELECT workspace_id FROM workspace_memberships WHERE actor_id = ? AND role = 'owner' AND revoked_at IS NULL", (actor,)).fetchone()
            if not ws:
                raise SystemExit("Workspace demo belum tersedia.")
            workspace = str(ws["workspace_id"])
            conn.acquire_write_lock(f"demo-seed:{workspace}")
            complete = conn.execute(
                "SELECT event_id FROM audit_events WHERE workspace_id = ? AND action = ? LIMIT 1",
                (workspace, "demo.sembako_seed_completed"),
            ).fetchone()
            if complete:
                print("Demo sudah lengkap; tidak ada data yang diubah.")
                return
            marker = conn.execute(
                "SELECT created_at FROM audit_events WHERE workspace_id = ? AND action = ? LIMIT 1",
                (workspace, "demo.sembako_seed_started"),
            ).fetchone()
            if not marker:
                if conn.execute("SELECT offering_id FROM offerings WHERE workspace_id = ? LIMIT 1", (workspace,)).fetchone():
                    raise SystemExit("Workspace demo tidak kosong; fixture menolak menimpa data.")
                _record_audit(conn, workspace, actor, "demo.sembako_seed_started", "workspace", workspace, {})
                marker = conn.execute(
                    "SELECT created_at FROM audit_events WHERE workspace_id = ? AND action = ? LIMIT 1",
                    (workspace, "demo.sembako_seed_started"),
                ).fetchone()

        today = datetime.fromisoformat(str(marker["created_at"]).replace("Z", "+00:00")).astimezone(timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0)
        purchase_at = (today - timedelta(days=31)).isoformat()
        ids: list[tuple[str, int]] = []
        for index, (name, price, cost, unit) in enumerate(PRODUCTS):
            _, item = svc.create_offering(workspace, actor, {"name": name, "offering_type": "goods", "unit": unit, "unit_price_idr": price}, idempotency_key=f"demo-sembako-offering-{index}")
            offering = item["offering_id"]
            svc.create_purchase(workspace, actor, {"offering_id": offering, "qty": "100", "total_cost_idr": cost * 100, "occurred_at": purchase_at}, idempotency_key=f"demo-sembako-purchase-{index}")
            ids.append((offering, price))
        for day in range(31):
            occurred = (today - timedelta(days=30 - day)).isoformat()
            lines = []
            for offset in range(3):
                offering, price = ids[(day * 3 + offset) % len(ids)]
                qty = 1 + ((day + offset) % 3)
                lines.append({"offering_id": offering, "qty": str(qty), "total_price_idr": price * qty})
            svc.create_sale(workspace, actor, {"lines": lines, "occurred_at": occurred}, idempotency_key=f"demo-sembako-sale-{day}")
        with svc._tx(immediate=True) as conn:
            _record_audit(conn, workspace, actor, "demo.sembako_seed_completed", "workspace", workspace, {})
        print(f"Demo siap: {len(ids)} produk, {len(ids)} pembelian dan 31 penjualan di workspace {workspace}.")
    finally:
        svc.close()
        lock_conn.close()


if __name__ == "__main__":
    main()
