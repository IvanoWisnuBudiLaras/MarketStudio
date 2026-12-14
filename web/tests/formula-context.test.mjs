import assert from "node:assert/strict";
import test from "node:test";
import {
  EMPTY_FORMULA_CONTEXT,
  MARKETSTUDIO_FORMULAS,
  buildFormulaContext,
  evaluateMarketStudioFunction,
} from "../app/worksheet/formula-context.ts";

const offerings = {
  items: [
    { name: "Kopi Arabika", unit: "kg", qty_on_hand: "12.5", unit_cost_idr: 40000, unit_price_idr: 65000 },
    { name: "Jasa Seduh", unit: "porsi", qty_on_hand: null, unit_cost_idr: null, unit_price_idr: 15000 },
  ],
};
const report = {
  report: {
    period: { date: "2026-12-10", timezone: "Asia/Jakarta" },
    revenue_idr: 500000,
    cogs_idr: 320000,
    gross_profit_idr: 180000,
    net_cash_flow_idr: 120000,
  },
};

test("buildFormulaContext maps offerings and report without internal ids", () => {
  const context = buildFormulaContext(offerings, report);
  assert.equal(context.products.length, 2);
  assert.deepEqual(context.products[0], { name: "Kopi Arabika", unit: "kg", stock: 12.5, hpp: 40000, price: 65000 });
  assert.equal(context.summary.period, "2026-12-10 (Asia/Jakarta)");
  assert.equal(context.summary.revenue, 500000);
  assert.equal(context.summary.grossProfit, 180000);
  assert.equal(context.summary.netCash, 120000);
});

test("MS_ functions resolve from the cached context, case-insensitively", () => {
  const context = buildFormulaContext(offerings, report);
  assert.equal(evaluateMarketStudioFunction("MS_STOK", ["kopi arabika"], context), 12.5);
  assert.equal(evaluateMarketStudioFunction("MS_HPP", ["Kopi Arabika"], context), 40000);
  assert.equal(evaluateMarketStudioFunction("MS_HARGA", ["Kopi Arabika"], context), 65000);
  assert.equal(evaluateMarketStudioFunction("MS_OMZET", [], context), 500000);
  assert.equal(evaluateMarketStudioFunction("MS_LABA", [], context), 180000);
  assert.equal(evaluateMarketStudioFunction("MS_ARUSKAS", [], context), 120000);
  assert.equal(evaluateMarketStudioFunction("MS_PERIODE", [], context), "2026-12-10 (Asia/Jakarta)");
});

test("formula-engine value objects are unwrapped before lookup", () => {
  const context = buildFormulaContext(offerings, report);
  const wrapped = { getValue: () => "Kopi Arabika" };
  assert.equal(evaluateMarketStudioFunction("MS_STOK", [wrapped], context), 12.5);
});

test("missing products and unassessed values return Indonesian explanations", () => {
  const context = buildFormulaContext(offerings, report);
  assert.equal(evaluateMarketStudioFunction("MS_STOK", ["Tidak Ada"], context), "Produk tidak ditemukan: Tidak Ada");
  assert.equal(evaluateMarketStudioFunction("MS_STOK", [""], context), "Nama produk wajib diisi.");
  assert.equal(evaluateMarketStudioFunction("MS_HPP", ["Jasa Seduh"], context), "HPP belum tersedia: Jasa Seduh");
  const pending = buildFormulaContext(offerings, { report: { ...report.report, gross_profit_idr: null } });
  assert.equal(evaluateMarketStudioFunction("MS_LABA", [], pending), "Laba kotor belum tersedia.");
});

test("empty context stays safe and every documented function is registered", () => {
  assert.equal(evaluateMarketStudioFunction("MS_OMZET", [], EMPTY_FORMULA_CONTEXT), 0);
  assert.equal(evaluateMarketStudioFunction("MS_TIDAK_ADA", [], EMPTY_FORMULA_CONTEXT), "Fungsi MarketStudio tidak dikenal: MS_TIDAK_ADA");
  const names = MARKETSTUDIO_FORMULAS.map((item) => item.name);
  assert.deepEqual(names, ["MS_STOK", "MS_HPP", "MS_HARGA", "MS_OMZET", "MS_LABA", "MS_ARUSKAS", "MS_PERIODE"]);
  for (const doc of MARKETSTUDIO_FORMULAS) {
    assert.ok(doc.description.length > 10);
    assert.ok(doc.example.startsWith("=MS_"));
  }
});
