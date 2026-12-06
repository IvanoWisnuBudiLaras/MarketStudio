"""Native Univer workbook persistence slice (custom sheets, CAS, workspace auth, bounded JSON)."""

from __future__ import annotations

import json
import math
import re
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any, Callable
from urllib.parse import parse_qs
from zoneinfo import ZoneInfo

from fastapi import Depends, FastAPI, Request

from app.domain import DomainError, compute_price_simulation

MAX_CUSTOM_SHEETS = 20
MAX_ROWS = 500
MAX_LINKED_DATA_ROWS = MAX_ROWS - 1
MAX_COLUMNS = 52
MAX_TOTAL_CELLS = 10_000
MAX_CELL_TEXT_LEN = 4096
MAX_STYLES = 256
MAX_STYLE_BYTES = 1024
MAX_WORKBOOK_JSON_BYTES = 524_288

DEFAULT_WORKBOOK_ID = "marketstudio-spreadsheet"
DEFAULT_WORKBOOK_NAME = "Data Usaha"
DEFAULT_CUSTOM_SHEET_ID = "lembar-kustom"
DEFAULT_CUSTOM_SHEET_NAME = "Lembar Kustom"

_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_HEX_COLOR_RE = re.compile(r"^#[0-9A-Fa-f]{6}(?:[0-9A-Fa-f]{2})?$")
_WORKBOOK_KEYS = frozenset({"id", "name", "sheetOrder", "sheets", "styles"})
_SHEET_KEYS = frozenset({"id", "name", "rowCount", "columnCount", "tabColor", "cellData", "hidden"})
_CELL_KEYS = frozenset({"v", "t", "f", "s"})

LINKED_SHEET_DEFS: tuple[dict[str, Any], ...] = (
    {
        "id": "ringkasan",
        "name": "Ringkasan",
        "kind": "linked",
        "read_only": True,
        "server_owned": True,
        "materialized": False,
        "columns": ["Metrik", "Periode", "Nilai", "Satuan", "Catatan"],
    },
    {
        "id": "produk-jasa",
        "name": "Produk & Jasa",
        "kind": "linked",
        "read_only": True,
        "server_owned": True,
        "materialized": False,
        "columns": ["Kode", "Nama", "Jenis", "Satuan", "HPP", "Harga Jual", "Status"],
    },
    {
        "id": "pembelian",
        "name": "Pembelian",
        "kind": "linked",
        "read_only": True,
        "server_owned": True,
        "materialized": False,
        "columns": ["Tanggal", "Kode", "Produk / Bahan", "Jumlah", "Satuan", "Total Biaya", "Status"],
    },
    {
        "id": "penjualan",
        "name": "Penjualan",
        "kind": "linked",
        "read_only": True,
        "server_owned": True,
        "materialized": False,
        "columns": [
            "Tanggal",
            "Kode",
            "Produk / Jasa",
            "Jenis",
            "Jumlah",
            "Satuan",
            "Omzet",
            "HPP",
            "Status HPP",
            "Pajak",
        ],
    },
    {
        "id": "persediaan",
        "name": "Persediaan",
        "kind": "linked",
        "read_only": True,
        "server_owned": True,
        "materialized": False,
        "columns": ["Kode", "Produk", "Stok Akhir", "Satuan", "Nilai Stok Akhir (Rp)"],
    },
    {
        "id": "keuangan",
        "name": "Keuangan",
        "kind": "linked",
        "read_only": True,
        "server_owned": True,
        "materialized": False,
        "columns": ["Tanggal", "Arah", "Kategori", "Referensi", "Nominal (Rp)", "Arus Kas Bersih Harian (Rp)"],
    },
    {
        "id": "hpp-costing", "name": "HPP - Costing", "kind": "linked", "read_only": True,
        "server_owned": True, "materialized": False,
        "columns": ["Sumber biaya", "Produk / Jasa", "Jumlah", "Satuan", "HPP per unit", "HPP penjualan aktual"],
        "template_widths": [155, 210, 85, 100, 150, 185],
    },
    {
        "id": "bep", "name": "BEP", "kind": "linked", "read_only": True,
        "server_owned": True, "materialized": False,
        "columns": ["Produk / Jasa", "Harga jual", "HPP estimasi", "Biaya tetap", "Kontribusi per unit", "Margin kontribusi", "BEP unit", "Omzet pada BEP unit"],
        "template_widths": [210, 120, 130, 125, 155, 150, 100, 155],
    },
)

LINKED_SHEET_IDS = frozenset(item["id"] for item in LINKED_SHEET_DEFS)
LINKED_SHEET_NAMES_LOWER = frozenset(item["name"].lower() for item in LINKED_SHEET_DEFS)


def ensure_workbook_table(service: Any) -> None:
    """Idempotently ensure v3_workbooks exists on local SQLite V3 startup."""
    with service._tx(immediate=True) as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS v3_workbooks (
                workspace_id TEXT PRIMARY KEY REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
                workbook_json TEXT NOT NULL,
                revision INTEGER NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )


def _text_cell(value: str) -> dict[str, Any]:
    return {"v": value, "t": 1}


def _number_cell(value: int | float) -> dict[str, Any]:
    return {"v": value, "t": 2}


def _decimal_number_cell(value: Any) -> dict[str, Any]:
    if value is None or value == "":
        return _text_cell("Belum tersedia")
    dec = Decimal(str(value))
    if dec == dec.to_integral_value():
        return _number_cell(int(dec))
    return _number_cell(float(dec))


def _int_or_unavailable_cell(value: Any) -> dict[str, Any]:
    if value is None:
        return _text_cell("Belum tersedia")
    return _number_cell(int(value))


def _format_local_timestamp(occurred_at: Any, tz_name: str) -> str:
    if occurred_at is None or occurred_at == "":
        return "Belum tersedia"
    try:
        dt = (
            occurred_at
            if isinstance(occurred_at, datetime)
            else datetime.fromisoformat(str(occurred_at).replace("Z", "+00:00"))
        )
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(ZoneInfo(tz_name)).strftime("%Y-%m-%d %H:%M")
    except (ValueError, KeyError):
        return str(occurred_at)


