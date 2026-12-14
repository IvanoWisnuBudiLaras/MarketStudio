// CSV & Excel (.xlsx) import/export utilities for Produk & Jasa catalog.

import readXlsxFile from "read-excel-file/browser";
import writeXlsxFile from "write-excel-file/browser";
import type { Offering } from "../client";
import { csvField } from "../worksheet/csv";

export interface CatalogImportPayload {
  name: string;
  offering_type: "goods" | "service" | "hybrid";
  unit: string;
  unit_price_idr: number;
  service_cost_idr?: number;
  description: string;
}

export interface CatalogImportRow {
  rowNumber: number;
  valid: boolean;
  errors: string[];
  rawName: string;
  rawType: string;
  rawUnit: string;
  rawPrice: string;
  payload: CatalogImportPayload | null;
}

const HEADERS = ["Nama", "Tipe", "Satuan", "Harga Jual (Rp)", "Biaya Jasa (Rp)", "Deskripsi"] as const;

function mapType(raw: string): "goods" | "service" | "hybrid" | null {
  const v = raw.trim().toLowerCase();
  if (["goods", "barang", "produk", "retail", "ritel"].includes(v)) return "goods";
  if (["service", "jasa", "layanan"].includes(v)) return "service";
  if (["hybrid", "kombinasi", "campuran", "barang & jasa"].includes(v)) return "hybrid";
  return null;
}

function typeLabel(t: "goods" | "service" | "hybrid"): string {
  if (t === "goods") return "Barang";
  if (t === "service") return "Jasa";
  return "Kombinasi";
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function exportCatalogCsv(offerings: Offering[], filename = "katalog-produk-jasa.csv") {
  const lines = [
    HEADERS.map((h) => csvField(h)).join(","),
    ...offerings.map((o) =>
      [
        csvField(o.name),
        csvField(typeLabel(o.offering_type)),
        csvField(o.unit),
        csvField(o.unit_price_idr),
        csvField(o.offering_type !== "goods" && o.unit_cost_idr != null ? o.unit_cost_idr : ""),
        csvField(o.description ?? ""),
      ].join(","),
    ),
  ];
  const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
  triggerBlobDownload(blob, filename);
}

export async function exportCatalogXlsx(offerings: Offering[], filename = "katalog-produk-jasa.xlsx") {
  const headerRow = HEADERS.map((h) => ({ value: h, fontWeight: "bold" as const }));
  const dataRows = offerings.map((o) => [
    { type: String, value: o.name },
    { type: String, value: typeLabel(o.offering_type) },
    { type: String, value: o.unit },
    { type: Number, value: o.unit_price_idr },
    { type: Number, value: o.offering_type !== "goods" && o.unit_cost_idr != null ? o.unit_cost_idr : 0 },
    { type: String, value: o.description ?? "" },
  ]);
  await writeXlsxFile([headerRow, ...dataRows]).toFile(filename);
}

export function downloadImportTemplateCsv() {
  const sampleRows = [
    ["Kopi Susu Gula Aren", "Barang", "cup", "18000", "0", "Kopi arabika dengan gula aren asli"],
    ["Jasa Desain Kemasan", "Jasa", "paket", "250000", "50000", "Desain label kemasan produk UMKM"],
  ];
  const lines = [
    HEADERS.map((h) => csvField(h)).join(","),
    ...sampleRows.map((row) => row.map((c) => csvField(c)).join(",")),
  ];
  const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
  triggerBlobDownload(blob, "template-impor-produk-jasa.csv");
}

export async function downloadImportTemplateXlsx() {
  const headerRow = HEADERS.map((h) => ({ value: h, fontWeight: "bold" as const }));
  const sampleRows = [
    [
      { type: String, value: "Kopi Susu Gula Aren" },
      { type: String, value: "Barang" },
      { type: String, value: "cup" },
      { type: Number, value: 18000 },
      { type: Number, value: 0 },
      { type: String, value: "Kopi arabika dengan gula aren asli" },
    ],
    [
      { type: String, value: "Jasa Desain Kemasan" },
      { type: String, value: "Jasa" },
      { type: String, value: "paket" },
      { type: Number, value: 250000 },
      { type: Number, value: 50000 },
      { type: String, value: "Desain label kemasan produk UMKM" },
    ],
  ];
  await writeXlsxFile([headerRow, ...sampleRows]).toFile("template-impor-produk-jasa.xlsx");
}

function parseCsvText(text: string): string[][] {
  const clean = text.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\r") {
      if (clean[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += ch;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

function validateRow(cells: unknown[], rowNumber: number): CatalogImportRow {
  const rawName = String(cells[0] ?? "").trim();
  const rawType = String(cells[1] ?? "").trim();
  const rawUnit = String(cells[2] ?? "").trim();
  const rawPrice = String(cells[3] ?? "").trim();
  const rawServiceCost = String(cells[4] ?? "").trim();
  const rawDesc = String(cells[5] ?? "").trim();

  const errors: string[] = [];
  if (rawName.length < 2 || rawName.length > 100) {
    errors.push("Nama harus 2–100 karakter.");
  }
  const offeringType = mapType(rawType);
  if (!offeringType) {
    errors.push("Tipe harus Barang, Jasa, atau Kombinasi.");
  }
  if (!rawUnit || rawUnit.length > 30) {
    errors.push("Satuan wajib diisi (maks 30 karakter).");
  }
  const priceNum = Number(rawPrice.replace(/[^0-9.-]/g, ""));
  if (!Number.isFinite(priceNum) || priceNum < 0) {
    errors.push("Harga Jual harus angka >= 0.");
  }
  let serviceCostNum: number | undefined;
  if (rawServiceCost && offeringType !== "goods") {
    const parsedCost = Number(rawServiceCost.replace(/[^0-9.-]/g, ""));
    if (!Number.isFinite(parsedCost) || parsedCost < 0) {
      errors.push("Biaya Jasa harus angka >= 0.");
    } else {
      serviceCostNum = Math.round(parsedCost);
    }
  }

  const valid = errors.length === 0 && offeringType !== null;
  return {
    rowNumber,
    valid,
    errors,
    rawName,
    rawType,
    rawUnit,
    rawPrice,
    payload: valid && offeringType
      ? {
          name: rawName,
          offering_type: offeringType,
          unit: rawUnit,
          unit_price_idr: Math.round(priceNum),
          ...(serviceCostNum !== undefined ? { service_cost_idr: serviceCostNum } : {}),
          description: rawDesc,
        }
      : null,
  };
}

export async function parseCatalogFile(file: File): Promise<CatalogImportRow[]> {
  const name = file.name.toLowerCase();
  let rawRows: unknown[][] = [];

  if (name.endsWith(".xlsx")) {
    const sheets = await readXlsxFile(file);
    rawRows = (sheets[0]?.data ?? []) as unknown[][];
  } else if (name.endsWith(".csv")) {
    const text = await file.text();
    rawRows = parseCsvText(text);
  } else {
    throw new Error("Format file tidak didukung. Gunakan file .xlsx atau .csv.");
  }

  if (rawRows.length < 2) {
    throw new Error("File kosong atau hanya berisi header.");
  }

  // Skip header row (index 0)
  return rawRows
    .slice(1)
    .filter((r) => r.some((c) => String(c ?? "").trim() !== ""))
    .map((cells, idx) => validateRow(cells, idx + 2));
}
