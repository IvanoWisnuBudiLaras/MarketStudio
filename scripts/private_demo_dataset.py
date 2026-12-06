"""Deterministic transaction and document fixtures for the six private demo workspaces."""
from __future__ import annotations

from collections import Counter
from datetime import date, datetime, time, timedelta
import json
from zoneinfo import ZoneInfo

from app.creative import load_and_verify_asset
from app.service import _utc_now
from app.workbook import default_workbook_payload, save_custom_workbook

KEY = "private-demo-annual"
SCENARIO_VISUALS = (
    ("sembako", 0, 2_000_000),
    ("kopi", 0, 2_750_000),
    ("desain", 0, 1_450_000),
    ("bengkel", 0, 1_800_000),
    ("laundry", 0, 1_250_000),
    ("tanaman", 0, 1_650_000),
)
JAKARTA = ZoneInfo("Asia/Jakarta")
ASSET_SOURCE = "marketstudio_private_demo_synthetic"
ASSET_LICENSE = "LicenseRef-MarketStudio-Private-Demo"
ATTRIBUTION = "MarketStudio · Foto sintetis untuk demo privat"


def _months(end: date):
    start_ordinal = end.year * 12 + end.month - 11
    for month_ordinal in range(start_ordinal, start_ordinal + 12):
        year, month_index = divmod(month_ordinal - 1, 12)
        first = date(year, month_index + 1, 1)
        yield first, min((first.replace(day=28) + timedelta(days=4)).replace(day=1) - timedelta(days=1), end)


def _sales_schedule(first, last, month, slot, product_count):
    # Sample throughout the year and show daily activity in the trailing month.
    days = (last - first).days
    offsets = range(days + 1) if month >= 10 else range(0, days + 1, 7)
    for sequence, offset in enumerate(offsets):
        day = first + timedelta(days=offset)
        start = (month * 7 + sequence * 3 + slot) % product_count
        count = 2 + (int((sequence + month) % 3 == 0))
        yield day, [
            ((start + index) % product_count, 1 + (month + sequence + index + slot) % 4)
            for index in range(count)
        ]


def _at(day):
    return datetime.combine(day, time.min, JAKARTA).isoformat()


