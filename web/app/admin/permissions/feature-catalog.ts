export interface FeatureMeta {
  key: string;
  label: string;
  description: string;
  group: "AI & Asisten" | "Spreadsheet & Data" | "Operasional Usaha" | "Desain & Promosi";
}

export const KNOWN_FEATURES: FeatureMeta[] = [
  {
    key: "products.read",
    label: "Lihat Produk & Jasa",
    description: "Membaca daftar katalog barang, jasa, dan harga jual.",
    group: "Operasional Usaha",
  },
  {
    key: "products.write",
    label: "Kelola Produk & Jasa",
    description: "Menambah item, mengubah harga, dan mengarsipkan katalog.",
    group: "Operasional Usaha",
  },
  {
    key: "inventory.read",
    label: "Lihat Persediaan & Batch",
    description: "Memantau stok tersedia, batch masuk, dan urutan FEFO.",
    group: "Operasional Usaha",
  },
  {
    key: "inventory.write",
    label: "Kelola Persediaan",
    description: "Mencatat penambahan stok masuk dan batch FEFO.",
    group: "Operasional Usaha",
  },
  {
    key: "finance.read",
    label: "Lihat Keuangan & Laporan",
    description: "Mengakses ringkasan omzet, HPP, laba kotor, dan buku besar kas.",
    group: "Operasional Usaha",
  },
  {
    key: "transactions.create",
    label: "Catat Transaksi",
    description: "Mencatat transaksi penjualan dan pembelian tunai.",
    group: "Operasional Usaha",
  },
  {
    key: "spreadsheet.read",
    label: "Lihat Spreadsheet",
    description: "Membaca workbook terhubung dan sheet perhitungan kustom.",
    group: "Spreadsheet & Data",
  },
  {
    key: "spreadsheet.write",
    label: "Edit Spreadsheet",
    description: "Mengubah dan menyimpan tab kustom pada workbook.",
    group: "Spreadsheet & Data",
  },
  {
    key: "creative.read",
    label: "Lihat Desain & Promosi",
    description: "Melihat galeri materi desain dan aset promosi usaha.",
    group: "Desain & Promosi",
  },
  {
    key: "creative.write",
    label: "Kelola Desain & Promosi",
    description: "Membuat dan menyunting draf poster serta caption promosi.",
    group: "Desain & Promosi",
  },
  {
    key: "creative.generate",
    label: "Generate Gambar Promosi AI",
    description: "Menghasilkan variasi visual promosi menggunakan AI generatif.",
    group: "Desain & Promosi",
  },
  {
    key: "ai.chat",
    label: "Asisten AI Chat",
    description: "Percakapan interaktif dan analisis ringkasan laporan usaha.",
    group: "AI & Asisten",
  },
  {
    key: "ai.review",
    label: "AI Business Review",
    description: "Tinjauan kesehatan keuangan berbasis angka snapshot harian.",
    group: "AI & Asisten",
  },
  {
    key: "ai.tools.execute",
    label: "Eksekusi Aksi Asisten AI",
    description: "Menjalankan alat bantu pembacaan data usaha melalui Asisten AI.",
    group: "AI & Asisten",
  },
];

const KNOWN_MAP = new Map(KNOWN_FEATURES.map((item) => [item.key, item]));

export function getFeatureMeta(featureKey: string): FeatureMeta {
  return (
    KNOWN_MAP.get(featureKey) ?? {
      key: featureKey,
      label: featureKey,
      description: "Hak akses tambahan sistem.",
      group: "Operasional Usaha",
    }
  );
}

export interface PermissionTemplate {
  id: string;
  name: string;
  description: string;
  grants: Record<string, boolean>;
  updatedAt: string;
}

const TEMPLATES_STORAGE_KEY = "marketstudio.admin.permission-templates.v1";

const DEFAULT_TEMPLATES: PermissionTemplate[] = [
  {
    id: "tpl_ops_basic",
    name: "Operasional Standar (Tanpa AI)",
    description: "Akses pencatatan penjualan, pembelian, persediaan, keuangan, dan baca spreadsheet tanpa layanan AI.",
    grants: {
      "products.read": true,
      "products.write": true,
      "inventory.read": true,
      "inventory.write": true,
      "finance.read": true,
      "transactions.create": true,
      "spreadsheet.read": true,
      "spreadsheet.write": true,
      "creative.read": false,
      "creative.write": false,
      "creative.generate": false,
      "ai.chat": false,
      "ai.review": false,
      "ai.tools.execute": false,
    },
    updatedAt: "2026-12-01T00:00:00.000Z",
  },
  {
    id: "tpl_full_ai",
    name: "Akses Lengkap dengan Asisten AI",
    description: "Mengaktifkan seluruh 14 modul operasional, spreadsheet, desain promosi, dan Asisten AI.",
    grants: {
      "products.read": true,
      "products.write": true,
      "inventory.read": true,
      "inventory.write": true,
      "finance.read": true,
      "transactions.create": true,
      "spreadsheet.read": true,
      "spreadsheet.write": true,
      "creative.read": true,
      "creative.write": true,
      "creative.generate": true,
      "ai.chat": true,
      "ai.review": true,
      "ai.tools.execute": true,
    },
    updatedAt: "2026-12-01T00:00:00.000Z",
  },
];

export function loadPermissionTemplates(): PermissionTemplate[] {
  if (typeof window === "undefined") return DEFAULT_TEMPLATES;
  try {
    const raw = window.localStorage.getItem(TEMPLATES_STORAGE_KEY);
    if (!raw) return DEFAULT_TEMPLATES;
    const parsed = JSON.parse(raw) as PermissionTemplate[];
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_TEMPLATES;
  } catch {
    return DEFAULT_TEMPLATES;
  }
}

export function savePermissionTemplates(items: PermissionTemplate[]) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(TEMPLATES_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // ignore storage errors
  }
}
