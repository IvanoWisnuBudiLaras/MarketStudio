"""Native Univer workbook persistence slice (custom sheets, CAS, workspace auth, bounded JSON)."""

from __future__ import annotations

import json
import math
import re
import uuid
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
MAX_WORKBOOK_RESOURCE_CHARS = 380_000
MAX_DRAWING_RESOURCES = 4
MAX_DRAWINGS_PER_SHEET = 100
MAX_IMAGE_CHARS = 300_000
_DRAWING_RESOURCE_NAME = "SHEET_DRAWING_PLUGIN"
_IMAGE_DATA_URL_RE = re.compile(r"^data:image/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$")

DEFAULT_WORKBOOK_ID = "marketstudio-spreadsheet"
DEFAULT_WORKBOOK_NAME = "Data Usaha"
DEFAULT_CUSTOM_SHEET_ID = "lembar-kustom"
DEFAULT_CUSTOM_SHEET_NAME = "Lembar Kustom"

_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")
_HEX_COLOR_RE = re.compile(r"^#[0-9A-Fa-f]{6}(?:[0-9A-Fa-f]{2})?$")
_WORKBOOK_KEYS = frozenset({"id", "name", "sheetOrder", "sheets", "styles", "resources"})
_SHEET_KEYS = frozenset({"id", "name", "rowCount", "columnCount", "tabColor", "cellData", "hidden", "rowData", "columnData"})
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
        table = """
            CREATE TABLE IF NOT EXISTS v3_workbooks (
                workspace_id TEXT NOT NULL REFERENCES workspaces(workspace_id) ON DELETE CASCADE,
                workbook_id TEXT NOT NULL DEFAULT 'default',
                display_name TEXT NOT NULL DEFAULT 'Data Usaha',
                workbook_kind TEXT NOT NULL DEFAULT 'template' CHECK (workbook_kind IN ('template', 'custom')),
                workbook_json TEXT NOT NULL,
                revision INTEGER NOT NULL,
                updated_at TEXT NOT NULL,
                PRIMARY KEY (workspace_id, workbook_id)
            )
        """
        conn.execute(table)
        columns = {row["name"] for row in conn.execute("PRAGMA table_info(v3_workbooks)").fetchall()}
        if "workbook_id" not in columns:
            conn.execute("ALTER TABLE v3_workbooks RENAME TO v3_workbooks_single")
            conn.execute(table)
            conn.execute(
                """INSERT INTO v3_workbooks (workspace_id, workbook_json, revision, updated_at)
                   SELECT workspace_id, workbook_json, revision, updated_at FROM v3_workbooks_single"""
            )
            conn.execute("DROP TABLE v3_workbooks_single")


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
            _text_cell("Masuk" if incoming else "Keluar"),
            _text_cell("Pembalikan transaksi" if item["reference_type"] == "transaction_reversal" else item["reference_type"]),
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


