"use client";

import { BookOpen, HelpCircle, Search, X } from "lucide-react";
import { useEffect, useState } from "react";

export type GlossaryTermKey =
  | "Omzet"
  | "HPP"
  | "Laba"
  | "Margin"
  | "Arus kas"
  | "BEP"
  | "Costing"
  | "Persediaan"
  | "FEFO"
  | "Weighted Average";

export const GLOSSARY_TERMS: Record<
  GlossaryTermKey,
  { title: string; short: string; formula: string; example: string }
> = {
  Omzet: {
    title: "Omzet (Pendapatan Penjualan)",
    short: "Total nilai uang dari seluruh penjualan barang atau jasa dalam periode tertentu sebelum dikurangi biaya atau HPP.",
    formula: "Omzet = Jumlah Terjual × Harga Jual Satuan",
    example: "Menjual 50 porsi bakso @ Rp15.000 menghasilkan Omzet Rp750.000.",
  },
  HPP: {
    title: "HPP (Harga Pokok Penjualan)",
    short: "Biaya langsung dari barang/bahan yang benar-benar terjual pada periode tersebut. Pembelian stok baru belum menjadi HPP sebelum terjual.",
    formula: "HPP = Jumlah Terjual × Biaya Satuan (WA)",
    example: "Jika beli 10 kg beras Rp120.000 (Rp12.000/kg) lalu terjual 2 kg, HPP = Rp24.000 (bukan Rp120.000).",
  },
  Laba: {
    title: "Laba Kotor (Gross Profit)",
    short: "Selisih antara Omzet penjualan dengan HPP barang yang terjual. Berbeda dari Arus Kas Bersih karena tidak menghitung pembelian stok sisa.",
    formula: "Laba Kotor = Omzet − HPP",
    example: "Omzet Rp29.000 − HPP Rp24.000 = Laba Kotor Rp5.000.",
  },
  Margin: {
    title: "Margin Laba Kotor (%)",
    short: "Persentase keuntungan kotor terhadap harga jual atau omzet. Mengukur seberapa besar porsi penjualan yang menjadi laba kotor.",
    formula: "Margin (%) = (Laba Kotor ÷ Omzet) × 100%",
    example: "Laba Rp5.000 dari Omzet Rp29.000 berarti Margin Kotor 17,24%.",
  },
  "Arus kas": {
    title: "Arus Kas Bersih (Net Cash Flow)",
    short: "Selisih antara kas masuk (penjualan tunai) dan kas keluar (pembelian stok/operasional). Arus kas negatif bisa terjadi saat kulakan stok besar meski usaha untung.",
    formula: "Arus Kas Bersih = Kas Masuk − Kas Keluar",
    example: "Masuk Rp29.000 − Keluar kulakan Rp120.000 = Arus Kas Bersih −Rp91.000.",
  },
  BEP: {
    title: "BEP (Break-Even Point / Titik Impas)",
    short: "Jumlah unit penjualan minimum agar total pendapatan menutup biaya tetap dan variabel sehingga usaha tidak rugi maupun untung.",
    formula: "BEP (unit) = Biaya Tetap ÷ (Harga Jual − Biaya Variabel per Unit)",
    example: "Biaya tetap Rp500.000, margin per porsi Rp5.000 → BEP = 100 porsi.",
  },
  Costing: {
    title: "Costing (Penentuan Biaya Satuan)",
    short: "Cara menghitung modal per unit produk/jasa secara akurat dari saldo persediaan (WA) atau biaya dasar jasa agar harga jual tidak merugi.",
    formula: "Unit Cost = Total Nilai Modal ÷ Total Unit Tersedia",
    example: "Untuk jasa murni tanpa stok fisik, biaya dasar jasa dicatat terpisah tanpa mengurangi persediaan.",
  },
  Persediaan: {
    title: "Persediaan (Nilai Stok Akhir)",
    short: "Total kuantitas dan nilai modal barang atau bahan baku yang masih tersisa di akhir periode berdasarkan mutasi stok aktual.",
    formula: "Stok Akhir = Stok Awal + Pembelian − Terjual",
    example: "Beli 10 kg, terjual 2 kg → Stok akhir 8 kg senilai Rp96.000.",
  },
  FEFO: {
    title: "FEFO (First Expired, First Out)",
    short: "Prioritas pengelolaan fisik stok di mana batch dengan tanggal kedaluwarsa paling dekat digunakan atau dijual terlebih dahulu untuk mencegah barang terbuang.",
    formula: "Urutan prioritas: Tanggal kedaluwarsa terdekat → Batch masuk paling awal",
    example: "Batch A kedaluwarsa 5 Des didahulukan daripada Batch B kedaluwarsa 20 Des.",
  },
  "Weighted Average": {
    title: "Weighted Average (Rata-Rata Tertimbang / WA)",
    short: "Metode penilaian biaya persediaan dengan merata-ratakan total nilai modal stok dibagi total kuantitas yang tersedia saat ini.",
    formula: "Biaya Satuan WA = Total Nilai Persediaan ÷ Total Qty Tersedia",
    example: "100 pcs @Rp300 + 100 pcs @Rp400 = Rp70.000 ÷ 200 pcs = Rp350/pcs.",
  },
};