def build_ringkasan_projection(report: dict[str, Any]) -> dict[str, Any]:
    """Project Existing Business Studio daily report into read-only Univer Ringkasan sheet."""
    columns = list(LINKED_SHEET_DEFS[0]["columns"])
    period = dict(report["period"])
    period_label = f"{period['date']} ({period['timezone']})"

    cogs_idr = report["cogs_idr"]
    cogs_status = report["cogs_status"]
    gross_profit_idr = report["gross_profit_idr"]
    gross_profit_status = report["gross_profit_status"]
    ending_value = int(report["ending_inventory"]["total_value_idr"])
    currency = report["currency"]

    rows: list[tuple[str, str, dict[str, Any], str, str]] = [
        (
            "Omzet",
            period_label,
            _number_cell(int(report["revenue_idr"])),
            currency,
            "Pendapatan penjualan periode laporan",
        ),
        (
            "HPP",
            period_label,
            _number_cell(int(cogs_idr)) if cogs_idr is not None else _text_cell("Belum tersedia"),
            currency,
            "Status: assessed"
            if cogs_status == "assessed"
            else f"Status: {cogs_status} (ada penjualan dengan HPP terbuka)",
        ),
        (
            "Laba Kotor",
            period_label,
            _number_cell(int(gross_profit_idr))
            if gross_profit_idr is not None
            else _text_cell("Belum tersedia"),
            currency,
            "Status: assessed (Omzet - HPP)"
            if gross_profit_status == "assessed"
            else f"Status: {gross_profit_status} (HPP belum dinilai penuh)",
        ),
        (
            "Kas Masuk",
            period_label,
            _number_cell(int(report["cash_in_idr"])),
            currency,
            "Total arus kas masuk periode laporan",
        ),
        (
            "Kas Keluar",
            period_label,
            _number_cell(int(report["cash_out_idr"])),
            currency,
            "Total arus kas keluar periode laporan",
        ),
        (
            "Arus Kas Bersih",
            period_label,
            _number_cell(int(report["net_cash_flow_idr"])),
            currency,
            "Kas Masuk - Kas Keluar",
        ),
        (
            "Nilai Persediaan Akhir",
            period_label,
            _number_cell(ending_value),
            currency,
            "Nilai persediaan akhir periode laporan",
        ),
        (
            "Status Pajak",
            period_label,
            _text_cell(str(report["tax_status"])),
            "-",
            str(report["tax_reason"]),
        ),
    ]

    cell_data: dict[str, dict[str, dict[str, Any]]] = {
        "0": {str(idx): _text_cell(col) for idx, col in enumerate(columns)}
    }
    for row_idx, (metric, period_text, value_cell, unit, note) in enumerate(rows, start=1):
        cell_data[str(row_idx)] = {
            "0": _text_cell(metric),
            "1": _text_cell(period_text),
            "2": value_cell,
            "3": _text_cell(unit),
            "4": _text_cell(note),
        }

    return {
        "materialized": True,
        "period": period,
        "rowCount": max(20, len(rows) + 1),
        "columnCount": len(columns),
        "cellData": cell_data,
    }


_OFFERING_TYPE_LABELS: dict[str, str] = {
    "goods": "Barang",
    "service": "Jasa",
    "hybrid": "Kombinasi",
}


def build_produk_jasa_projection(
    offerings: list[dict[str, Any]],
    *,
    max_data_rows: int | None = None,
) -> dict[str, Any]:
    """Project authoritative BaselineService.list_offerings catalog into read-only Univer Produk & Jasa sheet."""
    limit = MAX_LINKED_DATA_ROWS if max_data_rows is None else max_data_rows
    columns = list(LINKED_SHEET_DEFS[1]["columns"])
    total_rows = len(offerings)
    truncated = total_rows > limit
    visible_offerings = offerings[:limit] if truncated else offerings

    cell_data: dict[str, dict[str, dict[str, Any]]] = {
        "0": {str(idx): _text_cell(col) for idx, col in enumerate(columns)}
    }
    for row_idx, item in enumerate(visible_offerings, start=1):
        offering_type_raw = str(item["offering_type"])
        jenis = _OFFERING_TYPE_LABELS.get(offering_type_raw, offering_type_raw)
        cost_source = item.get("cost_source")
        wa_unit_cost = item.get("wa_unit_cost_idr")
        service_cost = item.get("service_cost_idr")
        unit_cost = item.get("unit_cost_idr")

        if cost_source == "restricted":
            hpp_cell = _text_cell("Akses dibatasi")
        elif cost_source == "inventory_wa" and wa_unit_cost is not None:
            hpp_cell = _number_cell(int(wa_unit_cost))
        elif cost_source == "service_input" and service_cost is not None:
            hpp_cell = _text_cell(f"Estimasi jasa: {int(service_cost)}")
        elif cost_source == "hybrid" and unit_cost is not None:
            hpp_cell = _text_cell(f"Estimasi (WA+Jasa): {int(unit_cost)}")
        else:
            hpp_cell = _text_cell("Belum tersedia")

        status_label = "Arsip" if item.get("is_archived") or item.get("status") == "archived" else "Aktif"
        cell_data[str(row_idx)] = {
            "0": _text_cell(str(item["offering_id"])),
            "1": _text_cell(str(item["name"])),
            "2": _text_cell(jenis),
            "3": _text_cell(str(item["unit"])),
            "4": hpp_cell,
            "5": _number_cell(int(item["unit_price_idr"])),
            "6": _text_cell(status_label),
        }

    result: dict[str, Any] = {
        "materialized": True,
        "rowCount": max(20, len(visible_offerings) + 1),
        "columnCount": len(columns),
        "cellData": cell_data,
        "total_rows": total_rows,
        "returned_rows": len(visible_offerings),
        "truncated": truncated,
    }
    if truncated:
        result["max_rows"] = limit
        result["limit_notice"] = (
            f"Menampilkan {len(visible_offerings)} dari {total_rows} item katalog "
            f"(batas {limit} baris)."
        )
    return result


