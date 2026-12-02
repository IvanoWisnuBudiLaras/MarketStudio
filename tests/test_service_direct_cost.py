import json
import pytest

from app.domain import DomainError
from app.service import (
    create_offering,
    create_workspace,
    get_daily_report,
    record_purchase,
    record_sale,
)


def _setup_ws(conn, name="Studio Jasa Uji"):
    ws = create_workspace(conn, {"name": name, "business_type": "service", "timezone": "Asia/Jakarta"})
    return ws["workspace_id"]


def test_service_sale_with_actual_direct_cost_and_zero_vs_empty(conn):
    ws_id = _setup_ws(conn)
    svc = create_offering(
        conn,
        ws_id,
        {
            "name": "Konsultasi Brand",
            "offering_type": "service",
            "unit": "sesi",
            "unit_price_idr": 500000,
            "service_cost_idr": 200000,  # catalog estimate must NOT be auto-used
        },
    )

    # 1. Actual direct cost Rp150.000
    sale1 = record_sale(
        conn,
        ws_id,
        {
            "lines": [{"offering_id": svc["offering_id"], "qty": "1", "total_price_idr": 500000, "direct_cost_idr": 150000}],
            "payment_method": "cash",
        },
        idempotency_key="svc-actual-1",
    )
    assert sale1["total_revenue_idr"] == 500000
    assert sale1["total_cogs_idr"] == 150000
    assert sale1["gross_profit_idr"] == 350000
    assert sale1["cogs_status"] == "assessed"

    # Replay idempotency must not duplicate
    sale1_replay = record_sale(
        conn,
        ws_id,
        {
            "lines": [{"offering_id": svc["offering_id"], "qty": "1", "total_price_idr": 500000, "direct_cost_idr": 150000}],
            "payment_method": "cash",
        },
        idempotency_key="svc-actual-1",
    )
    assert sale1_replay["sale_id"] == sale1["sale_id"]

    # Verify 1 cash-in, 0 cash-out, 0 stock movements
    cash_rows = conn.execute("SELECT direction, amount_idr FROM cash_movements WHERE workspace_id = ?", (ws_id,)).fetchall()
    assert len(cash_rows) == 1
    assert cash_rows[0]["direction"] == "in"
    assert cash_rows[0]["amount_idr"] == 500000

    mov_rows = conn.execute("SELECT * FROM stock_movements WHERE workspace_id = ?", (ws_id,)).fetchall()
    assert len(mov_rows) == 0

    # 2. Zero direct cost (0) is assessed, distinct from empty
    sale_zero = record_sale(
        conn,
        ws_id,
        {
            "lines": [{"offering_id": svc["offering_id"], "qty": "1", "total_price_idr": 500000, "direct_cost_idr": 0}],
            "payment_method": "cash",
        },
    )
    assert sale_zero["cogs_status"] == "assessed"
    assert sale_zero["total_cogs_idr"] == 0
    assert sale_zero["gross_profit_idr"] == 500000

    # 3. Empty direct cost -> remains open, does NOT use catalog estimate 200000
    sale_open = record_sale(
        conn,
        ws_id,
        {
            "lines": [{"offering_id": svc["offering_id"], "qty": "1", "total_price_idr": 500000}],
            "payment_method": "cash",
        },
    )
    assert sale_open["cogs_status"] == "open"
    assert sale_open["total_cogs_idr"] is None
    assert sale_open["gross_profit_idr"] is None


def test_service_sale_invalid_direct_cost_and_goods_rejection(conn):
    ws_id = _setup_ws(conn, "Toko Hybrid")
    goods = create_offering(
        conn,
        ws_id,
        {"name": "Kertas A4", "offering_type": "goods", "unit": "rim", "unit_price_idr": 60000},
    )
    record_purchase(conn, ws_id, {"offering_id": goods["offering_id"], "qty": "5", "total_cost_idr": 200000, "payment_method": "cash"})

    with pytest.raises(DomainError) as exc_neg:
        record_sale(
            conn,
            ws_id,
            {"lines": [{"offering_id": goods["offering_id"], "qty": "1", "direct_cost_idr": -10}], "payment_method": "cash"},
        )
    assert exc_neg.value.status == 422

    with pytest.raises(DomainError) as exc_goods:
        record_sale(
            conn,
            ws_id,
            {"lines": [{"offering_id": goods["offering_id"], "qty": "1", "direct_cost_idr": 10000}], "payment_method": "cash"},
        )
    assert exc_goods.value.status == 422


def test_mixed_sale_does_not_report_partial_profit_when_service_open(conn):
    ws_id = _setup_ws(conn, "Hybrid Mixed")
    goods = create_offering(
        conn,
        ws_id,
        {"name": "Kabel LAN", "offering_type": "goods", "unit": "pcs", "unit_price_idr": 50000},
    )
    svc = create_offering(
        conn,
        ws_id,
        {"name": "Instalasi", "offering_type": "service", "unit": "sesi", "unit_price_idr": 200000},
    )
    record_purchase(conn, ws_id, {"offering_id": goods["offering_id"], "qty": "2", "total_cost_idr": 60000, "payment_method": "cash"})

    mixed_open = record_sale(
        conn,
        ws_id,
        {
            "lines": [
                {"offering_id": goods["offering_id"], "qty": "1", "total_price_idr": 50000},
                {"offering_id": svc["offering_id"], "qty": "1", "total_price_idr": 200000},
            ],
            "payment_method": "cash",
        },
    )
    assert mixed_open["cogs_status"] == "open"
    assert mixed_open["total_cogs_idr"] is None
    assert mixed_open["gross_profit_idr"] is None

    rep = get_daily_report(conn, ws_id)
    assert rep["cogs_idr"] is None
    assert rep["gross_profit_idr"] is None
