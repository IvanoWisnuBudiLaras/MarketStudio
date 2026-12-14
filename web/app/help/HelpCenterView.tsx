"use client";

import { useMemo, useState } from "react";
import {
  BookOpen,
  ChevronDown,
  HelpCircle,
  PlayCircle,
  Search,
} from "lucide-react";
import { GLOSSARY, type GlossaryKey } from "../glossary";

interface GuideArticle {
  id: string;
  category: string;
  title: string;
  summary: string;
  steps: string[];
}

const UMKM_GUIDES: GuideArticle[] = [
  {
    id: "guide-catalog",
    category: "Katalog & Harga",
    title: "Mengatur Produk, Jasa, dan Biaya Satuan (WA)",
    summary:
      "Kelola daftar produk barang maupun jasa, ubah harga secara tunggal atau massal, dan pantau margin keuntungan kotor.",
    steps: [
      "Buka menu Produk & Jasa dari sidebar sebelah kiri.",
      "Klik Tambah Produk / Jasa lalu pilih tipe Barang (melacak stok), Jasa (non-stok), atau Kombinasi.",
      "Klik baris produk di tabel untuk membuka panel detail sebelah kanan dan mengunggah foto atau meninjau margin.",
      "Centang beberapa item sekaligus untuk membuka bilah Aksi Massal di bawah tabel.",
    ],
  },
  {
    id: "guide-stock-fefo",
    category: "Stok & Kulakan",
    title: "Mencatat Pembelian & Memantau Batch Kedaluwarsa (FEFO)",
    summary:
      "Setiap pembelian barang otomatis membentuk batch stok dan memperbarui biaya satuan rata-rata (Weighted Average).",
    steps: [
      "Masuk ke Pembelian dan klik Catat Pembelian.",
      "Pilih produk/bahan baku, jumlah, total biaya pembelian, serta tanggal kedaluwarsa jika produk bertanggal.",
      "Buka menu Persediaan untuk memeriksa urutan batch paling dekat kedaluwarsa dan histori mutasi stok.",
    ],
  },
  {
    id: "guide-sales-cashflow",
    category: "Penjualan & Keuangan",
    title: "Memahami Omzet, Laba Kotor, dan Arus Kas Bersih",
    summary:
      "Arus kas negatif saat kulakan stok dalam jumlah besar bukanlah kerugian — biaya modal baru dihitung sebagai HPP saat barang terjual.",
    steps: [
      "Catat transaksi masuk di menu Penjualan setiap ada penerimaan pembayaran tunai.",
      "Buka Keuangan & Laporan Usaha untuk melihat rekonsiliasi harian pada tab Ringkasan Keuangan dan arus kas di Buku Besar.",
      "Buka tab Laporan Usaha untuk memantau grafik tren omzet vs arus kas secara periodik.",
    ],
  },
  {
    id: "guide-bep-sheet",
    category: "Analisis & Spreadsheet",
    title: "Menghitung Titik Impas (BEP) & Menggunakan Spreadsheet Terhubung",
    summary:
      "Gunakan HPP & BEP untuk simulasi harga tanpa mengubah catatan asli, dan Spreadsheet untuk menyusun rumus tambahan.",
    steps: [
      "Masuk ke HPP & BEP lalu masukkan harga simulasi dan estimasi biaya tetap bulanan (sewa, gaji, listrik).",
      "Untuk analisis lanjutan di grid, buka menu Spreadsheet dan gunakan tab khusus untuk menambahkan rumus kustom.",
      "Sheet terhubung Data Usaha bersifat baca-saja agar angka laporan otoritatif tetap akurat.",
    ],
  },
];

