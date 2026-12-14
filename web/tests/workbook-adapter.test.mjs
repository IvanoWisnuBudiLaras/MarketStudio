import test from "node:test";
import assert from "node:assert/strict";
import {
  buildUniverLegacyWorksheet,
  buildUniverWorkbookFromResponse,
  collectLinkedSheetIds,
  describeOfficialCell,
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

test("drawing resources round-trip for custom sheets only and enforce the size cap", () => {
  const image = "data:image/png;base64," + "A".repeat(40);
  const resource = {
    name: "SHEET_DRAWING_PLUGIN",
    data: JSON.stringify({
      "lembar-kustom": { data: { d1: { imageSource: image } }, order: ["d1"] },
      ringkasan: { data: { d2: { imageSource: image } } },
    }),
  };
  const snapshot = {
    id: "marketstudio-spreadsheet",
    name: "Data Usaha",
    sheetOrder: ["ringkasan", "lembar-kustom"],
    sheets: {
      ringkasan: { id: "ringkasan", name: "Ringkasan", cellData: {} },
      "lembar-kustom": { id: "lembar-kustom", name: "Lembar Kustom", cellData: {} },
    },
    resources: [resource, { name: "SHEET_DRAWING_PLUGIN", data: "" }],
  };
  const payload = extractCustomWorkbookForSave(snapshot, 1);
  assert.equal(payload.workbook.resources.length, 1);
  const parsed = JSON.parse(payload.workbook.resources[0].data);
  assert.deepEqual(Object.keys(parsed), ["lembar-kustom"]);

  // Server data loads back into the Univer snapshot unchanged.
  const built = buildUniverWorkbookFromResponse({
    workbook: {
      id: "marketstudio-spreadsheet",
      name: "Data Usaha",
      sheetOrder: ["lembar-kustom"],
      sheets: { "lembar-kustom": { id: "lembar-kustom", name: "Lembar Kustom", cellData: {} } },
      resources: [resource],
    },
    linked_sheets: [],
    linked_projections_status: "ok",
    revision: 1,
    can_edit: true,
  });
  assert.deepEqual(built.resources, [resource]);

  const huge = {
    ...snapshot,
    resources: [{ name: "SHEET_DRAWING_PLUGIN", data: JSON.stringify({
      "lembar-kustom": { data: { d1: { imageSource: "data:image/png;base64," + "A".repeat(400_000) } } },
    }) }],
  };
  assert.throws(() => extractCustomWorkbookForSave(huge, 0), /melebihi batas/);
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

test("extractCustomWorkbookForSave forces text type for auto-cast-sensitive values", () => {
  const snapshot = {
    id: "marketstudio-spreadsheet",
    name: "Data Usaha",
    sheetOrder: ["lembar-a"],
    sheets: {
      "lembar-a": {
        id: "lembar-a",
        name: "Lembar A",
        rowCount: 100,
        columnCount: 26,
        cellData: {
          0: {
            0: { v: "0012345" },
            1: { v: "+628123456789" },
            2: { v: "3201010101900001" },
            3: { v: "SKU-01" },
            4: { v: "12345" },
            5: { v: "3", t: 2 },
          },
        },
      },
    },
  };
  const payload = extractCustomWorkbookForSave(snapshot, 0);
  const row = payload.workbook.sheets["lembar-a"].cellData["0"];
  assert.equal(row["0"].t, 1);
  assert.equal(row["1"].t, 1);
  assert.equal(row["2"].t, 1);
  assert.equal(row["3"].t, undefined);
  assert.equal(row["4"].t, undefined);
  assert.equal(row["5"].t, 2);
});

test("describeOfficialCell reports source, period, value, formula and read-only access", () => {
  const descriptor = {
    id: "sheet-penjualan",
    name: "Penjualan",
    kind: "linked",
    read_only: true,
    server_owned: true,
    materialized: true,
    columns: ["Tanggal", "Omzet"],
    period: { date: "2026-12-10", timezone: "Asia/Jakarta" },
    cellData: { 1: { 1: { v: 150000, f: "=SUM(B2:B9)" } } },
  };
  assert.deepEqual(describeOfficialCell(descriptor, 1, 1, 150000, ""), {
    sheetName: "Penjualan",
    column: "Omzet",
    row: 2,
    period: "2026-12-10",
    timezone: "Asia/Jakarta",
    value: "150000",
    formula: "=SUM(B2:B9)",
    readOnly: true,
  });
  assert.equal(describeOfficialCell(descriptor, 0, 0, null, "=MS_OMZET()").column, "Tanggal");
  assert.equal(describeOfficialCell(descriptor, 0, 0, null, "=MS_OMZET()").value, "");
  assert.equal(describeOfficialCell(descriptor, 0, 0, null, "=MS_OMZET()").formula, "=MS_OMZET()");
  const custom = { ...descriptor, read_only: false, server_owned: false, columns: [] };
  assert.equal(describeOfficialCell(custom, 0, 5, { a: 1 }, "").column, "Kolom 6");
  assert.equal(describeOfficialCell(custom, 0, 5, { a: 1 }, "").value, '{"a":1}');
  assert.equal(describeOfficialCell(custom, 0, 5, { a: 1 }, "").readOnly, false);
});

test("custom row heights and column widths survive the workbook round trip", () => {
  const snapshot = {
    id: "data-usaha",
    name: "Data Usaha",
    sheetOrder: ["custom"],
    sheets: {
      custom: {
        id: "custom",
        name: "Lembar Kustom",
        rowCount: 4,
        columnCount: 3,
        rowData: { 1: { h: 70, ia: 0 }, 2: { ah: 32.5, ia: 1 }, 4: { h: 89 } },
        columnData: { 0: { w: 210, s: "ignored" }, 3: { w: 300 } },
      },
    },
  };
  const { workbook } = JSON.parse(JSON.stringify(extractCustomWorkbookForSave(snapshot, 3)));
  const restored = buildUniverWorkbookFromResponse({ workbook, linked_sheets: [] });
  assert.deepEqual(restored.sheets.custom.rowData, { 1: { h: 70, ia: 0 }, 2: { ah: 32.5, ia: 1 } });
  assert.deepEqual(restored.sheets.custom.columnData, { 0: { w: 210 } });
});


test("wrapped rich text retains its visible value through workbook save", () => {
  const { workbook } = extractCustomWorkbookForSave({
    sheetOrder: ["custom"],
    sheets: { custom: { name: "Kustom", cellData: {
      0: { 0: { p: { body: { dataStream: "Deskripsi panjang\r\n" } }, s: { tb: 2 } } },
    } } },
  }, 0);
  assert.deepEqual(workbook.sheets.custom.cellData["0"]["0"], { v: "Deskripsi panjang", s: { tb: 2 } });
});

test("official inspection uses server value, method and formula even if the grid displays stale data", () => {
  const info = describeOfficialCell({
    id: "ringkasan", name: "Ringkasan", kind: "linked",
    read_only: true, server_owned: true, materialized: true, columns: ["Metrik", "Periode", "Nilai"],
    period: { date: "2026-12-10", timezone: "Asia/Jakarta" }, source_label: "Laporan harian",
    column_methods: ["Nama metrik", "Tanggal laporan", "Agregat resmi"],
    value_methods: ["Jumlah penjualan dikurangi pembalikan"],
    cellData: { "1": { "2": { v: 0 } } },
  }, 1, 2, 125000, "=SUM(A1:A9)");
  assert.equal(info.value, "0");
  assert.equal(info.formula, "");
  assert.equal(info.method, "Jumlah penjualan dikurangi pembalikan");
  assert.equal(info.source, "Laporan harian");
  assert.equal(info.period, "2026-12-10");
  assert.equal(info.readOnly, true);
});
