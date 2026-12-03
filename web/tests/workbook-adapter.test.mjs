import test from "node:test";
import assert from "node:assert/strict";
import {
  buildUniverLegacyWorksheet,
  buildUniverWorkbookFromResponse,
  collectLinkedSheetIds,
  extractCustomWorkbookForSave,
  extractLegacyWorksheetCells,
  getFirstCustomSheetId,
  hasLegacyWorksheetCells,
  isProtectedLinkedCommand,
  toLegacyWorksheetApiPath,
  toWorkbookApiPath,
} from "../app/worksheet/workbook-adapter.ts";

test("toWorkbookApiPath maps legacy /worksheet path to /workbook without mutating /workbook", () => {
  assert.equal(toWorkbookApiPath("workspaces/ws_1234567890ab/worksheet"), "workspaces/ws_1234567890ab/workbook");
  assert.equal(toWorkbookApiPath("workspaces/ws_1234567890ab/workbook"), "workspaces/ws_1234567890ab/workbook");
  assert.equal(
    toWorkbookApiPath("workspaces/ws_1234567890ab/worksheet?date=2026-12-03"),
    "workspaces/ws_1234567890ab/workbook?date=2026-12-03",
  );
});

test("buildUniverWorkbookFromResponse merges materialized Ringkasan & Produk & Jasa with custom sheets", () => {
  const response = {
    workbook: {
      id: "marketstudio-spreadsheet",
      name: "Data Usaha",
      sheetOrder: ["lembar-kustom"],
      sheets: {
        "lembar-kustom": {
          id: "lembar-kustom",
          name: "Lembar Kustom",
          rowCount: 100,
          columnCount: 26,
          cellData: { "0": { "0": { f: "=Ringkasan!C2+'Produk & Jasa'!F2" } } },
        },
      },
      styles: { hdr: { bl: 1 } },
    },
    linked_sheets: [
      {
        id: "ringkasan",
        name: "Ringkasan",
        kind: "linked",
        read_only: true,
        server_owned: true,
        materialized: true,
        columns: ["Metrik", "Periode", "Nilai", "Satuan", "Catatan"],
        rowCount: 20,
        columnCount: 5,
        cellData: {
          "0": { "0": { v: "Metrik", t: 1 } },
          "1": { "0": { v: "Omzet", t: 1 }, "2": { v: 29000, t: 2 } },
        },
      },
      {
        id: "produk-jasa",
        name: "Produk & Jasa",
        kind: "linked",
        read_only: true,
        server_owned: true,
        materialized: true,
        columns: ["Kode", "Nama", "Jenis", "Satuan", "HPP", "Harga Jual", "Status"],
        rowCount: 20,
        columnCount: 7,
        cellData: {
          "0": { "1": { v: "Nama", t: 1 }, "5": { v: "Harga Jual", t: 1 } },
          "1": { "1": { v: "Beras medium", t: 1 }, "5": { v: 14500, t: 2 } },
        },
      },
      {
        id: "pembelian",
        name: "Pembelian",
        kind: "linked",
        read_only: true,
        server_owned: true,
        materialized: true,
        columns: ["Tanggal", "Kode", "Produk / Bahan", "Jumlah", "Satuan", "Total Biaya", "Status"],
        rowCount: 20,
        columnCount: 7,
        cellData: {
          "0": { "0": { v: "Tanggal", t: 1 }, "5": { v: "Total Biaya", t: 1 } },
          "1": { "2": { v: "Beras medium", t: 1 }, "5": { v: 120000, t: 2 } },
        },
      },
      {
        id: "penjualan",
        name: "Penjualan",
        kind: "linked",
        read_only: true,
        server_owned: true,
        materialized: true,
        columns: ["Tanggal", "Kode", "Produk / Jasa", "Jenis", "Jumlah", "Satuan", "Omzet", "HPP", "Status HPP", "Pajak"],
        rowCount: 20,
        columnCount: 10,
        cellData: {
          "0": { "2": { v: "Produk / Jasa", t: 1 }, "6": { v: "Omzet", t: 1 } },
          "1": { "2": { v: "Beras medium", t: 1 }, "6": { v: 29000, t: 2 } },
        },
      },
    ],
    linked_projections_status: "partial",
    revision: 2,
    can_edit: true,
  };

  const univerData = buildUniverWorkbookFromResponse(response, {
    tabColors: { linkedTab: "#64748B", customTab: "#2563EB" },
  });

  assert.deepEqual(univerData.sheetOrder, ["ringkasan", "produk-jasa", "pembelian", "penjualan", "lembar-kustom"]);
  assert.equal(getFirstCustomSheetId(response), "lembar-kustom");
  assert.equal(univerData.sheets?.ringkasan?.tabColor, "#64748B");
  assert.equal(univerData.sheets?.["lembar-kustom"]?.tabColor, "#2563EB");
  assert.equal(univerData.sheets?.["produk-jasa"]?.cellData?.[1]?.[5]?.v, 14500);
  assert.equal(univerData.sheets?.pembelian?.cellData?.[1]?.[5]?.v, 120000);
  assert.equal(univerData.sheets?.penjualan?.cellData?.[1]?.[6]?.v, 29000);
  assert.equal(univerData.sheets?.penjualan?.columnCount, 10);
  assert.deepEqual(univerData.styles, { hdr: { bl: 1 } });
});