def build_pembelian_projection(
    report: dict[str, Any],
    *,
    max_data_rows: int | None = None,
) -> dict[str, Any]:
    """Project authoritative daily report purchases into read-only Univer Pembelian sheet.

    Contract:
    - Period/timezone matches Ringkasan (`report["period"]`: date, timezone, start_utc, end_utc).
    - Empty (`0` purchases) keeps `materialized=True` with header row `"0"` only; distinct from unavailable.
    - Preserves historical `total_cost_idr` (valid `0` stays numeric `0`), `qty`, `unit`, and `payment_method`.
    - No derived accounting totals, no NPWP/identity/actor fields.
    - Bounded to `max_data_rows` (default `MAX_LINKED_DATA_ROWS = 499`) with explicit truncation metadata.
    """
    limit = MAX_LINKED_DATA_ROWS if max_data_rows is None else max_data_rows
    columns = list(LINKED_SHEET_DEFS[2]["columns"])
    period = dict(report["period"])
    tz_name = str(period["timezone"])
    purchases = list((report.get("drill_down") or {}).get("purchases") or [])
    total_rows = len(purchases)
    truncated = total_rows > limit
    visible = purchases[:limit] if truncated else purchases

    cell_data: dict[str, dict[str, dict[str, Any]]] = {
        "0": {str(idx): _text_cell(col) for idx, col in enumerate(columns)}
    }
    for row_idx, item in enumerate(visible, start=1):
        payment_method = str(item.get("payment_method") or "cash")
        status_label = "Tercatat (Tunai)" if payment_method == "cash" else f"Tercatat ({payment_method})"
        cell_data[str(row_idx)] = {
            "0": _text_cell(_format_local_timestamp(item.get("occurred_at"), tz_name)),
            "1": _text_cell(str(item.get("purchase_id") or "Belum tersedia")),
            "2": _text_cell(str(item.get("offering_name") or item.get("offering_id") or "Belum tersedia")),
            "3": _decimal_number_cell(item.get("qty")),
            "4": _text_cell(str(item.get("unit") or "-")),
            "5": _int_or_unavailable_cell(item.get("total_cost_idr")),
            "6": _text_cell(status_label),
        }

    result: dict[str, Any] = {
        "materialized": True,
        "period": period,
        "rowCount": max(20, len(visible) + 1),
        "columnCount": len(columns),
        "cellData": cell_data,
        "total_rows": total_rows,
        "returned_rows": len(visible),
        "max_rows": limit,
        "truncated": truncated,
    }
    if truncated:
        result["limit_notice"] = (
            f"Menampilkan {len(visible)} dari {total_rows} baris pembelian "
            f"periode {period['date']} ({tz_name}, batas {limit} baris)."
        )
    return result


def build_penjualan_projection(
    report: dict[str, Any],
    *,
    max_data_rows: int | None = None,
) -> dict[str, Any]:
    """Project authoritative daily report sales at line-item granularity into read-only Univer Penjualan sheet.

    Contract (line-level anti-double-counting):
    - Period/timezone matches Ringkasan (`report["period"]`: date, timezone, start_utc, end_utc).
    - Emits 1 row per `sale_lines` entry (`Kode = line_id`) so multi-line sales never repeat
      `sale.total_revenue_idr` or `sale.total_cogs_idr` across lines.
    - Preserves `offering_type` (`Barang`/`Jasa`/`Kombinasi`), `unit`, historical `line.revenue_idr`,
      and historical `line.cogs_idr`.
    - Distinguishes valid `0` (`cost_status == "assessed"`, `cogs_idr == 0`) from open/unassessed HPP
      (`cost_status == "open"` or `cogs_idr is None` -> `"Belum tersedia"`).
    - Surfaces `tax_status` (`not_assessed`/`unknown`) verbatim without tax calculation or NPWP/identity fields.
    - Bounded to `max_data_rows` (default `MAX_LINKED_DATA_ROWS = 499`) with explicit truncation metadata.
    """
    limit = MAX_LINKED_DATA_ROWS if max_data_rows is None else max_data_rows
    columns = list(LINKED_SHEET_DEFS[3]["columns"])
    period = dict(report["period"])
    tz_name = str(period["timezone"])
    sales = list((report.get("drill_down") or {}).get("sales") or [])

    line_records: list[tuple[dict[str, Any], dict[str, Any] | None]] = []
    for sale in sales:
        lines = list(sale.get("lines") or [])
        if lines:
            for line in lines:
                line_records.append((sale, line))
        else:
            line_records.append((sale, None))

    total_rows = len(line_records)
    truncated = total_rows > limit
    visible = line_records[:limit] if truncated else line_records

    cell_data: dict[str, dict[str, dict[str, Any]]] = {
        "0": {str(idx): _text_cell(col) for idx, col in enumerate(columns)}
    }
    for row_idx, (sale, line) in enumerate(visible, start=1):
        occurred_text = _format_local_timestamp(sale.get("occurred_at"), tz_name)
        tax_status = str(sale.get("tax_status") or report.get("tax_status") or "not_assessed")
        if line is not None:
            raw_type = str(line.get("offering_type") or "")
            jenis = _OFFERING_TYPE_LABELS.get(raw_type, raw_type or "-")
            cost_status = str(line.get("cost_status") or "open")
            cogs_val = line.get("cogs_idr")
            hpp_cell = (
                _number_cell(int(cogs_val))
                if cost_status == "assessed" and cogs_val is not None
                else _text_cell("Belum tersedia")
            )
            cell_data[str(row_idx)] = {
                "0": _text_cell(occurred_text),
                "1": _text_cell(str(line.get("line_id") or sale.get("sale_id") or "Belum tersedia")),
                "2": _text_cell(str(line.get("offering_name") or line.get("offering_id") or "Belum tersedia")),
                "3": _text_cell(jenis),
                "4": _decimal_number_cell(line.get("qty")),
                "5": _text_cell(str(line.get("unit") or "-")),
                "6": _int_or_unavailable_cell(line.get("revenue_idr")),
                "7": hpp_cell,
                "8": _text_cell(cost_status),
                "9": _text_cell(tax_status),
            }
        else:
            cost_status = str(sale.get("cogs_status") or "open")
            cogs_val = sale.get("total_cogs_idr")
            hpp_cell = (
                _number_cell(int(cogs_val))
                if cost_status == "assessed" and cogs_val is not None
                else _text_cell("Belum tersedia")
            )
            cell_data[str(row_idx)] = {
                "0": _text_cell(occurred_text),
                "1": _text_cell(str(sale.get("sale_id") or "Belum tersedia")),
                "2": _text_cell("Belum tersedia"),
                "3": _text_cell("-"),
                "4": _text_cell("Belum tersedia"),
                "5": _text_cell("-"),
                "6": _int_or_unavailable_cell(sale.get("total_revenue_idr")),
                "7": hpp_cell,
                "8": _text_cell(cost_status),
                "9": _text_cell(tax_status),
            }

    result: dict[str, Any] = {
        "materialized": True,
        "period": period,
        "rowCount": max(20, len(visible) + 1),
        "columnCount": len(columns),
        "cellData": cell_data,
        "total_rows": total_rows,
        "returned_rows": len(visible),
        "max_rows": limit,
        "truncated": truncated,
    }
    if truncated:
        result["limit_notice"] = (
            f"Menampilkan {len(visible)} dari {total_rows} baris penjualan "
            f"periode {period['date']} ({tz_name}, batas {limit} baris)."
        )
    return result