def _seed_month(service, workspace, actor, slot, month, period, offerings):
    first, last = period
    sales = list(_sales_schedule(first, last, month, slot, len(offerings)))
    demand = Counter()
    for _, lines in sales:
        for index, qty in lines:
            demand[index] += qty

    for index, (offering, _, cost, is_service) in enumerate(offerings):
        if is_service:
            continue
        buffer_qty = 1 + (month + index + slot) % 4
        qty = demand[index] + buffer_qty
        unit_cost = cost + (cost * ((month + index * 2 + slot) % 13 - 6)) // 100
        service.create_purchase(workspace, actor, {
            "offering_id": offering, "qty": str(qty), "total_cost_idr": unit_cost * qty,
            "occurred_at": _at(first),
        }, idempotency_key=f"{KEY}-purchase-{month}-{index}", actor=actor)

    for sequence, (day, sale) in enumerate(sales):
        lines = []
        for index, qty in sale:
            offering, price, cost, is_service = offerings[index]
            discount = (0, 0, 4, 7)[(month + sequence + index) % 4]
            line = {"offering_id": offering, "qty": str(qty), "total_price_idr": (price * (100 - discount) // 100) * qty}
            if is_service:
                line["direct_cost_idr"] = (cost + (cost * ((month * 3 + sequence + index) % 19 - 9)) // 100) * qty
            lines.append(line)
        service.create_sale(workspace, actor, {
            "lines": lines, "occurred_at": _at(day),
        }, idempotency_key=f"{KEY}-sale-{month}-{sequence}", actor=actor)

    # Capture the same daily report that powers Business Studio. The custom
    # workbook labels these numbers as a seed-time snapshot.
    active_days = sorted({first, *(day for day, _ in sales)})
    totals = Counter()
    for day in active_days:
        report = service.get_daily_report(workspace, actor, date_str=day.isoformat())
        for key in ("revenue_idr", "cogs_idr", "cash_in_idr", "cash_out_idr"):
            totals[key] += report[key]
    return totals


def _text(value):
    return {"v": value, "t": 1}


def _number(value, formula=None):
    result = {"v": value, "t": 2, "s": {"n": {"pattern": '"Rp" #,##0'}}}
    if formula:
        result["f"] = formula
    return result


def _sheet(sheet_id, name, rows):
    return {
        "id": sheet_id, "name": name, "rowCount": 100, "columnCount": 15,
        "cellData": {str(r): {str(c): cell for c, cell in enumerate(row)} for r, row in enumerate(rows)},
    }


def _annual_workbook(service, workspace, actor, name, months, fixed_cost):
    header = ["Bulan", "Omzet", "HPP aktual", "Laba kotor", "Kas masuk", "Kas keluar", "Arus kas bersih"]
    rows = [[_text(label) for label in header]]
    totals = Counter()
    for row_number, (period, figures) in enumerate(months, 2):
        revenue, cogs = figures["revenue_idr"], figures["cogs_idr"]
        cash_in, cash_out = figures["cash_in_idr"], figures["cash_out_idr"]
        totals.update(figures)
        rows.append([
            _text(period[0].isoformat()[:7]), _number(revenue), _number(cogs),
            _number(revenue - cogs, f"=B{row_number}-C{row_number}"),
            _number(cash_in), _number(cash_out), _number(cash_in - cash_out, f"=E{row_number}-F{row_number}"),
        ])
    rv, cogs, incoming, outgoing = (totals[key] for key in ("revenue_idr", "cogs_idr", "cash_in_idr", "cash_out_idr"))
    values = (rv, cogs, rv - cogs, incoming, outgoing, incoming - outgoing)
    rows.append([_text("Total"), *(_number(value, f"=SUM({col}2:{col}13)") for col, value in zip("BCDEFG", values))])
    rows.append([_text("Snapshot saat provisioning. Lihat laporan Business Studio untuk transaksi terbaru.")])

    bep = [[_text(label) for label in (
        "Produk / Jasa", "Harga jual", "HPP estimasi", "Biaya tetap asumsi", "Kontribusi / unit", "BEP unit", "Omzet pada BEP",
    )]]
    for row_number, offering in enumerate(service.list_offerings(workspace, actor), 2):
        price = offering["unit_price_idr"]
        cost = offering["unit_cost_idr"]
        contribution = price - cost
        units = (fixed_cost + contribution - 1) // contribution
        bep.append([
            _text(offering["name"]), _number(price), _number(cost), _number(fixed_cost),
            _number(contribution, f"=B{row_number}-C{row_number}"),
            {"v": units, "t": 2, "f": f"=ROUNDUP(D{row_number}/E{row_number},0)"},
            _number(units * price, f"=F{row_number}*B{row_number}"),
        ])
    bep.append([_text("Biaya tetap merupakan asumsi simulasi per produk. Biaya ini tidak dicatat ke kas.")])
    workbook = default_workbook_payload()
    workbook.update(name=f"Analisis Demo {name}", sheetOrder=["annual-snapshot", "break-even-scenario"])
    workbook["sheets"] = {
        "annual-snapshot": _sheet("annual-snapshot", "Rekap 12 Bulan", rows),
        "break-even-scenario": _sheet("break-even-scenario", "Simulasi Titik Impas", bep),
    }
    save_custom_workbook(service, workspace, actor, {"revision": 0, "workbook": workbook})


def _seed_creative(service, workspace, actor, slug, offering, label):
    file_path = f"private-demo/{slug}.png"
    asset_id = f"asset_demo_{workspace}"
    asset = {
        "asset_id": asset_id, "title": f"Foto demo · {label}", "file_path": file_path,
        "asset_source": ASSET_SOURCE, "asset_license": ASSET_LICENSE, "license_status": "verified",
        "attribution_text": ATTRIBUTION,
    }
    loaded = load_and_verify_asset(asset, service.creative_assets_dir)
    provenance = json.dumps({"sha256": loaded.sha256, "synthetic": True}, sort_keys=True)
    with service._tx(immediate=True) as conn:
        conn.execute("""
            INSERT INTO creative_assets (asset_id, workspace_id, title, mime_type, file_path, asset_source,
                asset_license, license_status, attribution_text, asset_provenance_json, created_by, created_at)
            VALUES (?, ?, ?, 'image/png', ?, ?, ?, 'verified', ?, ?, ?, ?)
            ON CONFLICT (asset_id) DO NOTHING
        """, (asset_id, workspace, asset["title"], file_path, ASSET_SOURCE, ASSET_LICENSE, ATTRIBUTION, provenance, actor, _utc_now()))
    service.create_poster_draft(workspace, actor, {
        "offering_id": offering, "title": f"Promo {label}", "headline": label,
        "caption": f"Kenali {label} dari usaha kami. Materi contoh untuk review desain.",
        "cta_text": "Tanyakan ketersediaan", "asset_id": asset_id,
    }, idempotency_key=f"{KEY}-poster-product")
    service.create_poster_draft(workspace, actor, {
        "title": "Cerita usaha", "headline": "Pilihan pelanggan",
        "caption": "Draf editorial untuk mengenalkan usaha dan proses di balik layanan kami.",
        "cta_text": "Kenali usaha kami", "asset_id": asset_id,
    }, idempotency_key=f"{KEY}-poster-story")


def seed_annual_dataset(service, workspace, actor, slot, scenario, created_at):
    name, _, model, products = scenario
    slug, featured_index, fixed_cost = SCENARIO_VISUALS[slot - 1]
    offerings = []
    for index, (label, price, cost, unit) in enumerate(products):
        is_service = model == "service" or (model == "hybrid" and unit == "layanan")
        payload = {"name": label, "offering_type": "service" if is_service else "goods",
                   "unit": unit, "unit_price_idr": price}
        if is_service:
            payload["service_cost_idr"] = cost
        _, item = service.create_offering(workspace, actor, payload, idempotency_key=f"{KEY}-offering-{index}", actor=actor)
        offerings.append((item["offering_id"], price, cost, is_service))

    today = datetime.fromisoformat(created_at).astimezone(JAKARTA).date()
    months = [
        (period, _seed_month(service, workspace, actor, slot, number, period, offerings))
        for number, period in enumerate(_months(today))
    ]
    _seed_creative(service, workspace, actor, slug, offerings[featured_index][0], products[featured_index][0])
    _annual_workbook(service, workspace, actor, name, months, fixed_cost)