# Methods describe the server projection, never spreadsheet-side substitutes.
_LINKED_METHODS = {
    "ringkasan": ("Laporan harian", [
        "Nama metrik laporan harian.", "Tanggal usaha dan zona waktu laporan.", "Agregat resmi dari layanan laporan.",
        "Mata uang atau satuan sumber.", "Status dan keterangan dari laporan.",
    ]),
    "produk-jasa": ("Katalog usaha", [
        "ID produk dari katalog.", "Nama produk dari katalog.", "Jenis produk atau jasa dari katalog.", "Satuan jual.",
        "Rata-rata tertimbang untuk barang. Jasa memakai biaya yang dimasukkan; gabungan memakai kedua sumber. Hak akses dapat menyembunyikan HPP.",
        "Harga jual satuan terakhir yang tersimpan.", "Status aktif atau arsip dari katalog.",
    ]),
    "pembelian": ("Ledger pembelian", [
        "Waktu efektif transaksi dalam zona waktu usaha.", "ID pembelian tercatat.", "Nama atau ID produk transaksi.",
        "Jumlah unit dari pembelian.", "Satuan produk.", "Nominal pembelian yang dicatat pada transaksi.", "Metode pembayaran dari transaksi.",
    ]),
    "penjualan": ("Ledger penjualan", [
        "Waktu efektif transaksi dalam zona waktu usaha.", "ID baris penjualan atau ID transaksi.", "Nama atau ID produk transaksi.",
        "Jenis produk pada baris transaksi.", "Jumlah unit yang dijual.", "Satuan produk.",
        "Nominal yang disimpan ketika penjualan dicatat.", "HPP aktual yang disimpan pada penjualan; biaya terbuka tidak ditaksir.",
        "Status penilaian HPP.", "Status pajak dari transaksi atau laporan.",
    ]),
    "persediaan": ("Ledger mutasi stok", [
        "ID produk tercatat.", "Nama produk katalog.", "Jumlah delta unit hingga akhir periode.", "Satuan produk.",
        "Biaya mutasi masuk dikurangi biaya mutasi keluar hingga akhir periode.",
    ]),
    "keuangan": ("Ledger arus kas", [
        "Waktu efektif kas dalam zona waktu usaha.", "Arah kas dari ledger.", "Jenis transaksi sumber.",
        "ID transaksi sumber.", "Nominal mutasi kas.", "Akumulasi kas masuk dikurangi kas keluar pada hari laporan.",
    ]),
    "hpp-costing": ("Katalog, persediaan, dan ledger penjualan", [
        "Jenis sumber biaya katalog atau penjualan aktual.", "Nama produk atau jasa.", "Satu unit estimasi atau jumlah aktual terjual.",
        "Satuan produk.", "Estimasi biaya per unit dari domain katalog.", "HPP aktual yang tersimpan pada baris penjualan.",
    ]),
    "bep": ("Simulasi biaya dan harga dari domain", [
        "Nama produk atau jasa.", "Harga jual satuan tersimpan.", "Estimasi HPP satuan dari domain katalog.",
        "Biaya tetap yang dimasukkan pengguna.", "Harga jual dikurangi estimasi HPP.",
        "Kontribusi dibagi harga jual jika harga positif.", "Biaya tetap dibagi kontribusi positif, dibulatkan ke atas.",
        "BEP unit dikali harga jual.",
    ]),
}
_SUMMARY_VALUE_METHODS = [
    "Total penjualan dikurangi pembalikan penjualan pada periode.",
    "Total HPP penjualan dikurangi HPP yang dibalik. HPP terbuka membuat nilai belum tersedia.",
    "Omzet dikurangi HPP jika HPP lengkap.",
    "Jumlah nominal mutasi kas masuk pada periode.",
    "Jumlah nominal mutasi kas keluar pada periode.",
    "Kas masuk dikurangi kas keluar.",
    "Nilai mutasi stok masuk dikurangi nilai mutasi keluar sampai akhir periode.",
    "Status penilaian pajak yang dilaporkan domain.",
]


def build_linked_sheets_metadata(
    ringkasan_report: dict[str, Any] | None = None,
    offerings: list[dict[str, Any]] | None = None,
    fixed_cost_idr: int | None = None,
) -> list[dict[str, Any]]:
    """Return fresh server-owned read-only descriptors for linked business sheets."""
    sheets: list[dict[str, Any]] = []
    for item in LINKED_SHEET_DEFS:
        source, methods = _LINKED_METHODS[item["id"]]
        entry = {**item, "columns": list(item["columns"]), "source_label": source, "column_methods": methods}
        if item["id"] == "ringkasan":
            entry["value_methods"] = _SUMMARY_VALUE_METHODS
        if item["id"] == "ringkasan" and ringkasan_report is not None:
            entry.update(build_ringkasan_projection(ringkasan_report))
        elif item["id"] == "produk-jasa" and offerings is not None:
            entry.update(build_produk_jasa_projection(offerings))
            entry["snapshot_at"] = datetime.now(timezone.utc).isoformat()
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