const FAQ_ITEMS: Array<{ id: string; q: string; a: string }> = [
  {
    id: "faq-kas",
    q: "Mengapa saldo kas saya negatif padahal jualan ramai?",
    a: "Karena uang kas keluar untuk membeli stok barang baru dicatat saat pembelian terjadi, sedangkan HPP di laporan laba rugi hanya dihitung dari unit yang benar-benar terjual.",
  },
  {
    id: "faq-pajak",
    q: "Mengapa status pajak selalu tampil 'Belum dinilai'?",
    a: "Perhitungan pajak memerlukan aturan tarif resmi dan konfigurasi perpajakan usaha yang sesuai agar tidak menimbulkan estimasi pajak yang keliru.",
  },
  {
    id: "faq-doc",
    q: "Di mana dokumen legalitas seperti NIB dan NPWP disimpan?",
    a: "Anda dapat menyimpannya di Pengaturan -> Dokumen Usaha. Untuk saat ini berkas tersimpan di brankas IndexedDB browser secara terpisah per akun & usaha.",
  },
  {
    id: "faq-ai",
    q: "Apakah Asisten AI dapat mengubah angka transaksi atau menghapus data?",
    a: "Tidak. Asisten AI bekerja dalam mode baca saja terhadap ringkasan laporan dan memerlukan persetujuan pengguna terlebih dahulu sebelum mengirim ringkasan ke model AI.",
  },
];

