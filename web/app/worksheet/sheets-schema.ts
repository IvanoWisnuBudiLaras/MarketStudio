import type { ICellData, IWorkbookData, IWorksheetData } from "@univerjs/presets";
import type { ThemePreset } from "../theme";
import { UNIVER_PRESET_PALETTES } from "./univer-theme";
import type { WorksheetTabDef } from "./types";

export const WORKSHEET_TABS: WorksheetTabDef[] = [
  {
    id: "ringkasan",
    name: "Ringkasan",
    kind: "linked",
    columns: ["Metrik", "Periode", "Nilai", "Satuan", "Catatan"],
    description: "Ringkasan metrik utama Business Studio (linked, baca-saja).",
  },
  {
    id: "produk-jasa",
    name: "Produk & Jasa",
    kind: "linked",
    columns: ["Kode", "Nama", "Jenis", "Satuan", "HPP", "Harga Jual", "Status"],
    description: "Katalog produk dan jasa Business Studio (linked, baca-saja).",
  },
  {
    id: "pembelian",
    name: "Pembelian",
    kind: "linked",
    columns: ["Tanggal", "Kode", "Produk / Bahan", "Jumlah", "Satuan", "Total Biaya", "Status"],
    description: "Riwayat pembelian stok dan bahan baku (linked, baca-saja).",
  },
  {
    id: "penjualan",
    name: "Penjualan",
    kind: "linked",
    columns: ["Tanggal", "Kode", "Produk / Jasa", "Jenis", "Jumlah", "Satuan", "Omzet", "HPP", "Status HPP", "Pajak"],
    description: "Riwayat penjualan dan omzet (linked, baca-saja).",
  },
  {
    id: "persediaan",
    name: "Persediaan",
    kind: "linked",
    columns: ["Kode", "Produk", "Batch", "Kedaluwarsa", "Sisa", "Satuan", "Nilai Stok"],
    description: "Status batch dan nilai persediaan (linked, baca-saja).",
  },
  {
    id: "keuangan",
    name: "Keuangan",
    kind: "linked",
    columns: ["Tanggal", "Arah", "Kategori", "Referensi", "Nominal", "Saldo"],
    description: "Buku kas dan arus kas operasional (linked, baca-saja).",
  },
  {
    id: "lembar-kustom",
    name: "Lembar Kustom",
    kind: "custom",
    columns: [],
    description: "Lembar kerja bebas untuk olah data dan formula kustom pengguna.",
  },
];

function buildHeaderCells(columns: string[]): Record<number, Record<number, ICellData>> {
  if (!columns.length) return {};
  const row0: Record<number, ICellData> = {};
  columns.forEach((col, idx) => {
    row0[idx] = {
      v: col,
      s: {
        bl: 1,
      },
    };
  });
  return { 0: row0 };
}

export function createInitialWorkbookData(preset: ThemePreset = "ocean-blue"): Partial<IWorkbookData> {
  const sheets: Record<string, Partial<IWorksheetData>> = {};
  const sheetOrder: string[] = [];
  const pal = UNIVER_PRESET_PALETTES[preset];

  for (const tab of WORKSHEET_TABS) {
    sheetOrder.push(tab.id);
    sheets[tab.id] = {
      id: tab.id,
      name: tab.name,
      rowCount: 100,
      columnCount: 26,
      tabColor: tab.kind === "linked" ? pal.linkedTab : pal.customTab,
      cellData: buildHeaderCells(tab.columns),
    };
  }

  return {
    id: "marketstudio-spreadsheet",
    name: "Data Usaha",
    sheetOrder,
    sheets,
  };
}
