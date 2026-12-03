#!/usr/bin/env python3
"""Opt-in 1-year mock data generator for CasualWear Studio (cewek & cowok casual fashion).

Usage:
  python3 scripts/seed_casual_fashion_1y.py          # prints SQL to stdout
  python3 scripts/seed_casual_fashion_1y.py --apply  # applies directly to marketstudio-postgres
"""

from __future__ import annotations

import argparse
import datetime as dt
import random
import subprocess
import sys

WS_ID = "ws_casual_1y"
WS_NAME = "CasualWear Studio"

PRODUCTS = [
    ("off_casual_01", "Kaos Oversize Unisex Combed 24s", 115000, 52000, "pcs", "Kaos santai bahan cotton combed 24s untuk cewek & cowok"),
    ("off_casual_02", "Kemeja Linen Casual Pria", 185000, 88000, "pcs", "Kemeja lengan pendek linen breathable untuk cowok"),
    ("off_casual_03", "Blouse Katun Rayon Wanita", 165000, 76000, "pcs", "Blouse casual adem bahan katun rayon untuk cewek"),
    ("off_casual_04", "Celana Chino Slim Pria", 225000, 105000, "pcs", "Celana chino stretch slim fit untuk aktivitas harian cowok"),
    ("off_casual_05", "Kulot Highwaist Wanita", 175000, 80000, "pcs", "Celana kulot highwaist bahan twill ringan untuk cewek"),
    ("off_casual_06", "Hoodie Fleece Unisex", 265000, 128000, "pcs", "Hoodie pullover fleece tebal lembut untuk cewek & cowok"),
    ("off_casual_07", "Jaket Denim Casual Unisex", 345000, 165000, "pcs", "Jaket denim wash 12oz potongan boxy unisex"),
    ("off_casual_08", "Polo Shirt Pique Pria", 145000, 68000, "pcs", "Polo shirt kerah rajut bahan lacoste pique untuk cowok"),
]


def esc(s: str) -> str:
    return "'" + s.replace("'", "''") + "'"