export function HelpCenterView({
  onReplayTour,
  onOpenGlossaryDrawer,
}: {
  onReplayTour?: () => void;
  onOpenGlossaryDrawer?: () => void;
}) {
  const [tab, setTab] = useState<"panduan" | "faq" | "glosarium">("panduan");
  const [query, setQuery] = useState("");
  const [openFaqId, setOpenFaqId] = useState<string | null>(FAQ_ITEMS[0].id);

  const q = query.trim().toLowerCase();

  const filteredGuides = useMemo(
    () =>
      UMKM_GUIDES.filter(
        (g) =>
          !q ||
          g.title.toLowerCase().includes(q) ||
          g.summary.toLowerCase().includes(q) ||
          g.category.toLowerCase().includes(q) ||
          g.steps.some((s) => s.toLowerCase().includes(q)),
      ),
    [q],
  );

  const filteredFaqs = useMemo(
    () =>
      FAQ_ITEMS.filter(
        (f) => !q || f.q.toLowerCase().includes(q) || f.a.toLowerCase().includes(q),
      ),
    [q],
  );

  const filteredTerms = useMemo(
    () =>
      (Object.keys(GLOSSARY) as GlossaryKey[])
        .map((k) => ({ key: k, ...GLOSSARY[k] }))
        .filter(
          (item) =>
            !q ||
            item.title.toLowerCase().includes(q) ||
            item.summary.toLowerCase().includes(q) ||
            item.formula.toLowerCase().includes(q),
        ),
    [q],
  );

  return (
    <div className="grid gap-5">
      <header className="ms-header-band">
        <div className="ms-header-inner">
          <div className="ms-title-row">
            <div>
              <h1 className="m-0">Pusat Bantuan</h1>
              <p className="text-sm text-[var(--text-secondary)] m-0 mt-1">
                Panduan operasional UMKM, tanya jawab umum (FAQ), glosarium keuangan, serta pemutar ulang pengenalan aplikasi.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {onOpenGlossaryDrawer && (
                <button type="button" className="btn-secondary text-xs" onClick={onOpenGlossaryDrawer}>
                  <HelpCircle size={14} aria-hidden />
                  <span>Glosarium Cepat</span>
                </button>
              )}
              {onReplayTour && (
                <button type="button" className="btn-primary text-xs" onClick={onReplayTour}>
                  <PlayCircle size={15} aria-hidden />
                  <span>Putar Ulang Tutorial Interaktif</span>
                </button>
              )}
            </div>
          </div>

          <div className="ms-tabs-row">
            <div className="ms-tabs" role="tablist" aria-label="Bagian pusat bantuan">
              <button
                type="button"
                role="tab"
                aria-selected={tab === "panduan"}
                className={`ms-tab${tab === "panduan" ? " active" : ""}`}
                onClick={() => setTab("panduan")}
              >
                <span>Panduan Tugas</span>
                <span className="ms-tab-count">{filteredGuides.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "faq"}
                className={`ms-tab${tab === "faq" ? " active" : ""}`}
                onClick={() => setTab("faq")}
              >
                <span>FAQ</span>
                <span className="ms-tab-count">{filteredFaqs.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "glosarium"}
                className={`ms-tab${tab === "glosarium" ? " active" : ""}`}
                onClick={() => setTab("glosarium")}
              >
                <span>Glosarium Istilah</span>
                <span className="ms-tab-count">{filteredTerms.length}</span>
              </button>
            </div>
          </div>
        </div>
      </header>

      <div className="relative max-w-lg">
        <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" aria-hidden />
        <input
          type="search"
          className="!pl-9 w-full"
          placeholder="Cari panduan, pertanyaan, atau istilah (HPP, BEP, FEFO, NIB)…"
          aria-label="Cari di Pusat Bantuan"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>

      {tab === "panduan" && (
        !filteredGuides.length ? (
          <div className="ms-sheet p-8 text-center">
            <p className="text-sm font-semibold m-0">Tidak ada panduan yang cocok dengan pencarian Anda.</p>
          </div>
        ) : (
          <section className="grid gap-4 md:grid-cols-2">
            {filteredGuides.map((guide) => (
              <article key={guide.id} className="ms-sheet p-5 grid gap-3 content-start">
                <div className="flex items-center justify-between gap-2">
                  <span className="status-pill info">{guide.category}</span>
                </div>
                <div>
                  <h2 className="m-0 text-sm font-bold text-[var(--text-primary)]">{guide.title}</h2>
                  <p className="m-0 mt-1 text-xs text-[var(--text-secondary)] leading-relaxed">{guide.summary}</p>
                </div>
                <ol className="m-0 pl-4 grid gap-1.5 text-xs text-[var(--text-secondary)]">
                  {guide.steps.map((step, i) => (
                    <li key={i} className="leading-relaxed">
                      {step}
                    </li>
                  ))}
                </ol>
              </article>
            ))}
          </section>
        )
      )}

      {tab === "faq" && (
        !filteredFaqs.length ? (
          <div className="ms-sheet p-8 text-center">
            <p className="text-sm font-semibold m-0">Tidak ada FAQ yang cocok dengan kata kunci tersebut.</p>
          </div>
        ) : (
          <section className="ms-sheet overflow-hidden">
            {filteredFaqs.map((item) => {
              const isOpen = openFaqId === item.id;
              return (
                <div key={item.id} className="border-b border-[var(--border)] last:border-b-0">
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpenFaqId(isOpen ? null : item.id)}
                    className="w-full flex items-center justify-between gap-3 p-4 text-left !text-[var(--text-primary)] !bg-transparent !border-0 !rounded-none hover:!bg-[var(--surface-elevated)]"
                  >
                    <span className="text-sm font-semibold text-[var(--text-primary)]">{item.q}</span>
                    <ChevronDown
                      size={16}
                      aria-hidden
                      className={`shrink-0 text-[var(--text-muted)] transition-transform ${isOpen ? "rotate-180" : ""}`}
                    />
                  </button>
                  {isOpen && (
                    <div className="px-4 pb-4 text-xs text-[var(--text-secondary)] leading-relaxed">
                      {item.a}
                    </div>
                  )}
                </div>
              );
            })}
          </section>
        )
      )}

      {tab === "glosarium" && (
        !filteredTerms.length ? (
          <div className="ms-sheet p-8 text-center">
            <p className="text-sm font-semibold m-0">Istilah tidak ditemukan di glosarium.</p>
          </div>
        ) : (
          <section className="grid gap-3 md:grid-cols-2">
            {filteredTerms.map((item) => (
              <article key={item.key} className="ms-sheet p-5 grid gap-2 content-start">
                <div className="flex items-center justify-between gap-2">
                  <strong className="text-sm font-bold text-[var(--text-primary)] flex items-center gap-2">
                    <BookOpen size={15} className="text-[var(--primary)]" aria-hidden />
                    {item.title}
                  </strong>
                  <span className="status-pill neutral">{item.key}</span>
                </div>
                <p className="m-0 text-xs text-[var(--text-secondary)] leading-relaxed">{item.summary}</p>
                {item.formula && <code className="glossary-formula">{item.formula}</code>}
                {item.example && (
                  <p className="m-0 text-[11px] text-[var(--text-muted)]">
                    <strong>Contoh:</strong> {item.example}
                  </p>
                )}
              </article>
            ))}
          </section>
        )
      )}
    </div>
  );
}