def _period_projection(columns: list[str], rows: list[list[dict[str, Any]]], period: dict[str, Any]) -> dict[str, Any]:
    visible = rows[:MAX_LINKED_DATA_ROWS]
    truncated = len(visible) < len(rows)
    return {
        "materialized": True,
        "period": period,
        "rowCount": max(20, len(visible) + 1),
        "columnCount": len(columns),
        "cellData": {
            str(index): {str(column): cell for column, cell in enumerate(row)}
            for index, row in enumerate([[_text_cell(name) for name in columns], *visible])
        },
        "total_rows": len(rows),
        "returned_rows": len(visible),
        "max_rows": MAX_LINKED_DATA_ROWS,
        "truncated": truncated,
        **({"limit_notice": f"Menampilkan {len(visible)} dari {len(rows)} baris."} if truncated else {}),
    }


def _inventory_projection(report: dict[str, Any], columns: list[str]) -> dict[str, Any]:
    items = sorted(report["ending_inventory"]["items"], key=lambda item: (item["name"], item["offering_id"]))
    rows = [
        [_text_cell(item["offering_id"]), _text_cell(item["name"]), _decimal_number_cell(item["qty_remaining"]),
         _text_cell(item["unit"]), _int_or_unavailable_cell(item["value_idr"])]
        for item in items
    ]
    return _period_projection(columns, rows, report["period"])


def _finance_projection(report: dict[str, Any], columns: list[str]) -> dict[str, Any]:
    period = report["period"]
    movements = sorted(report["drill_down"]["cash_movements"], key=lambda item: (str(item["occurred_at"]), item["cash_id"]))
    net = 0
    rows = []
    for item in movements:
        incoming = item["direction"] == "in"
        amount = int(item["amount_idr"])
        net += amount if incoming else -amount
        rows.append([
            _text_cell(_format_local_timestamp(item["occurred_at"], period["timezone"])),
            _text_cell("Masuk" if incoming else "Keluar"), _text_cell(item["reference_type"]),
            _text_cell(item["reference_id"]), _number_cell(amount), _number_cell(net),
        ])
    return _period_projection(columns, rows, period)


def _currency_cell(value: int | None) -> dict[str, Any]:
    if value is None or abs(value) > 2**53 - 1:
        return _text_cell("Belum tersedia")
    return {**_number_cell(value), "s": {"n": {"pattern": '"Rp" #,##0'}}}


def _costing_rows(offerings: list[dict[str, Any]], report: dict[str, Any]) -> list[list[dict[str, Any]]]:
    rows = [
        [_text_cell({"inventory_wa": "Rata-rata tertimbang", "service_input": "Estimasi jasa", "hybrid": "Estimasi gabungan"}.get(item.get("cost_source"), "Estimasi")),
         _text_cell(item["name"]), _number_cell(1), _text_cell(item["unit"]),
         _currency_cell(item.get("unit_cost_idr")), _text_cell("Belum tersedia")]
        for item in offerings if not item["is_archived"]
    ]
    rows.extend(
        [_text_cell("Penjualan aktual"), _text_cell(line["offering_name"]), _decimal_number_cell(line.get("qty")),
         _text_cell(line["unit"]), _text_cell("Belum tersedia"),
         _currency_cell(line.get("cogs_idr") if line.get("cost_status") == "assessed" else None)]
        for sale in report["drill_down"]["sales"] for line in sale.get("lines", [])
    )
    return rows


