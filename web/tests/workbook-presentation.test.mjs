import test from "node:test";
import assert from "node:assert/strict";
import { buildUniverWorkbookFromResponse } from "../app/worksheet/workbook-adapter.ts";

test("linked header styling and frozen row preserve authoritative coordinates and input", () => {
  const linked = { id: "ringkasan", name: "Ringkasan", kind: "linked", read_only: true, server_owned: true,
    materialized: true, columns: ["Metrik", "Nilai"], rowCount: 20, columnCount: 6,
    cellData: { "0": { "0": { v: "Metrik", t: 1 }, "1": { v: "Nilai", t: 1 } }, "1": { "0": { v: "Omzet", t: 1 }, "1": { v: 29000, t: 2 } } } };
  const before = JSON.stringify(linked);
  const doc = { workbook: { id: "wb", name: "Usaha", sheetOrder: [], sheets: {} }, linked_sheets: [linked], linked_projections_status: "partial", revision: 0, can_edit: true };
  const result = buildUniverWorkbookFromResponse(doc);
  assert.equal(result.sheets.ringkasan.cellData[1][1].v, 29000);
  assert.equal(result.sheets.ringkasan.cellData[0][0].v, "Metrik");
  assert.equal(result.sheets.ringkasan.cellData[0][0].s.bl, 1);
  assert.equal(result.sheets.ringkasan.freeze.ySplit, 1);
  assert.equal(JSON.stringify(linked), before);
});
