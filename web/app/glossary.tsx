"use client";

import { useEffect, useRef, useState } from "react";
import { BookOpen, HelpCircle, X } from "lucide-react";

export type GlossaryKey =
  | "HPP"
  | "BEP"
  | "Margin"
  | "Omzet"
  | "Laba"
  | "Arus kas"
  | "Costing"
  | "Persediaan";

export const GLOSSARY: Record<
  GlossaryKey,
  { title: string; summary: string; formula: string; example: string }
> = {
  Omzet: {
    title: "Omzet (Pendapatan Kotor Penjualan)",
    summary:
      "Total nilai penjualan barang atau jasa dalam periode tertentu sebelum dikurangi biaya modal (HPP) atau pengeluaran operasional.",
    formula: "Omzet = Jumlah Terjual × Harga Jual Bersih",
    example: "Menjual 10 porsi seharga Rp15.000 menghasilkan Omzet Rp150.000.",
  },
  HPP: {
    title: "HPP (Harga Pokok Penjualan)",
    summary:
      "Biaya langsung dari barang atau bahan yang benar-benar terjual pada periode laporan. Pembelian stok yang belum laku belum dihitung sebagai HPP.",
    formula: "HPP = Jumlah Terjual × Biaya Satuan (WA / Bahan)",
    example: "Beli 10 kg beras Rp120.000 (Rp12.000/kg), terjual 2 kg -> HPP Rp24.000.",
  },
  Laba: {
    title: "Laba Kotor (Gross Profit)",
    summary:
      "Selisih antara Omzet dan HPP. Menunjukkan keuntungan langsung dari penjualan sebelum biaya sewa, listrik, atau pemasaran. Berbeda dari arus kas!",
    formula: "Laba Kotor = Omzet − HPP",
    example: "Omzet Rp29.000 − HPP Rp24.000 = Laba Kotor Rp5.000.",
  },
  Margin: {
    title: "Margin vs Markup",
    summary:
      "Margin adalah persentase laba terhadap harga jual/omzet. Markup adalah persentase laba terhadap biaya modal (HPP). Keduanya tidak sama.",
    formula: "Margin (%) = (Laba Kotor / Omzet) × 100%",
    example: "Modal Rp3.000, jual Rp4.200 -> Laba Rp1.200 -> Margin 28,57% (Markup 40%).",
  },
  "Arus kas": {
    title: "Arus Kas Bersih (Net Cash Flow)",
    summary:
      "Selisih uang tunai masuk dari penjualan dan uang tunai keluar untuk pembelian stok/biaya. Arus kas negatif karena kulakan stok bukan berarti usaha rugi.",
    formula: "Arus Kas Bersih = Kas Masuk − Kas Keluar",
    example: "Kas masuk Rp29.000 − belanja stok Rp120.000 = Arus kas -Rp91.000.",
  },
  BEP: {
    title: "BEP (Break-Even Point / Titik Impas)",
    summary:
      "Jumlah unit minimal yang harus terjual agar pendapatan tepat menutup biaya tetap dan biaya variabel (laba = Rp0).",
    formula: "BEP Unit = Biaya Tetap ÷ (Harga Jual − Biaya Variabel/Unit)",
    example: "Biaya tetap Rp500.000/bln, margin kontribusi Rp5.000/unit -> BEP 100 unit.",
  },
  Costing: {
    title: "Costing (Penghitungan Biaya Satuan WA)",
    summary:
      "Metode Weighted Average (Rata-rata Tertimbang) membagi total nilai persediaan dengan total unit tersedia untuk menghitung biaya satuan yang adil.",
    formula: "Biaya Satuan WA = Total Nilai Stok ÷ Total Kuantitas Stok",
    example: "Sisa 5 kg @Rp10.000 + beli 5 kg @Rp14.000 -> Rata-rata Rp12.000/kg.",
  },
  Persediaan: {
    title: "Persediaan FEFO (First-Expired, First-Out)",
    summary:
      "Pengelolaan stok fisik dengan memprioritaskan batch yang tanggal kedaluwarsanya paling dekat agar mencegah barang rusak/terbuang, terpisah dari valuasi biaya.",
    formula: "Stok Akhir = Stok Awal + Pembelian − Penjualan − Susut/Penyesuaian",
    example: "Batch susu kedaluwarsa 10 Des diprioritaskan keluar sebelum batch 25 Des.",
  },
};