def _bep_rows(offerings: list[dict[str, Any]], fixed_cost: int | None) -> list[list[dict[str, Any]]]:
    rows = []
    for item in offerings:
        if item["is_archived"]:
            continue
        price = item["unit_price_idr"]
        cost = item.get("unit_cost_idr")
        result = compute_price_simulation(selling_price_idr=price, discount_percent=Decimal(0), unit_cost_idr=cost)
        contribution = result["gross_delta_idr"]
        margin = result["margin_percent"]
        units = None
        if fixed_cost is not None and contribution is not None and contribution > 0:
            units = (fixed_cost + contribution - 1) // contribution
        row = len(rows) + 2
        unit_cell = _text_cell("Belum tersedia") if units is None else {
            **_number_cell(units), "f": f"=ROUNDUP(D{row}/E{row},0)",
        }
        revenue_cell = _currency_cell(None if units is None else units * price)
        if units is not None and revenue_cell["t"] == 2:
            revenue_cell["f"] = f"=G{row}*B{row}"
        rows.append([
            _text_cell(item["name"]), _currency_cell(price), _currency_cell(cost), _currency_cell(fixed_cost),
            _currency_cell(contribution),
            _text_cell("Belum tersedia") if margin is None else {
                **_number_cell(float(Decimal(margin) / 100)), "s": {"n": {"pattern": "0.00%"}},
            },
            unit_cell, revenue_cell,
        ])
    return rows


def build_linked_sheets_metadata(
    ringkasan_report: dict[str, Any] | None = None,
    offerings: list[dict[str, Any]] | None = None,
    fixed_cost_idr: int | None = None,
) -> list[dict[str, Any]]:
    """Return fresh server-owned read-only descriptors for linked business sheets."""
    sheets: list[dict[str, Any]] = []
    for item in LINKED_SHEET_DEFS:
        entry = {**item, "columns": list(item["columns"])}
        if item["id"] == "ringkasan" and ringkasan_report is not None:
            entry.update(build_ringkasan_projection(ringkasan_report))
        elif item["id"] == "produk-jasa" and offerings is not None:
            entry.update(build_produk_jasa_projection(offerings))
        elif item["id"] == "pembelian" and ringkasan_report is not None:
            entry.update(build_pembelian_projection(ringkasan_report))
        elif item["id"] == "penjualan" and ringkasan_report is not None:
            entry.update(build_penjualan_projection(ringkasan_report))
        elif item["id"] == "persediaan" and ringkasan_report is not None:
            entry.update(_inventory_projection(ringkasan_report, entry["columns"]))
        elif item["id"] == "keuangan" and ringkasan_report is not None:
            entry.update(_finance_projection(ringkasan_report, entry["columns"]))
        elif item["id"] == "hpp-costing" and ringkasan_report is not None and offerings is not None:
            entry.update(_period_projection(entry["columns"], _costing_rows(offerings, ringkasan_report), ringkasan_report["period"]))
        elif item["id"] == "bep" and ringkasan_report is not None and offerings is not None:
            entry.update(_period_projection(entry["columns"], _bep_rows(offerings, fixed_cost_idr), ringkasan_report["period"]))
        sheets.append(entry)
    return sheets


def default_workbook_payload() -> dict[str, Any]:
    """Return the initial empty custom workbook structure for a workspace."""
    return {
        "id": DEFAULT_WORKBOOK_ID,
        "name": DEFAULT_WORKBOOK_NAME,
        "sheetOrder": [DEFAULT_CUSTOM_SHEET_ID],
        "sheets": {
            DEFAULT_CUSTOM_SHEET_ID: {
                "id": DEFAULT_CUSTOM_SHEET_ID,
                "name": DEFAULT_CUSTOM_SHEET_NAME,
                "rowCount": 100,
                "columnCount": 26,
                "cellData": {},
            }
        },
        "styles": {},
    }


def _invalid_workbook(detail: str = "Isi workbook tidak valid.") -> DomainError:
    return DomainError(422, "invalid_workbook", detail)


def _is_canonical_index(value: str, limit: int) -> bool:
    return (
        isinstance(value, str)
        and value.isascii()
        and value.isdecimal()
        and len(value) <= 4
        and str(int(value)) == value
        and 0 <= int(value) < limit
    )


def _validate_bounded_style_value(style_obj: Any, depth: int = 0) -> None:
    if depth > 2:
        raise _invalid_workbook("Format style cell terlalu dalam.")
    if isinstance(style_obj, dict):
        if len(style_obj) > 16:
            raise _invalid_workbook("Format style cell melebihi batas properti.")
        for k, v in style_obj.items():
            if not isinstance(k, str) or not (1 <= len(k) <= 32):
                raise _invalid_workbook("Kunci style cell tidak valid.")
            _validate_bounded_style_value(v, depth + 1)
        return
    if isinstance(style_obj, str):
        if len(style_obj) > 128:
            raise _invalid_workbook("Nilai teks style cell terlalu panjang.")
        return
    if type(style_obj) is bool or type(style_obj) is int:
        return
    if type(style_obj) is float and math.isfinite(style_obj):
        return
    raise _invalid_workbook("Tipe nilai style cell tidak didukung.")