def _validate_sheet_dimensions(
    raw: Any, limit: int, size_fields: tuple[str, ...], *, allow_auto_height: bool = False
) -> dict[str, dict[str, int | float]]:
    error = "Ukuran baris atau kolom tidak valid."
    allowed_fields = set(size_fields) | ({"ia"} if allow_auto_height else set())
    if not isinstance(raw, dict) or len(raw) > limit:
        raise _invalid_workbook(error)
    for index, entry in raw.items():
        if not _is_canonical_index(index, limit) or not isinstance(entry, dict) or not entry.keys() <= allowed_fields:
            raise _invalid_workbook(error)
        for field, value in entry.items():
            if field == "ia":
                if type(value) is not int or value not in (0, 1):
                    raise _invalid_workbook(error)
            elif type(value) not in (int, float) or not 0 <= value <= 16_384:
                raise _invalid_workbook(error)
    return {index: entry for index, entry in raw.items() if entry}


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


def _validate_drawing_value(value: Any, depth: int = 0) -> None:
    if depth > 8:
        raise _invalid_workbook("Struktur gambar terlalu dalam.")
    if isinstance(value, dict):
        if len(value) > 32:
            raise _invalid_workbook("Objek gambar memiliki terlalu banyak properti.")
        for key, item in value.items():
            if not isinstance(key, str) or not (1 <= len(key) <= 64):
                raise _invalid_workbook("Kunci objek gambar tidak valid.")
            _validate_drawing_value(item, depth + 1)
        return
    if isinstance(value, list):
        if len(value) > 1000:
            raise _invalid_workbook("Daftar pada gambar terlalu panjang.")
        for item in value:
            _validate_drawing_value(item, depth + 1)
        return
    if isinstance(value, str):
        if len(value) > MAX_IMAGE_CHARS:
            raise _invalid_workbook("Ukuran gambar melebihi batas.")
        lowered = value.strip().lower()
        if lowered.startswith("data:"):
            if not _IMAGE_DATA_URL_RE.match(value):
                raise _invalid_workbook("Format gambar harus data URL PNG/JPEG/WebP/GIF yang valid.")
        elif lowered.startswith(("javascript:", "vbscript:")):
            raise _invalid_workbook("Sumber gambar tidak diizinkan.")
        return
    if value is None or type(value) in (bool, int):
        return
    if type(value) is float and math.isfinite(value):
        return
    raise _invalid_workbook("Tipe nilai gambar tidak didukung.")

def _validate_workbook_resources(raw: Any, sheet_ids: set[str]) -> list[dict[str, str]]:
    """Validate image drawing resources: allowlisted plugin, bounded size, image data URLs only."""
    if raw is None:
        return []
    if not isinstance(raw, list) or len(raw) > MAX_DRAWING_RESOURCES:
        raise _invalid_workbook("Daftar resource gambar workbook tidak valid.")
    normalized: list[dict[str, str]] = []
    total_chars = 0
    for item in raw:
        if not isinstance(item, dict) or set(item) != {"name", "data"}:
            raise _invalid_workbook("Resource gambar workbook tidak valid.")
        name = item["name"]
        payload = item["data"]
        if name != _DRAWING_RESOURCE_NAME:
            raise _invalid_workbook("Jenis resource gambar tidak didukung.")
        if not isinstance(payload, str) or not payload:
            raise _invalid_workbook("Data resource gambar tidak valid.")
        total_chars += len(payload)
        if total_chars > MAX_WORKBOOK_RESOURCE_CHARS:
            raise _invalid_workbook("Ukuran gambar workbook melebihi batas.")
        try:
            parsed = json.loads(payload)
        except (ValueError, TypeError) as exc:
            raise _invalid_workbook("Data gambar workbook bukan JSON valid.") from exc
        if not isinstance(parsed, dict) or not parsed:
            raise _invalid_workbook("Data gambar workbook tidak valid.")
        for sub_id, sheet_val in parsed.items():
            if not isinstance(sub_id, str) or sub_id not in sheet_ids:
                raise _invalid_workbook("Gambar merujuk sheet yang tidak ada dalam payload simpan.")
            if not isinstance(sheet_val, dict) or set(sheet_val) - {"data", "order", "activeDrawing"}:
                raise _invalid_workbook("Struktur gambar sheet tidak valid.")
            drawings = sheet_val.get("data")
            if not isinstance(drawings, dict) or len(drawings) > MAX_DRAWINGS_PER_SHEET:
                raise _invalid_workbook("Daftar gambar sheet tidak valid.")
            order = sheet_val.get("order")
            if order is not None and (
                not isinstance(order, list)
                or len(order) > MAX_DRAWINGS_PER_SHEET
                or any(not isinstance(d, str) or d not in drawings for d in order)
            ):
                raise _invalid_workbook("Urutan gambar sheet tidak valid.")
            active = sheet_val.get("activeDrawing")
            if active is not None and (not isinstance(active, str) or active not in drawings):
                raise _invalid_workbook("Gambar aktif sheet tidak valid.")
            for drawing in drawings.values():
                if not isinstance(drawing, dict):
                    raise _invalid_workbook("Objek gambar tidak valid.")
                _validate_drawing_value(drawing)
        normalized.append({"name": name, "data": payload})
    return normalized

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
    resources = _validate_workbook_resources(wb.get("resources"), set(sheet_order))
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
        row_data = _validate_sheet_dimensions(raw_sheet.get("rowData", {}), row_count, ("h", "ah"), allow_auto_height=True)
        column_data = _validate_sheet_dimensions(raw_sheet.get("columnData", {}), col_count, ("w",))
        if row_data:
            sheet_entry["rowData"] = row_data
        if column_data:
            sheet_entry["columnData"] = column_data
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
    if resources:
        normalized_wb["resources"] = resources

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


