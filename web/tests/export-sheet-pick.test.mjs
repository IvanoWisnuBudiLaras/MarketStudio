
import test from "node:test";
import assert from "node:assert/strict";
import { pickExportSheets } from "../app/worksheet/workbook-adapter.ts";

const snapshot = {
  sheetOrder: ["a", "b", "c"],
  sheets: { a: { name: "Ringkasan" }, b: { name: "Produk & Jasa" }, c: { name: "Lembar Kustom" } },
};

test("pickExportSheets keeps only the selected sheets in order", () => {
  assert.deepEqual(pickExportSheets(snapshot, ["Lembar Kustom", "Ringkasan"]), {
    sheetOrder: ["a", "c"],
    sheets: { a: { name: "Ringkasan" }, c: { name: "Lembar Kustom" } },
  });
});

test("pickExportSheets rejects empty selection, unknown names and missing snapshot", () => {
  assert.equal(pickExportSheets(snapshot, []), null);
  assert.equal(pickExportSheets(snapshot, ["Tidak Ada"]), null);
  assert.equal(pickExportSheets(undefined, ["Ringkasan"]), null);
});

test("pickExportSheets trims names and ignores duplicates", () => {
  const picked = pickExportSheets(snapshot, [" Ringkasan ", "Ringkasan"]);
  assert.deepEqual(picked?.sheetOrder, ["a"]);
});