def _validate_styles(raw_styles: Any) -> dict[str, Any]:
    if raw_styles is None:
        return {}
    if not isinstance(raw_styles, dict) or len(raw_styles) > MAX_STYLES:
        raise _invalid_workbook("Daftar styles workbook melebihi batas atau tidak valid.")
    normalized: dict[str, Any] = {}
    for key, val in raw_styles.items():
        if not isinstance(key, str) or not _ID_RE.match(key) or not isinstance(val, dict):
            raise _invalid_workbook("Entri style workbook tidak valid.")
        _validate_bounded_style_value(val, 0)
        encoded = json.dumps(val, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
        if len(encoded.encode("utf-8")) > MAX_STYLE_BYTES:
            raise _invalid_workbook("Ukuran style workbook melebihi batas.")
        normalized[key] = val
    return normalized


# The exporter emits no external relationships or defined names. Limit formulas
# opened by downstream spreadsheet applications to known local calculations.
_XLSX_FUNCTIONS = frozenset("""
ABS ACOS ACOSH AND ASIN ASINH ATAN ATAN2 ATANH AVERAGE AVERAGEIF AVERAGEIFS
CEILING CEILING.MATH CHOOSE CONCAT CONCATENATE COS COSH COUNT COUNTA COUNTBLANK
COUNTIF COUNTIFS DATE DATEDIF DATEVALUE DAY DAYS EDATE EOMONTH EVEN EXACT EXP
FALSE FILTER FIND FLOOR FLOOR.MATH FV HLOOKUP IF IFERROR IFNA IFS INDEX INT
IRR ISBLANK ISERROR ISNA ISNUMBER ISTEXT LEFT LEN LN LOG LOG10 LOWER MATCH
MAX MAXIFS MEDIAN MID MIN MINIFS MOD MONTH MROUND NA NETWORKDAYS NOT NOW NPER
NPV ODD OR PI PMT POWER PRODUCT PROPER PV RATE REPLACE REPT RIGHT ROUND
ROUNDDOWN ROUNDUP SEARCH SIGN SIN SINH SORT SQRT STDEV STDEV.P STDEV.S
SUBSTITUTE SUBTOTAL SUM SUMIF SUMIFS SUMPRODUCT SWITCH TAN TANH TEXT TEXTJOIN
TIME TODAY TRANSPOSE TRIM TRUE TRUNC UNIQUE UPPER VALUE VLOOKUP WEEKDAY
XLOOKUP XMATCH XOR YEAR
""".split())
_XLSX_LITERALS = re.compile(r""" "(?:""|[^"])*" | '(?:''|[^'])*' """, re.VERBOSE)
_XLSX_FUNCTION_CALL = re.compile(r"([A-Za-z_][A-Za-z0-9_.]*)\s*\(")
_XLSX_INVALID_XML = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ud800-\udfff\ufffe\uffff]")
_XLSX_INVALID_NAME = re.compile(r"[\[\]:*?/\\\x00-\x1f]")


def validate_xlsx_formula(formula: Any) -> str:
    if not isinstance(formula, str) or not formula.startswith("=") or not 2 <= len(formula) <= MAX_CELL_TEXT_LEN:
        raise _invalid_workbook("Rumus XLSX tidak valid.")
    if _XLSX_INVALID_XML.search(formula):
        raise _invalid_workbook("Rumus XLSX mengandung karakter yang tidak valid.")
    tokens = _XLSX_LITERALS.sub(
        lambda match: "!" if match[0].startswith("'") and not _XLSX_INVALID_NAME.search(match[0]) else
        ("[" if match[0].startswith("'") else '""'),
        formula[1:],
    )
    if re.search(r"[\[\]|\\']", tokens) or any(
        name.upper() not in _XLSX_FUNCTIONS for name in _XLSX_FUNCTION_CALL.findall(tokens)
    ):
        raise _invalid_workbook("Ekspor XLSX memerlukan rumus lokal. Periksa fungsi dan referensi eksternal.")
    return formula[1:]


def xlsx_text(value: str) -> str:
    # Escape Excel's literal escape marker before encoding XML control characters.
    value = re.sub(r"_x[0-9A-Fa-f]{4}_", lambda match: "_x005F_" + match[0][1:], value)
    return _XLSX_INVALID_XML.sub(lambda match: f"_x{ord(match[0]):04X}_", value)


def valid_xlsx_sheet_name(name: Any) -> bool:
    return (
        isinstance(name, str) and 1 <= len(name) <= 31 and bool(name.strip())
        and not name.startswith("'") and not name.endswith("'")
        and not _XLSX_INVALID_XML.search(name) and not _XLSX_INVALID_NAME.search(name)
        and name.casefold() != "history"
    )