export function HelpTip({ term: _term }: { term: GlossaryKey }) {
  return null;
}

export function GlossarySlideButton() {
  const [open, setOpen] = useState(false);
  const [idx, setIdx] = useState(0);
  const keys = Object.keys(GLOSSARY) as GlossaryKey[];
  const activeKey = keys[idx] ?? "Omzet";
  const entry = GLOSSARY[activeKey];

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
      if (e.key === "ArrowRight") setIdx((i) => (i + 1) % keys.length);
      if (e.key === "ArrowLeft") setIdx((i) => (i - 1 + keys.length) % keys.length);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, keys.length]);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] text-xs font-semibold text-[var(--text-secondary)] hover:border-[var(--brand)] hover:text-[var(--brand)] transition-colors"
      >
        <BookOpen size={14} aria-hidden />
        Panduan Istilah
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 bg-[var(--overlay)] backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Panduan Istilah Keuangan & Usaha"
            className="modal-card max-w-lg w-full"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2">
                <BookOpen size={16} className="text-[var(--brand)]" aria-hidden />
                <h2 className="m-0 text-base font-bold">Panduan Istilah ({idx + 1}/{keys.length})</h2>
              </div>
              <button type="button" className="btn-secondary !px-2.5 !py-1 text-xs" onClick={() => setOpen(false)}>
                <X size={14} aria-hidden />
              </button>
            </div>

            <div className="p-4 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] grid gap-2.5">
              <h3 className="m-0 text-sm font-bold text-[var(--brand)]">{entry.title}</h3>
              <p className="m-0 text-xs text-[var(--text-primary)] leading-relaxed">{entry.summary}</p>
              <div className="p-2.5 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-xs font-mono text-[var(--text-secondary)]">
                {entry.formula}
              </div>
              <p className="m-0 text-xs text-[var(--text-muted)]">
                <strong>Contoh:</strong> {entry.example}
              </p>
            </div>

            <div className="flex items-center justify-between gap-2 mt-4">
              <button
                type="button"
                className="btn-secondary !px-3 !py-1.5 text-xs"
                onClick={() => setIdx((i) => (i - 1 + keys.length) % keys.length)}
              >
                &larr; Sebelumnya
              </button>
              <div className="flex items-center gap-1.5">
                {keys.map((k, i) => (
                  <button
                    key={k}
                    type="button"
                    aria-label={`Slide ${k}`}
                    onClick={() => setIdx(i)}
                    className={`w-2 h-2 rounded-full transition-colors ${
                      i === idx ? "bg-[var(--brand)]" : "bg-[var(--border)]"
                    }`}
                  />
                ))}
              </div>
              <button
                type="button"
                className="btn-secondary !px-3 !py-1.5 text-xs"
                onClick={() => setIdx((i) => (i + 1) % keys.length)}
              >
                Berikutnya &rarr;
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export function trapTabKey(e: KeyboardEvent, container: HTMLElement | null) {
  if (e.key !== "Tab" || !container) return;
  const focusables = Array.from(
    container.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter((el) => el.offsetParent !== null || el === document.activeElement);
  if (!focusables.length) return;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];
  if (e.shiftKey) {
    if (document.activeElement === first || !container.contains(document.activeElement)) {
      e.preventDefault();
      last.focus();
    }
  } else if (document.activeElement === last || !container.contains(document.activeElement)) {
    e.preventDefault();
    first.focus();
  }
}