def save_custom_workbook(service: Any, workspace_id: str, principal: str, data: dict[str, Any], workbook_id: str = "default") -> int:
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
            "SELECT workbook_json, revision FROM v3_workbooks WHERE workspace_id = ? AND workbook_id = ?",
            (workspace_id, workbook_id),
        ).fetchone()
        if row is None and workbook_id != "default":
            raise DomainError(404, "workbook_not_found", "Workbook tidak ditemukan.")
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
            INSERT INTO v3_workbooks (workspace_id, workbook_id, workbook_json, revision, updated_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT (workspace_id, workbook_id) DO UPDATE SET
                workbook_json = excluded.workbook_json,
                revision = excluded.revision,
                updated_at = excluded.updated_at
            """,
            (workspace_id, workbook_id, encoded, new_revision, now_utc),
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

    def requested_workbook(request: Request) -> str:
        return checked_workbook_id(request.query_params.get("workbook_id", "default"))

    def checked_workbook_id(workbook_id: Any) -> str:
        if not isinstance(workbook_id, str) or (workbook_id != "default" and not re.fullmatch(r"wb_[0-9a-f]{32}", workbook_id)):
            raise DomainError(422, "invalid_workbook_id", "Identitas workbook tidak valid.")
        return workbook_id

    @app.get("/v1/workspaces/{workspace_id}/workbooks", response_model=item_model)
    def list_workbooks(request: Request, workspace_id: str, principal: str = Depends(actor_dep)):
        service = request.app.state.service
        with service._tx() as conn:
            role = service._assert_workspace_capability_tx(conn, workspace_id, principal, "spreadsheet.read")
            rows = conn.execute(
                """SELECT workbook_id, display_name, workbook_kind FROM v3_workbooks
                   WHERE workspace_id = ? ORDER BY display_name, workbook_id""", (workspace_id,),
            ).fetchall()
            capabilities = service.get_workspace_capabilities(workspace_id, principal, connection=conn)
        entries = [dict(row) for row in rows]
        if not any(row["workbook_id"] == "default" for row in entries):
            entries.insert(0, {"workbook_id": "default", "display_name": "Data Usaha", "workbook_kind": "template"})
        return reply_fn(request, 200, item={
            "workbooks": entries, "can_edit": role == "owner" and capabilities.get("spreadsheet.write", False),
        })

    @app.post("/v1/workspaces/{workspace_id}/workbooks", response_model=item_model, status_code=201)
    @app.put("/v1/workspaces/{workspace_id}/workbooks", response_model=item_model)
    def write_workbook_name(request: Request, workspace_id: str, principal: str = Depends(actor_dep),
                            data: dict = Depends(payload_dep)):
        service = request.app.state.service
        name = data.get("name")
        if not isinstance(name, str) or not 1 <= len(name.strip()) <= 80 or any(ord(ch) < 32 for ch in name.strip()):
            raise DomainError(422, "invalid_workbook_name", "Nama workbook harus berisi 1–80 karakter.")
        create = request.method == "POST"
        kind = data.get("kind", "custom") if create else "template"
        if kind not in ("template", "custom"):
            raise DomainError(422, "invalid_workbook_kind", "Pilih Template atau Kustom.")
        workbook_id = "wb_" + uuid.uuid4().hex if create else requested_workbook(request)
        source_id = checked_workbook_id(data["source_workbook_id"]) if create and "source_workbook_id" in data else None
        with service._tx(immediate=True) as conn:
            conn.acquire_write_lock(f"workbook:{workspace_id}")
            role = service._assert_workspace_capability_tx(conn, workspace_id, principal, "spreadsheet.read")
            service._assert_workspace_capability_tx(conn, workspace_id, principal, "spreadsheet.write")
            if role != "owner":
                raise DomainError(403, "forbidden", "Hanya pemilik ruang kerja yang dapat mengelola workbook.")
            changes = conn.execute(
                """UPDATE v3_workbooks SET display_name = ? WHERE workspace_id = ? AND workbook_id = ?""",
                (name.strip(), workspace_id, workbook_id),
            ) if not create else None
            if create or not changes.rowcount:
                if not create and workbook_id != "default":
                    raise DomainError(404, "workbook_not_found", "Workbook tidak ditemukan.")
                snapshot = json.dumps(default_workbook_payload())
                if source_id is not None:
                    source = conn.execute(
                        """SELECT workbook_json, workbook_kind FROM v3_workbooks
                           WHERE workspace_id = ? AND workbook_id = ?""", (workspace_id, source_id),
                    ).fetchone()
                    if source:
                        snapshot, kind = source["workbook_json"], source["workbook_kind"]
                    elif source_id != "default":
                        raise DomainError(404, "workbook_not_found", "Workbook sumber tidak ditemukan.")
                    else:
                        kind = "template"
                conn.execute(
                    """INSERT INTO v3_workbooks
                           (workspace_id, workbook_id, display_name, workbook_kind, workbook_json, revision, updated_at)
                       VALUES (?, ?, ?, ?, ?, 0, ?)""",
                    (workspace_id, workbook_id, name.strip(), kind, snapshot,
                     datetime.now(timezone.utc).isoformat()),
                )
        return reply_fn(request, 201 if create else 200, item={"workbook_id": workbook_id, "display_name": name.strip(), "workbook_kind": kind})

    @app.get("/v1/workspaces/{workspace_id}/workbook", response_model=item_model)
    def load_workbook(request: Request, workspace_id: str, principal: str = Depends(actor_dep)):
        service = request.app.state.service
        workbook_id = requested_workbook(request)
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
                "SELECT workbook_json, revision, display_name, workbook_kind FROM v3_workbooks WHERE workspace_id = ? AND workbook_id = ?",
                (workspace_id, workbook_id),
            ).fetchone()
            if row is None and workbook_id != "default":
                raise DomainError(404, "workbook_not_found", "Workbook tidak ditemukan.")
            linked = row is None or row["workbook_kind"] == "template"
            capabilities = service.get_workspace_capabilities(workspace_id, principal, connection=conn)
            report = service.get_daily_report(workspace_id, principal, date_str=date_param, connection=conn) if linked and all(
                capabilities.get(key) for key in ("finance.read", "inventory.read", "products.read")
            ) else None
            offerings = service.list_offerings(workspace_id, principal, connection=conn) if linked and capabilities.get("products.read") else None
        workbook_data = json.loads(row["workbook_json"]) if row else default_workbook_payload()
        revision = int(row["revision"]) if row else 0
        linked_sheets = build_linked_sheets_metadata(report, offerings, fixed_cost) if linked else []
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
        revision = save_custom_workbook(service, workspace_id, principal, data, requested_workbook(request))
        return reply_fn(request, 200, item={"revision": revision})

MAX_XLSX_BYTES = 3 * 1024 * 1024
MAX_XLSX_UNCOMPRESSED_BYTES = 20 * 1024 * 1024
MAX_XLSX_MEMBERS = 300

_XLSX_ESCAPE_RE = re.compile(r"_x([0-9A-Fa-f]{4})_")


def _xlsx_unescape(value: str) -> str:
    return _XLSX_ESCAPE_RE.sub(lambda match: chr(int(match.group(1), 16)), value)


def parse_xlsx_workbook(data: bytes) -> dict[str, Any]:
    """Parse a bounded .xlsx file into a Univer-style snapshot of custom sheets.

    Values, formulas and sheet names are imported. Styles, merged cells, images,
    charts, dates and hidden sheets are not; every dropped part is reported in
    ``limitations`` instead of being silently discarded.
    """
    import io
    import posixpath
    import zipfile
    from xml.etree import ElementTree

    main_ns = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
    rel_ns = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"

    def invalid(message: str = "File XLSX tidak valid.") -> DomainError:
        return DomainError(422, "invalid_worksheet", message)

    if not isinstance(data, bytes) or not data or len(data) > MAX_XLSX_BYTES:
        raise invalid("File XLSX kosong atau melebihi batas ukuran.")
    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile:
        raise invalid() from None

    with archive:
        infos = archive.infolist()
        if (
            len(infos) > MAX_XLSX_MEMBERS
            or sum(info.file_size for info in infos) > MAX_XLSX_UNCOMPRESSED_BYTES
            or any(info.flag_bits & 0x1 for info in infos)
        ):
            raise invalid("File XLSX terlalu besar atau terenkripsi.")
        names = {info.filename for info in infos}

        def xml(name: str):
            if name not in names:
                return None
            try:
                return ElementTree.fromstring(archive.read(name))
            except ElementTree.ParseError:
                raise invalid() from None

        workbook_root = xml("xl/workbook.xml")
        if workbook_root is None:
            raise invalid()

        shared: list[str] = []
        shared_root = xml("xl/sharedStrings.xml")
        if shared_root is not None:
            for item in shared_root.findall(f"{main_ns}si"):
                shared.append(_xlsx_unescape("".join(node.text or "" for node in item.iter(f"{main_ns}t"))))

        targets: dict[str, str] = {}
        rels_root = xml("xl/_rels/workbook.xml.rels")
        if rels_root is not None:
            for rel in rels_root:
                if rel.get("TargetMode") == "External":
                    continue
                target = (rel.get("Target") or "").lstrip("/")
                resolved = posixpath.normpath(target if target.startswith("xl/") else posixpath.join("xl", target))
                if resolved.startswith("xl/") and resolved in names:
                    targets[rel.get("Id") or ""] = resolved

        def cell_position(ref: Any, fallback_row: int, fallback_column: int) -> tuple[int, int]:
            match = re.fullmatch(r"([A-Z]{1,3})(\d+)", ref) if isinstance(ref, str) else None
            if match is None:
                return fallback_row, fallback_column
            column = 0
            for char in match.group(1):
                column = column * 26 + (ord(char) - 64)
            return int(match.group(2)) - 1, column - 1

        def cell_payload(cell: Any) -> dict[str, Any]:
            raw_el = cell.find(f"{main_ns}v")
            raw = raw_el.text if raw_el is not None else None
            formula_el = cell.find(f"{main_ns}f")
            formula = formula_el.text if formula_el is not None and formula_el.text else None
            kind = cell.get("t")
            payload: dict[str, Any] = {}
            if formula:
                payload["f"] = "=" + formula
            if kind == "s":
                try:
                    payload["v"] = shared[int(raw)]
                except (TypeError, ValueError, IndexError):
                    payload.pop("v", None)
            elif kind == "inlineStr":
                payload["v"] = _xlsx_unescape("".join(node.text or "" for node in cell.iter(f"{main_ns}t")))
            elif kind in ("str", "e", "d"):
                payload["v"] = _xlsx_unescape(raw or "")
            elif kind == "b":
                payload["v"] = raw == "1"
            elif raw is not None and raw != "":
                # Identifiers (NIK, telepon, SKU) must not lose leading zeros or exact digits to float conversion.
                if re.fullmatch(r"-?0\d+|-?\d{16,}", raw):
                    payload["v"] = _xlsx_unescape(raw)
                else:
                    try:
                        number = float(raw)
                    except ValueError:
                        payload["v"] = _xlsx_unescape(raw)
                    else:
                        payload["v"] = int(number) if number.is_integer() and abs(number) <= 2**53 else number
            value = payload.get("v")
            if isinstance(value, str):
                if len(value) > MAX_CELL_TEXT_LEN:
                    raise invalid("Teks sel XLSX terlalu panjang.")
            elif value is not None and type(value) not in (int, float, bool):
                raise invalid("Tipe nilai XLSX tidak didukung.")
            return payload

        order: list[str] = []
        sheets: dict[str, dict[str, Any]] = {}
        seen_names: set[str] = set()
        reserved = {definition["name"].casefold() for definition in LINKED_SHEET_DEFS}
        limitations = [
            "Gaya sel, gambar, grafik, dan sel gabungan tidak diimpor.",
            "Format tanggal tidak diinterpretasi; nilai numerik dipertahankan.",
        ]
        for sheet_el in workbook_root.iter(f"{main_ns}sheet"):
            name = sheet_el.get("name") or ""
            if sheet_el.get("state") in ("hidden", "veryHidden"):
                limitations.append(f"Lembar tersembunyi '{name}' tidak diimpor.")
                continue
            if not valid_xlsx_sheet_name(name) or name.casefold() in reserved or name.casefold() in seen_names:
                limitations.append(f"Lembar '{name}' dilewati (nama tidak valid, dicadangkan, atau duplikat).")
                continue
            target = targets.get(sheet_el.get(f"{rel_ns}id") or "")
            sheet_root = xml(target) if target else None
            if sheet_root is None:
                limitations.append(f"Lembar '{name}' tidak ditemukan di dalam file.")
                continue
            if len(order) >= MAX_CUSTOM_SHEETS:
                raise invalid("Jumlah lembar melebihi batas.")
            cell_data: dict[str, dict[str, dict[str, Any]]] = {}
            total_cells = 0
            max_row = max_column = -1
            for row_el in sheet_root.iter(f"{main_ns}row"):
                fallback_row = int(row_el.get("r") or 0) - 1
                if fallback_row < 0:
                    fallback_row = len(cell_data)
                column_cursor = 0
                for cell_el in row_el.findall(f"{main_ns}c"):
                    row_idx, column_idx = cell_position(cell_el.get("r"), fallback_row, column_cursor)
                    column_cursor = column_idx + 1
                    if row_idx < 0 or column_idx < 0 or row_idx >= MAX_ROWS or column_idx >= MAX_COLUMNS:
                        raise invalid("Baris atau kolom sheet XLSX di luar batas.")
                    payload = cell_payload(cell_el)
                    if not payload:
                        continue
                    total_cells += 1
                    if total_cells > MAX_TOTAL_CELLS:
                        raise invalid("Jumlah sel XLSX melebihi batas.")
                    cell_data.setdefault(str(row_idx), {})[str(column_idx)] = payload
                    max_row = max(max_row, row_idx)
                    max_column = max(max_column, column_idx)
            base = re.sub(r"[^a-z0-9_-]+", "-", name.casefold()).strip("-")[:64] or f"lembar-{len(order) + 1}"
            sheet_id = base
            suffix = 2
            while sheet_id in sheets:
                sheet_id = f"{base[:60]}-{suffix}"
                suffix += 1
            seen_names.add(name.casefold())
            order.append(sheet_id)
            sheets[sheet_id] = {
                "id": sheet_id,
                "name": name,
                "rowCount": min(MAX_ROWS, max(100, max_row + 1)),
                "columnCount": min(MAX_COLUMNS, max(26, max_column + 1)),
                "cellData": cell_data,
            }
        if not order:
            raise invalid("Workbook tidak berisi lembar yang dapat diimpor.")
        return {"snapshot": {"sheetOrder": order, "sheets": sheets}, "limitations": limitations}