def generate_sql(seed: int = 42) -> str:
    rng = random.Random(seed)
    end_date = dt.date(2026, 12, 2)
    start_date = end_date - dt.timedelta(days=364)

    lines: list[str] = ["BEGIN;"]

    # Clean previous mock workspace if re-run
    for tbl in [
        "sale_lines", "sales", "stock_movements", "cash_movements",
        "v3_worksheets", "inventory_batches", "inventory_pools", "purchases", "offerings",
        "v3_workspace_profiles", "workspace_memberships", "workspaces",
    ]:
        lines.append(f"DELETE FROM {tbl} WHERE workspace_id = {esc(WS_ID)};")

    lines.append(
        f"INSERT INTO workspaces (workspace_id, name, business_type, currency, timezone, is_demo, created_at) "
        f"VALUES ({esc(WS_ID)}, {esc(WS_NAME)}, 'umkm_goods', 'IDR', 'Asia/Jakarta', false, '{start_date}T08:00:00+07:00');"
    )

    # Attach casual@marketstudio.local (if exists) as owner; fallback to superadmin
    lines.append(
        f"INSERT INTO workspace_memberships (workspace_id, actor_id, role, created_at) "
        f"SELECT {esc(WS_ID)}, user_id, 'owner', '{start_date}T08:00:00+07:00'::timestamptz FROM users WHERE email = 'casual@marketstudio.local' "
        f"ON CONFLICT DO NOTHING;"
    )
    lines.append(
        f"INSERT INTO v3_workspace_profiles (workspace_id, sector, business_model, has_production, has_inventory, has_raw_materials, has_expiry, updated_at) "
        f"VALUES ({esc(WS_ID)}, 'fashion', 'production_retail', 1, 1, 1, 0, '{end_date}T08:00:00+07:00'::timestamptz);"
    )

    for oid, name, price, cost, unit, desc in PRODUCTS:
        lines.append(
            f"INSERT INTO offerings (offering_id, workspace_id, name, offering_type, unit_price_idr, unit, "
            f"requires_stock_movement, valuation_method, tax_status, tax_reason, created_at, description, is_archived) "
            f"VALUES ({esc(oid)}, {esc(WS_ID)}, {esc(name)}, 'goods', {price}, {esc(unit)}, "
            f"true, 'fifo', 'not_assessed', 'umkm_non_pkp', '{start_date}T08:00:00+07:00', {esc(desc)}, false);"
        )

    # Track stock per product
    stock = {oid: 0 for oid, *_ in PRODUCTS}
    stock_val = {oid: 0 for oid, *_ in PRODUCTS}
    cost_map = {oid: cost for oid, _, _, cost, *_ in PRODUCTS}
    price_map = {oid: price for oid, _, price, *_ in PRODUCTS}

    purchase_idx = 0
    batch_idx = 0
    sale_idx = 0
    line_idx = 0
    cash_idx = 0
    mov_idx = 0

    for day_offset in range(365):
        cur_date = start_date + dt.timedelta(days=day_offset)
        ts_morning = f"{cur_date}T09:00:00+07:00"

        # Weekly production batch (every 7 days) so cash_out & inventory stay active
        if day_offset % 7 == 0:
            for oid, name, price, base_cost, unit, _ in PRODUCTS:
                purchase_idx += 1
                batch_idx += 1
                pid = f"pur_c1y_{purchase_idx:04d}"
                bid = f"bat_c1y_{batch_idx:04d}"
                qty = rng.randint(25, 45)
                unit_cost = int(base_cost * rng.uniform(0.96, 1.05))
                total_cost = qty * unit_cost

                lines.append(
                    f"INSERT INTO purchases (purchase_id, workspace_id, offering_id, qty, total_cost_idr, "
                    f"occurred_at, recorded_at) VALUES "
                    f"({esc(pid)}, {esc(WS_ID)}, {esc(oid)}, {qty}, {total_cost}, '{ts_morning}', '{ts_morning}');"
                )
                lines.append(
                    f"INSERT INTO inventory_batches (batch_id, workspace_id, offering_id, purchase_id, "
                    f"qty_initial, qty_remaining, total_cost_idr, occurred_at, recorded_at) VALUES "
                    f"({esc(bid)}, {esc(WS_ID)}, {esc(oid)}, {esc(pid)}, {qty}, {qty}, {total_cost}, '{ts_morning}', '{ts_morning}');"
                )
                cash_idx += 1
                mov_idx += 1
                lines.append(
                    f"INSERT INTO cash_movements (cash_id, workspace_id, direction, amount_idr, reference_type, reference_id, occurred_at, recorded_at) VALUES "
                    f"('csh_c1y_{cash_idx:05d}', {esc(WS_ID)}, 'out', {total_cost}, 'purchase', {esc(pid)}, '{ts_morning}', '{ts_morning}');"
                )
                lines.append(
                    f"INSERT INTO stock_movements (movement_id, workspace_id, offering_id, movement_type, qty_delta, unit_cost_idr, total_cost_idr, reference_type, reference_id, occurred_at, recorded_at) VALUES "
                    f"('mov_c1y_{mov_idx:05d}', {esc(WS_ID)}, {esc(oid)}, 'purchase_in', {qty}, {unit_cost}, {total_cost}, 'purchase', {esc(pid)}, '{ts_morning}', '{ts_morning}');"
                )
                stock[oid] += qty
                stock_val[oid] += total_cost

        # Daily sales (2 to 4 transactions per day) so no zero-revenue days
        n_sales = rng.randint(2, 4)
        for s in range(n_sales):
            sale_idx += 1
            sid = f"sal_c1y_{sale_idx:04d}"
            hour = rng.randint(10, 20)
            ts_sale = f"{cur_date}T{hour:02d}:{rng.randint(0,59):02d}:00+07:00"

            chosen = rng.sample(PRODUCTS, k=rng.randint(1, 3))
            sale_rev = 0
            sale_cogs = 0
            line_sqls = []

            for oid, _, price, base_cost, _, _ in chosen:
                if stock[oid] <= 0:
                    continue
                qty = min(rng.randint(1, 4), stock[oid])
                rev = qty * price
                cogs = qty * cost_map[oid]
                sale_rev += rev
                sale_cogs += cogs
                stock[oid] -= qty
                stock_val[oid] = max(0, stock_val[oid] - cogs)

                line_idx += 1
                mov_idx += 1
                lid = f"lin_c1y_{line_idx:05d}"
                line_sqls.append(
                    f"INSERT INTO sale_lines (line_id, sale_id, workspace_id, offering_id, offering_type, "
                    f"qty, revenue_idr, cogs_idr, cost_status) VALUES "
                    f"({esc(lid)}, {esc(sid)}, {esc(WS_ID)}, {esc(oid)}, 'goods', {qty}, {rev}, {cogs}, 'assessed');"
                )
                line_sqls.append(
                    f"INSERT INTO stock_movements (movement_id, workspace_id, offering_id, movement_type, qty_delta, unit_cost_idr, total_cost_idr, reference_type, reference_id, occurred_at, recorded_at) VALUES "
                    f"('mov_c1y_{mov_idx:05d}', {esc(WS_ID)}, {esc(oid)}, 'sale_out', -{qty}, {cost_map[oid]}, {cogs}, 'sale', {esc(sid)}, '{ts_sale}', '{ts_sale}');"
                )

            if line_sqls:
                cash_idx += 1
                lines.append(
                    f"INSERT INTO sales (sale_id, workspace_id, total_revenue_idr, total_cogs_idr, cogs_status, "
                    f"policy_version, tax_status, tax_reason, occurred_at, recorded_at) VALUES "
                    f"({esc(sid)}, {esc(WS_ID)}, {sale_rev}, {sale_cogs}, 'assessed', 'v3', 'not_assessed', 'umkm_non_pkp', '{ts_sale}', '{ts_sale}');"
                )
                lines.append(
                    f"INSERT INTO cash_movements (cash_id, workspace_id, direction, amount_idr, reference_type, reference_id, occurred_at, recorded_at) VALUES "
                    f"('csh_c1y_{cash_idx:05d}', {esc(WS_ID)}, 'in', {sale_rev}, 'sale', {esc(sid)}, '{ts_sale}', '{ts_sale}');"
                )
                lines.extend(line_sqls)

    for oid, *_ in PRODUCTS:
        lines.append(
            f"INSERT INTO inventory_pools (workspace_id, offering_id, qty_on_hand, total_value_idr) "
            f"VALUES ({esc(WS_ID)}, {esc(oid)}, {stock[oid]}, {stock_val[oid]});"
        )

    # Populate v3_worksheets so Spreadsheet Studio displays CasualWear Studio data immediately
    import json
    ws_cells = {
        "A1": {"v": "Produk Casual"},
        "B1": {"v": "Harga Jual (IDR)"},
        "C1": {"v": "HPP / Unit (IDR)"},
        "D1": {"v": "Margin (IDR)"},
        "E1": {"v": "Stok Akhir"},
        "F1": {"v": "Nilai Stok (IDR)"},
    }
    for idx, (oid, name, price, base_cost, unit, _) in enumerate(PRODUCTS, start=2):
        ws_cells[f"A{idx}"] = {"v": name}
        ws_cells[f"B{idx}"] = {"v": price}
        ws_cells[f"C{idx}"] = {"v": base_cost}
        ws_cells[f"D{idx}"] = {"f": f"=B{idx}-C{idx}"}
        ws_cells[f"E{idx}"] = {"v": stock[oid]}
        ws_cells[f"F{idx}"] = {"f": f"=C{idx}*E{idx}"}
    ws_cells["A10"] = {"v": "TOTAL"}
    ws_cells["E10"] = {"f": "=SUM(E2:E9)"}
    ws_cells["F10"] = {"f": "=SUM(F2:F9)"}
    lines.append(
        f"INSERT INTO v3_worksheets (workspace_id, cells_json, revision) "
        f"VALUES ({esc(WS_ID)}, {esc(json.dumps(ws_cells))}, 1);"
    )

    lines.append("COMMIT;")
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--apply", action="store_true", help="Apply SQL to marketstudio-postgres container")
    args = parser.parse_args()

    sql = generate_sql()
    if not args.apply:
        print(sql)
        return 0

    proc = subprocess.run(
        ["docker", "exec", "-i", "marketstudio-postgres", "psql", "-v", "ON_ERROR_STOP=1", "-U", "marketstudio", "-d", "marketstudio"],
        input=sql,
        text=True,
        capture_output=True,
    )
    if proc.returncode != 0:
        print(proc.stderr, file=sys.stderr)
        return proc.returncode
    print("Seeded CasualWear Studio (ws_casual_1y) with 1 year of casual fashion production & sales.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