export function BantuanGlossaryDrawer({
  open,
  onClose,
  triggerRef,
}: {
  open: boolean;
  onClose: () => void;
  triggerRef?: React.RefObject<HTMLButtonElement | null>;
}) {
  const drawerRef = useRef<HTMLElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const [tab, setTab] = useState<"guide" | "list">("guide");
  const [guideIdx, setGuideIdx] = useState(0);
  const keys = Object.keys(GLOSSARY) as GlossaryKey[];
  const currentKey = keys[guideIdx] ?? keys[0];
  const currentItem = GLOSSARY[currentKey];

  function handleClose() {
    onClose();
    triggerRef?.current?.focus();
  }

  useEffect(() => {
    if (!open) return;
    closeBtnRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
        triggerRef?.current?.focus();
        return;
      }
      trapTabKey(e, drawerRef.current);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, triggerRef]);

  if (!open) return null;

  return (
    <div className="drawer-backdrop" onClick={handleClose}>
      <aside
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-label="Panduan Istilah Keuangan & Operasi UMKM"
        className="help-drawer"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="help-drawer-header">
          <div className="flex items-center gap-2.5">
            <BookOpen size={20} className="text-[var(--brand)]" aria-hidden />
            <div>
              <h2 className="m-0 text-base font-bold">Pusat Bantuan &amp; Glosarium</h2>
              <p className="text-xs text-[var(--text-muted)]">
                Penjelasan istilah bisnis di MarketStudio dalam Bahasa Indonesia sederhana.
              </p>
            </div>
          </div>
          <button
            ref={closeBtnRef}
            type="button"
            className="icon-btn"
            aria-label="Tutup panduan bantuan"
            onClick={() => {
              onClose();
              triggerRef?.current?.focus();
            }}
          >
            <X size={18} aria-hidden />
          </button>
        </div>

        <div className="help-drawer-body">
          <div className="segmented-toggle mb-3" role="tablist" aria-label="Mode Bantuan">
            <button
              type="button"
              role="tab"
              aria-selected={tab === "guide"}
              className={`seg-btn ${tab === "guide" ? "active" : ""}`}
              onClick={() => setTab("guide")}
            >
              Panduan Istilah
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === "list"}
              className={`seg-btn ${tab === "list" ? "active" : ""}`}
              onClick={() => setTab("list")}
            >
              Daftar Lengkap
            </button>
          </div>

          {tab === "guide" ? (
            <div className="grid gap-3">
              <div className="grid gap-1">
                <div className="flex items-center justify-between text-xs font-semibold text-[var(--text-secondary)]">
                  <span>Istilah {guideIdx + 1} dari {keys.length}</span>
                  <span>{currentKey}</span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-[var(--surface-muted)] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[var(--primary)] transition-all"
                    style={{ width: `${((guideIdx + 1) / keys.length) * 100}%` }}
                  />
                </div>
              </div>
              <article className="glossary-card">
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="glossary-badge">{currentKey}</span>
                  <h3 className="text-sm font-semibold m-0 flex-1">{currentItem.title}</h3>
                </div>
                <p className="text-xs leading-relaxed text-[var(--text-secondary)] mb-2">{currentItem.summary}</p>
                <div className="glossary-formula">{currentItem.formula}</div>
                <p className="text-[11px] text-[var(--text-muted)] mt-1.5">Contoh: {currentItem.example}</p>
              </article>
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  className="btn-secondary text-xs flex-1"
                  disabled={guideIdx === 0}
                  onClick={() => setGuideIdx((i) => Math.max(0, i - 1))}
                >
                  Sebelumnya
                </button>
                <button
                  type="button"
                  className="btn-primary text-xs flex-1"
                  disabled={guideIdx >= keys.length - 1}
                  onClick={() => setGuideIdx((i) => Math.min(keys.length - 1, i + 1))}
                >
                  Selanjutnya
                </button>
              </div>
            </div>
          ) : (
            keys.map((key) => {
              const item = GLOSSARY[key];
              return (
                <article key={key} className="glossary-card">
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="glossary-badge">{key}</span>
                    <h3 className="text-sm font-semibold m-0 flex-1">{item.title}</h3>
                  </div>
                  <p className="text-xs leading-relaxed text-[var(--text-secondary)] mb-2">{item.summary}</p>
                  <div className="glossary-formula">{item.formula}</div>
                  <p className="text-[11px] text-[var(--text-muted)] mt-1.5">Contoh: {item.example}</p>
                </article>
              );
            })
          )}
        </div>
      </aside>
    </div>
  );
}