export function HelpTerm({ term, compact = false }: { term: GlossaryTermKey; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const info = GLOSSARY_TERMS[term];

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <span className="help-term-wrap">
      <button
        type="button"
        className={`help-term-btn ${compact ? "compact" : ""}`}
        aria-label={`Penjelasan ${term}`}
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        title={info.short}
      >
        <HelpCircle size={14} aria-hidden />
      </button>
      {open && (
        <div
          role="dialog"
          aria-label={`Penjelasan ${info.title}`}
          className="help-popover"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="help-popover-head">
            <strong>{info.title}</strong>
            <button
              type="button"
              className="icon-close-btn"
              aria-label="Tutup penjelasan"
              onClick={() => setOpen(false)}
            >
              <X size={14} aria-hidden />
            </button>
          </div>
          <p className="help-popover-body">{info.short}</p>
          <div className="help-popover-formula">
            <span>Rumus:</span> <code>{info.formula}</code>
          </div>
          <p className="help-popover-example">Contoh: {info.example}</p>
        </div>
      )}
    </span>
  );
}

export function GlossaryModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const entries = (Object.entries(GLOSSARY_TERMS) as [GlossaryTermKey, (typeof GLOSSARY_TERMS)[GlossaryTermKey]][]).filter(
    ([key, val]) => {
      const q = query.trim().toLowerCase();
      if (!q) return true;
      return (
        key.toLowerCase().includes(q) ||
        val.title.toLowerCase().includes(q) ||
        val.short.toLowerCase().includes(q)
      );
    },
  );

  return (
    <div className="ms-modal-backdrop" role="presentation" onClick={onClose}>
      <div
        className="ms-modal ms-modal-lg"
        role="dialog"
        aria-modal="true"
        aria-labelledby="glossary-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ms-modal-header">
          <div className="flex items-center gap-2.5">
            <BookOpen size={20} className="text-[var(--accent)]" aria-hidden />
            <div>
              <h2 id="glossary-modal-title" className="ms-modal-title">
                Bantuan &amp; Glosarium Istilah Bisnis
              </h2>
              <p className="ms-modal-subtitle">
                Penjelasan istilah keuangan dan operasional dalam Bahasa Indonesia yang jelas.
              </p>
            </div>
          </div>
          <button type="button" className="icon-close-btn" aria-label="Tutup bantuan" onClick={onClose}>
            <X size={18} aria-hidden />
          </button>
        </div>

        <div className="ms-modal-body">
          <div className="ms-search-input-wrap mb-4">
            <Search size={16} aria-hidden />
            <input
              type="search"
              placeholder="Cari istilah (mis. HPP, BEP, Margin, Arus kas, FEFO)..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Cari istilah bisnis"
            />
          </div>

          <div className="grid gap-3 md:grid-cols-2">
            {entries.map(([key, item]) => (
              <article key={key} className="glossary-card">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <h3 className="font-semibold text-[14px] text-[var(--text)]">{item.title}</h3>
                  <span className="ms-badge ms-badge-info">{key}</span>
                </div>
                <p className="text-[13px] text-[var(--muted)] leading-relaxed mb-2">{item.short}</p>
                <div className="text-[12px] bg-[var(--canvas)] border border-[var(--border)] rounded-md px-2.5 py-1.5 mb-1.5">
                  <strong className="text-[var(--text)]">Rumus:</strong> <code>{item.formula}</code>
                </div>
                <p className="text-[12px] text-[var(--muted)]">
                  <strong>Contoh:</strong> {item.example}
                </p>
              </article>
            ))}
            {entries.length === 0 && (
              <p className="text-sm text-[var(--muted)] col-span-2 text-center py-6">
                Tidak ada istilah yang cocok dengan &ldquo;{query}&rdquo;.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
