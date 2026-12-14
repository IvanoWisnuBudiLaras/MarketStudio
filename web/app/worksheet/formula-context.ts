// Konteks data usaha untuk fungsi formula MarketStudio.
// Satu kali ambil data, banyak sel formula: tidak ada permintaan API per sel.
import { FunctionType } from "@univerjs/preset-sheets-core";

export type FormulaProduct = {
  name: string;
  unit: string;
  stock: number | null;
  hpp: number | null;
  price: number | null;
};

export type FormulaSummary = {
  period: string;
  revenue: number;
  cogs: number | null;
  grossProfit: number | null;
  netCash: number;
};

export type FormulaContext = {
  products: FormulaProduct[];
  summary: FormulaSummary;
};

export const EMPTY_FORMULA_CONTEXT: FormulaContext = {
  products: [],
  summary: { period: "-", revenue: 0, cogs: null, grossProfit: null, netCash: 0 },
};

type JsonRecord = Record<string, unknown>;

function asRecord(value: unknown): JsonRecord {
  return value && typeof value === "object" ? (value as JsonRecord) : {};
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export function buildFormulaContext(offeringsPayload: unknown, reportPayload: unknown): FormulaContext {
  const items = Array.isArray(asRecord(offeringsPayload).items)
    ? (asRecord(offeringsPayload).items as unknown[])
    : Array.isArray(offeringsPayload)
      ? (offeringsPayload as unknown[])
      : [];
  const products = items.map((raw) => {
    const item = asRecord(raw);
    return {
      name: String(item.name ?? ""),
      unit: String(item.unit ?? ""),
      stock: asNumber(item.qty_on_hand),
      hpp: asNumber(item.unit_cost_idr),
      price: asNumber(item.unit_price_idr),
    };
  }).filter((item) => item.name !== "");
  const report = asRecord(asRecord(reportPayload).report ?? reportPayload);
  const period = asRecord(report.period);
  return {
    products,
    summary: {
      period: period.date
        ? `${String(period.date)}${period.timezone ? ` (${String(period.timezone)})` : ""}`
        : "-",
      revenue: asNumber(report.revenue_idr) ?? 0,
      cogs: asNumber(report.cogs_idr),
      grossProfit: asNumber(report.gross_profit_idr),
      netCash: asNumber(report.net_cash_flow_idr) ?? 0,
    },
  };
}

function unwrap(value: unknown): unknown {
  if (value && typeof value === "object" && "getValue" in value) {
    const getter = (value as { getValue?: unknown }).getValue;
    if (typeof getter === "function") return getter.call(value);
  }
  return value;
}

function findProduct(context: FormulaContext, name: unknown): FormulaProduct | string {
  const query = String(unwrap(name) ?? "").trim().toLocaleLowerCase("id-ID");
  if (!query) return "Nama produk wajib diisi.";
  const product = context.products.find((item) => item.name.toLocaleLowerCase("id-ID") === query);
  return product ?? `Produk tidak ditemukan: ${String(unwrap(name))}`;
}

export function evaluateMarketStudioFunction(
  name: string,
  args: unknown[],
  context: FormulaContext,
): number | string {
  switch (name.toUpperCase()) {
    case "MS_STOK": {
      const product = findProduct(context, args[0]);
      if (typeof product === "string") return product;
      return product.stock ?? `Stok belum tersedia: ${product.name}`;
    }
    case "MS_HPP": {
      const product = findProduct(context, args[0]);
      if (typeof product === "string") return product;
      return product.hpp ?? `HPP belum tersedia: ${product.name}`;
    }
    case "MS_HARGA": {
      const product = findProduct(context, args[0]);
      if (typeof product === "string") return product;
      return product.price ?? `Harga jual belum tersedia: ${product.name}`;
    }
    case "MS_OMZET":
      return context.summary.revenue;
    case "MS_LABA":
      return context.summary.grossProfit ?? "Laba kotor belum tersedia.";
    case "MS_ARUSKAS":
      return context.summary.netCash;
    case "MS_PERIODE":
      return context.summary.period;
    default:
      return `Fungsi MarketStudio tidak dikenal: ${name}`;
  }
}

export type MarketStudioFormulaDoc = {
  name: string;
  signature: string;
  description: string;
  parameters: string[];
  example: string;
};

// Implementasi sengaja tetap kecil: satu sumber dokumentasi untuk popup rumus,
// autocomplete, dan evaluasi.

const MS_FORMULA_DOCS: Array<[name: string, signature: string, description: string, parameters: string[], example: string]> = [
  [
    "MS_STOK",
    "MS_STOK(nama_produk)",
    "Stok akhir produk dari data persediaan resmi Business Studio.",
    ["nama_produk: teks nama produk atau jasa"],
    '=MS_STOK("Kopi Arabika")',
  ],
  [
    "MS_HPP",
    "MS_HPP(nama_produk)",
    "Harga pokok penjualan per unit dari perhitungan resmi sistem.",
    ["nama_produk: teks nama produk atau jasa"],
    '=MS_HPP("Kopi Arabika")',
  ],
  [
    "MS_HARGA",
    "MS_HARGA(nama_produk)",
    "Harga jual aktif produk.",
    ["nama_produk: teks nama produk atau jasa"],
    '=MS_HARGA("Kopi Arabika")',
  ],
  ["MS_OMZET", "MS_OMZET()", "Omzet periode laporan harian aktif.", [], "=MS_OMZET()"],
  ["MS_LABA", "MS_LABA()", "Laba kotor periode laporan (omzet dikurangi HPP) bila sudah dinilai.", [], "=MS_LABA()"],
  ["MS_ARUSKAS", "MS_ARUSKAS()", "Arus kas bersih periode laporan (kas masuk dikurangi kas keluar).", [], "=MS_ARUSKAS()"],
  ["MS_PERIODE", "MS_PERIODE()", "Tanggal periode laporan aktif.", [], "=MS_PERIODE()"],
];

export const MARKETSTUDIO_FORMULAS: MarketStudioFormulaDoc[] = MS_FORMULA_DOCS.map(
  ([name, signature, description, parameters, example]) => ({ name, signature, description, parameters, example }),
);

export function marketStudioFunctionInfo(formula: MarketStudioFormulaDoc) {
  return {
    functionName: formula.name,
    functionType: FunctionType.User,
    description: formula.description,
    abstract: formula.signature,
    functionParameter: formula.parameters.length
      ? formula.parameters.map((parameter, index) => ({
          name: parameter.split(":")[0].trim() || `arg${index + 1}`,
          detail: parameter,
          example: formula.example,
          require: 1 as const,
          repeat: 0 as const,
        }))
      : [{ name: "kosong", detail: "Tidak ada parameter.", example: formula.example, require: 0 as const, repeat: 0 as const }],
  };
}