test("extractCustomWorkbookForSave excludes linked sheets, strips cached formula values, and rejects reserved names", () => {
  const snapshot = {
    id: "marketstudio-spreadsheet",
    name: "Data Usaha",
    sheetOrder: ["ringkasan", "produk-jasa", "lembar-kustom", "skenario-2"],
    styles: { bold: { bl: 1 } },
    sheets: {
      ringkasan: {
        id: "ringkasan",
        name: "Ringkasan",
        rowCount: 20,
        columnCount: 5,
        cellData: { 1: { 2: { v: 999999, t: 2 } } },
      },
      "produk-jasa": {
        id: "produk-jasa",
        name: "Produk & Jasa",
        rowCount: 20,
        columnCount: 7,
        cellData: { 1: { 5: { v: 14500, t: 2 } } },
      },
      "lembar-kustom": {
        id: "lembar-kustom",
        name: "Lembar Kustom",
        rowCount: 100,
        columnCount: 26,
        tabColor: "#0F766E",
        cellData: {
          0: {
            0: { v: "Target", t: 1, s: "bold" },
            1: { f: "=Ringkasan!C2+'Produk & Jasa'!F2", v: 43500, t: 2 },
          },
        },
      },
      "skenario-2": {
        id: "skenario-2",
        name: "Skenario Harga",
        rowCount: 80,
        columnCount: 20,
        cellData: {
          0: { 0: { f: "='Lembar Kustom'!B1*1.1", v: 47850, t: 2 } },
        },
      },
    },
  };

  const payload = extractCustomWorkbookForSave(snapshot, 4);
  assert.equal(payload.revision, 4);
  assert.deepEqual(payload.workbook.sheetOrder, ["lembar-kustom", "skenario-2"]);
  assert.equal(payload.workbook.sheets.ringkasan, undefined);
  assert.equal(payload.workbook.sheets["produk-jasa"], undefined);
  assert.deepEqual(payload.workbook.sheets["lembar-kustom"].cellData["0"]["0"], { v: "Target", t: 1, s: "bold" });
  assert.deepEqual(payload.workbook.sheets["lembar-kustom"].cellData["0"]["1"], {
    f: "=Ringkasan!C2+'Produk & Jasa'!F2",
  });
  assert.deepEqual(payload.workbook.sheets["skenario-2"].cellData["0"]["0"], {
    f: "='Lembar Kustom'!B1*1.1",
  });

  // Reject custom sheet renamed to reserved linked name
  assert.throws(
    () =>
      extractCustomWorkbookForSave(
        {
          ...snapshot,
          sheetOrder: ["custom-1"],
          sheets: { "custom-1": { id: "custom-1", name: "Produk & Jasa", cellData: {} } },
        },
        0,
      ),
    /dicadangkan/,
  );
});

test("isProtectedLinkedCommand blocks mutations on linked sheets and all writes for viewer", () => {
  const linkedIds = collectLinkedSheetIds({ linked_sheets: [] });

  assert.equal(isProtectedLinkedCommand("sheet.command.set-range-values", "ringkasan", linkedIds, true), true);
  assert.equal(isProtectedLinkedCommand("sheet.command.set-range-values", "pembelian", linkedIds, true), true);
  assert.equal(isProtectedLinkedCommand("sheet.command.set-range-values", "penjualan", linkedIds, true), true);
  assert.equal(isProtectedLinkedCommand("sheet.command.remove-sheet", "produk-jasa", linkedIds, true), true);
  assert.equal(isProtectedLinkedCommand("sheet.command.set-worksheet-name", "ringkasan", linkedIds, true), true);
  assert.equal(isProtectedLinkedCommand("sheet.command.set-worksheet-activate", "ringkasan", linkedIds, true), false);
  assert.equal(isProtectedLinkedCommand("sheet.command.set-range-values", "lembar-kustom", linkedIds, true), false);

  // Viewer cannot mutate custom sheet or insert new sheet
  assert.equal(isProtectedLinkedCommand("sheet.command.set-range-values", "lembar-kustom", linkedIds, false), true);
  assert.equal(isProtectedLinkedCommand("sheet.command.insert-sheet", "lembar-kustom", linkedIds, false), true);
  assert.equal(isProtectedLinkedCommand("sheet.command.set-worksheet-activate", "lembar-kustom", linkedIds, false), false);
});

test("legacy worksheet helpers detect non-empty cells and preserve formulas/values", () => {
  assert.equal(toLegacyWorksheetApiPath("workspaces/ws_1234567890ab/workbook"), "workspaces/ws_1234567890ab/worksheet");
  assert.equal(hasLegacyWorksheetCells({}), false);
  assert.equal(hasLegacyWorksheetCells({ "0": {} }), false);
  assert.equal(hasLegacyWorksheetCells({ "0": { "0": { v: "Lama", t: 1 } } }), true);
  assert.equal(hasLegacyWorksheetCells({ "0": { "1": { f: "=1+2" } } }), true);

  const wb = buildUniverLegacyWorksheet({
    cells: { "0": { "0": { v: "Lama", t: 1 }, "1": { f: "=10+5" } } },
    revision: 3,
    can_edit: true,
  });
  assert.deepEqual(wb.sheetOrder, ["planning"]);
  assert.equal(wb.sheets?.planning?.cellData?.[0]?.[0]?.v, "Lama");

  const extracted = extractLegacyWorksheetCells({
    id: "marketstudio-worksheet",
    name: "Perencanaan",
    sheetOrder: ["planning"],
    styles: {},
    sheets: {
      planning: {
        id: "planning",
        name: "Perencanaan",
        rowCount: 100,
        columnCount: 26,
        cellData: {
          0: {
            0: { v: "Lama", t: 1 },
            1: { f: "=10+5", v: 15, t: 2 },
          },
        },
      },
    },
  });
  assert.deepEqual(extracted, {
    "0": {
      "0": { v: "Lama", t: 1 },
      "1": { f: "=10+5" },
    },
  });
});