def _validate_cell(cell: Any) -> dict[str, Any]:
    if not isinstance(cell, dict) or not cell or (cell.keys() - _CELL_KEYS):
        raise _invalid_workbook("Struktur cell workbook tidak valid.")
    if cell.keys().isdisjoint({"v", "f", "s"}):
        raise _invalid_workbook("Cell wajib memiliki nilai, rumus, atau style.")

    out: dict[str, Any] = {}
    if "v" in cell:
        val = cell["v"]
        if not (
            type(val) is bool
            or (isinstance(val, str) and len(val) <= MAX_CELL_TEXT_LEN)
            or (type(val) is int and abs(val) <= 2**53 - 1)
            or (type(val) is float and math.isfinite(val))
        ):
            raise _invalid_workbook("Nilai cell tidak valid.")
        out["v"] = val

    if "t" in cell:
        kind = cell["t"]
        if type(kind) is not int or kind not in {1, 2, 3, 4}:
            raise _invalid_workbook("Tipe cell tidak valid.")
        out["t"] = kind

    if "f" in cell:
        formula = cell["f"]
        if not isinstance(formula, str) or not formula.startswith("=") or len(formula) > MAX_CELL_TEXT_LEN:
            raise _invalid_workbook("Rumus cell harus diawali '=' dan tidak melebihi batas panjang.")
        out["f"] = formula

    if "s" in cell:
        style = cell["s"]
        if isinstance(style, str):
            if not _ID_RE.match(style):
                raise _invalid_workbook("Referensi style cell tidak valid.")
            out["s"] = style
        elif isinstance(style, dict):
            _validate_bounded_style_value(style, 0)
            encoded = json.dumps(style, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
            if len(encoded.encode("utf-8")) > MAX_STYLE_BYTES:
                raise _invalid_workbook("Style inline cell melebihi batas ukuran.")
            out["s"] = style
        else:
            raise _invalid_workbook("Properti style cell tidak valid.")

    return out


def validate_workbook_payload(data: dict[str, Any]) -> tuple[int, dict[str, Any], str]:
    """Validate native Univer custom-sheets workbook save payload and return (revision, normalized, canonical_json)."""
    if not isinstance(data, dict) or set(data) != {"workbook", "revision"}:
        raise _invalid_workbook("Payload wajib memuat 'workbook' dan 'revision'.")

    revision = data.get("revision")
    if type(revision) is not int or revision < 0:
        raise _invalid_workbook("Revision wajib berupa bilangan bulat >= 0.")

    wb = data.get("workbook")
    if not isinstance(wb, dict) or (wb.keys() - _WORKBOOK_KEYS):
        raise _invalid_workbook("Struktur workbook tidak valid.")

    wb_id = wb.get("id", DEFAULT_WORKBOOK_ID)
    if not isinstance(wb_id, str) or not _ID_RE.match(wb_id):
        raise _invalid_workbook("ID workbook tidak valid.")

    raw_name = wb.get("name", DEFAULT_WORKBOOK_NAME)
    if not isinstance(raw_name, str) or not raw_name.strip() or len(raw_name.strip()) > 120 or any(c in raw_name for c in "\r\n\0"):
        raise _invalid_workbook("Nama workbook tidak valid (1..120 karakter).")
    wb_name = raw_name.strip()

    sheet_order = wb.get("sheetOrder")
    sheets = wb.get("sheets")
    if not isinstance(sheet_order, list) or not isinstance(sheets, dict):
        raise _invalid_workbook("Workbook wajib memiliki 'sheetOrder' dan 'sheets'.")
    if len(sheet_order) > MAX_CUSTOM_SHEETS or len(sheets) > MAX_CUSTOM_SHEETS:
        raise _invalid_workbook(f"Jumlah lembar kustom maksimal {MAX_CUSTOM_SHEETS}.")
    if any(not isinstance(sid, str) or not _ID_RE.match(sid) for sid in sheet_order):
        raise _invalid_workbook("ID sheet pada sheetOrder tidak valid.")
    if len(set(sheet_order)) != len(sheet_order) or set(sheet_order) != set(sheets.keys()):
        raise _invalid_workbook("sheetOrder dan sheets harus cocok tanpa duplikasi.")

    for sid in sheet_order:
        if sid.lower() in LINKED_SHEET_IDS:
            raise DomainError(
                422,
                "linked_sheet_read_only",
                "Sheet bisnis terhubung dikelola server dan bersifat baca-saja; hanya lembar kustom yang dapat disimpan.",
                {"workbook": f"Sheet '{sid}' bersifat baca-saja."},
            )

    styles = _validate_styles(wb.get("styles"))
    seen_names: set[str] = set()
    normalized_sheets: dict[str, dict[str, Any]] = {}
    total_cells = 0

    for sid in sheet_order:
        raw_sheet = sheets[sid]
        if not isinstance(raw_sheet, dict) or (raw_sheet.keys() - _SHEET_KEYS):
            raise _invalid_workbook(f"Struktur sheet '{sid}' tidak valid.")
        if "id" in raw_sheet and raw_sheet["id"] != sid:
            raise _invalid_workbook(f"ID sheet '{sid}' tidak konsisten.")

        raw_sname = raw_sheet.get("name")
        if (
            not isinstance(raw_sname, str)
            or not raw_sname.strip()
            or len(raw_sname.strip()) > 80
            or any(c in raw_sname for c in "\r\n\0")
        ):
            raise _invalid_workbook(f"Nama sheet '{sid}' tidak valid (1..80 karakter).")
        sname = raw_sname.strip()
        sname_lower = sname.lower()
        if sname_lower in LINKED_SHEET_NAMES_LOWER:
            raise DomainError(
                422,
                "linked_sheet_read_only",
                "Nama sheet terhubung dicadangkan untuk data Business Studio baca-saja.",
                {"workbook": f"Nama sheet '{sname}' dicadangkan."},
            )
        if sname_lower in seen_names:
            raise _invalid_workbook(f"Nama sheet '{sname}' duplikat.")
        seen_names.add(sname_lower)

        row_count = raw_sheet.get("rowCount", 100)
        col_count = raw_sheet.get("columnCount", 26)
        if type(row_count) is not int or not (1 <= row_count <= MAX_ROWS):
            raise _invalid_workbook(f"rowCount sheet '{sid}' harus 1..{MAX_ROWS}.")
        if type(col_count) is not int or not (1 <= col_count <= MAX_COLUMNS):
            raise _invalid_workbook(f"columnCount sheet '{sid}' harus 1..{MAX_COLUMNS}.")

        tab_color = raw_sheet.get("tabColor")
        if tab_color is not None and (not isinstance(tab_color, str) or not _HEX_COLOR_RE.match(tab_color)):
            raise _invalid_workbook(f"tabColor sheet '{sid}' harus berupa hex color.")

        hidden = raw_sheet.get("hidden", 0)
        if type(hidden) is not int or hidden not in (0, 1, 2):
            raise _invalid_workbook(f"Visibility sheet '{sid}' tidak valid.")

        raw_cells = raw_sheet.get("cellData", {})
        if not isinstance(raw_cells, dict):
            raise _invalid_workbook(f"cellData sheet '{sid}' harus berupa object.")

        normalized_cells: dict[str, dict[str, dict[str, Any]]] = {}
        for r_key, row_obj in raw_cells.items():
            if not _is_canonical_index(r_key, row_count) or not isinstance(row_obj, dict):
                raise _invalid_workbook(f"Indeks baris pada sheet '{sid}' tidak valid.")
            if not row_obj:
                continue
            norm_row: dict[str, dict[str, Any]] = {}
            for c_key, cell_obj in row_obj.items():
                if not _is_canonical_index(c_key, col_count):
                    raise _invalid_workbook(f"Indeks kolom pada sheet '{sid}' tidak valid.")
                total_cells += 1
                if total_cells > MAX_TOTAL_CELLS:
                    raise _invalid_workbook(f"Total cell terisi melebihi batas {MAX_TOTAL_CELLS}.")
                norm_row[c_key] = _validate_cell(cell_obj)
            if norm_row:
                normalized_cells[r_key] = norm_row

        sheet_entry: dict[str, Any] = {
            "id": sid,
            "name": sname,
            "rowCount": row_count,
            "columnCount": col_count,
            "cellData": normalized_cells,
        }
        if tab_color is not None:
            sheet_entry["tabColor"] = tab_color
        if hidden:
            sheet_entry["hidden"] = hidden
        normalized_sheets[sid] = sheet_entry

    normalized_wb: dict[str, Any] = {
        "id": wb_id,
        "name": wb_name,
        "sheetOrder": list(sheet_order),
        "sheets": normalized_sheets,
        "styles": styles,
    }

    try:
        encoded = json.dumps(normalized_wb, sort_keys=True, ensure_ascii=False, separators=(",", ":"))
        raw_bytes = encoded.encode("utf-8")
    except UnicodeEncodeError as exc:
        raise _invalid_workbook("Encoding UTF-8 workbook tidak valid.") from exc

    if len(raw_bytes) > MAX_WORKBOOK_JSON_BYTES:
        raise DomainError(
            422,
            "workbook_too_large",
            f"Ukuran workbook melebihi batas maksimum {MAX_WORKBOOK_JSON_BYTES} byte.",
        )

    return revision, normalized_wb, encoded


def save_custom_workbook(service: Any, workspace_id: str, principal: str, data: dict[str, Any]) -> int:
    """Persist a validated custom workbook under the owner and revision guards."""
    with service._tx(immediate=True) as conn:
        conn.acquire_write_lock(f"workbook:{workspace_id}")
        role = service._assert_workspace_access(conn, workspace_id, principal)
        if role != "owner":
            raise DomainError(
                403,
                "forbidden",
                "Hanya pemilik ruang kerja yang dapat menyimpan workbook.",
            )
        service._assert_workspace_capability_tx(conn, workspace_id, principal, "spreadsheet.read")
        service._assert_workspace_capability_tx(conn, workspace_id, principal, "spreadsheet.write")
        expected_revision, _, encoded = validate_workbook_payload(data)
        row = conn.execute(
            "SELECT workbook_json, revision FROM v3_workbooks WHERE workspace_id = ?",
            (workspace_id,),
        ).fetchone()
        current_revision = int(row["revision"]) if row else 0
        if row and row["workbook_json"] == encoded and expected_revision in (current_revision, current_revision - 1):
            return current_revision
        if current_revision != expected_revision:
            raise DomainError(
                409,
                "workbook_conflict",
                "Workbook telah berubah. Muat ulang sebelum menyimpan perubahan Anda.",
            )
        new_revision = current_revision + 1
        now_utc = datetime.now(timezone.utc).isoformat()
        conn.execute(
            """
            INSERT INTO v3_workbooks (workspace_id, workbook_json, revision, updated_at)
            VALUES (?, ?, ?, ?)
            ON CONFLICT (workspace_id) DO UPDATE SET
                workbook_json = excluded.workbook_json,
                revision = excluded.revision,
                updated_at = excluded.updated_at
            """,
            (workspace_id, encoded, new_revision, now_utc),
        )
    return new_revision


def register_workbook_routes(
    app: FastAPI,
    actor_dep: Callable[..., str],
    payload_dep: Callable[..., Any],
    reply_fn: Callable[..., Any],
    body_schema_fn: Callable[..., dict[str, Any]],
    item_model: Any,
) -> None:
    """Register GET/PUT /v1/workspaces/{workspace_id}/workbook on the FastAPI V3 app."""

    @app.get("/v1/workspaces/{workspace_id}/workbook", response_model=item_model)
    def load_workbook(request: Request, workspace_id: str, principal: str = Depends(actor_dep)):
        service = request.app.state.service
        params = parse_qs(request.url.query)
        date_param = params.get("date", [None])[0]
        raw_fixed_cost = params.get("bep_fixed_cost_idr", [None])[0]
        fixed_cost = None
        if raw_fixed_cost is not None:
            if not 1 <= len(raw_fixed_cost) <= 13 or not raw_fixed_cost.isascii() or not raw_fixed_cost.isdecimal() or int(raw_fixed_cost) > 10**12:
                raise DomainError(422, "invalid_bep_fixed_cost", "Biaya tetap harus berupa rupiah bulat antara 0 dan 1 triliun.")
            fixed_cost = int(raw_fixed_cost)
        with service._tx() as conn:
            if service.backend == "postgres":
                conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY")
            role = service._assert_workspace_capability_tx(conn, workspace_id, principal, "spreadsheet.read")
            row = conn.execute(
                "SELECT workbook_json, revision FROM v3_workbooks WHERE workspace_id = ?",
                (workspace_id,),
            ).fetchone()
            capabilities = service.get_workspace_capabilities(workspace_id, principal, connection=conn)
            report = service.get_daily_report(workspace_id, principal, date_str=date_param, connection=conn) if all(
                capabilities.get(key) for key in ("finance.read", "inventory.read", "products.read")
            ) else None
            offerings = service.list_offerings(workspace_id, principal, connection=conn) if capabilities.get("products.read") else None
        workbook_data = json.loads(row["workbook_json"]) if row else default_workbook_payload()
        revision = int(row["revision"]) if row else 0
        linked_sheets = build_linked_sheets_metadata(report, offerings, fixed_cost)
        return reply_fn(
            request,
            200,
            item={
                "workbook": workbook_data,
                "linked_sheets": linked_sheets,
                "linked_projections_status": "complete" if all(sheet["materialized"] for sheet in linked_sheets) else "partial",
                "revision": revision,
                "can_edit": role == "owner" and capabilities.get("spreadsheet.write", False),
            },
        )

    @app.put(
        "/v1/workspaces/{workspace_id}/workbook",
        response_model=item_model,
        openapi_extra=body_schema_fn("workbook", "revision"),
    )
    def save_workbook(
        request: Request,
        workspace_id: str,
        principal: str = Depends(actor_dep),
        data: dict = Depends(payload_dep),
    ):
        service = request.app.state.service
        revision = save_custom_workbook(service, workspace_id, principal, data)
        return reply_fn(request, 200, item={"revision": revision})
