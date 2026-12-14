import Link from "next/link";
import {
  ArrowDown,
  ArrowRight,
  BarChart3,
  BriefcaseBusiness,
  CheckCircle2,
  Palette,
  Share2,
  Sheet,
  ShoppingBag,
} from "lucide-react";
import { BrandLogo } from "./brand-logo";
import { isRegistrationClosed } from "./lib/runtime-mode";
import "./landing.css";

export const dynamic = "force-dynamic";

export default function LandingPage() {
  const registrationClosed = isRegistrationClosed();

  return (
    <div className="lp lp-blue-white">
      <header className="lp-header">
        <div className="lp-wrap lp-header-inner">
          <Link href="/" className="lp-brand">
            <BrandLogo size={38} variant="light" />
            <span>MarketStudio</span>
          </Link>

          <nav aria-label="Navigasi utama" className="lp-nav">
            <div className="lp-nav-links">
              <a href="#produk">Produk</a>
              <a href="#fitur">Ruang Kerja</a>
              <a href="#solusi">Alur Kerja</a>
              <a href="#tentang">Ekosistem</a>
            </div>
            <div className="lp-nav-actions">
              <Link href="/login" className="lp-btn lp-btn-secondary">
                Masuk
              </Link>
              {!registrationClosed && (
                <Link href="/register" className="lp-btn lp-btn-primary">
                  Mulai Gratis
                </Link>
              )}
            </div>
          </nav>
        </div>
      </header>

      <main>
        {/* Hero — Ocean-Navy + Teal Identity + Concrete Workspace Preview */}
        <section id="produk" className="lp-hero">
          <div className="lp-wrap lp-hero-grid has-shot">
            <div className="lp-hero-copy">
              <span className="inline-flex items-center px-3 py-1 rounded-full text-xs font-semibold bg-[var(--primary-subtle)] text-[var(--primary)] border border-[var(--border)]">
                Ruang Kerja Operasional UMKM Indonesia
              </span>
              <h1 className="lp-h1">Kelola usaha dalam satu ruang kerja.</h1>
              <p className="lp-lead">
                Dari katalog barang dan jasa, pencatatan pembelian serta penjualan, hingga hitungan HPP, BEP, dan lembar kerja bisnis — rapi dalam satu tempat.
              </p>
              <div className="lp-actions">
                <Link className="lp-btn lp-btn-primary" href="/login">
                  Masuk
                </Link>
                {!registrationClosed && (
                  <Link className="lp-btn lp-btn-secondary" href="/register">
                    Daftar
                  </Link>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-4 text-xs font-medium text-[var(--text-secondary)]">
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 size={15} className="text-[var(--primary)]" aria-hidden />
                  Barang, jasa &amp; kombinasi
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 size={15} className="text-[var(--primary)]" aria-hidden />
                  HPP &amp; margin transparan
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <CheckCircle2 size={15} className="text-[var(--primary)]" aria-hidden />
                  Siap desktop &amp; ponsel
                </span>
              </div>
            </div>

            {/* Structured Product Preview (clearly marked as illustrative example) */}
            <figure className="lp-shot" aria-label="Pratinjau ruang kerja MarketStudio">
              <div className="grid grid-cols-[120px_minmax(0,1fr)] bg-[var(--surface)] text-left">
                <div className="bg-[var(--sidebar-bg)] text-[var(--sidebar-fg)] p-3.5 flex flex-col gap-2">
                  <div className="flex items-center gap-2 pb-2 border-b border-white/10">
                    <BrandLogo size={20} variant="dark" />
                    <span className="text-[11px] font-bold truncate">MarketStudio</span>
                  </div>
                  <div className="text-[10px] font-semibold text-[var(--sidebar-muted)] uppercase mt-1">Operasional</div>
                  <div className="px-2 py-1.5 rounded-md bg-[var(--primary-subtle)] text-[var(--text-primary)] text-[11px] font-semibold">
                    Produk &amp; Jasa
                  </div>
                  <div className="px-2 py-1 text-[11px] text-[var(--sidebar-muted)]">Pembelian</div>
                  <div className="px-2 py-1 text-[11px] text-[var(--sidebar-muted)]">Penjualan</div>
                  <div className="px-2 py-1 text-[11px] text-[var(--sidebar-muted)]">Persediaan</div>
                  <div className="text-[10px] font-semibold text-[var(--sidebar-muted)] uppercase mt-2">Analisis</div>
                  <div className="px-2 py-1 text-[11px] text-[var(--sidebar-muted)]">HPP &amp; BEP</div>
                  <div className="px-2 py-1 text-[11px] text-[var(--sidebar-muted)]">Spreadsheet</div>
                </div>
                <div className="p-4 grid gap-3 bg-[var(--canvas)]">
                  <div className="flex items-center justify-between gap-2 bg-[var(--surface)] px-3 py-2 rounded-lg border border-[var(--border)]">
                    <div>
                      <div className="text-xs font-bold text-[var(--text-primary)]">Katalog Produk &amp; Jasa</div>
                      <div className="text-[10.5px] text-[var(--text-muted)]">Pratinjau Antarmuka · Contoh Ilustrasi</div>
                    </div>
                    <span className="px-2.5 py-1 rounded-md bg-[var(--primary)] text-[var(--primary-fg)] text-[10.5px] font-semibold">
                      + Tambah Produk
                    </span>
                  </div>
                  <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] overflow-hidden text-[11px]">
                    <div className="grid grid-cols-[1.4fr_1fr_0.7fr] gap-2 px-3 py-2 bg-[var(--surface-muted)] text-[var(--text-muted)] font-semibold">
                      <span>Produk</span>
                      <span className="text-right">Harga jual</span>
                      <span className="text-right">Margin</span>
                    </div>
                    {[
                      ["Beras Premium 5 kg", "Rp 78.000", "15,06%"],
                      ["Minyak Goreng 1 L", "Rp 21.000", "17,42%"],
                      ["Antar Pesanan Lokal", "Rp 15.000", "46,67%"],
                    ].map(([name, price, margin]) => (
                      <div key={name} className="grid grid-cols-[1.4fr_1fr_0.7fr] gap-2 px-3 py-2 border-t border-[var(--border)] items-center">
                        <span className="font-semibold text-[var(--text-primary)] truncate">{name}</span>
                        <span className="text-right tabular-nums font-medium text-[var(--text-primary)]">{price}</span>
                        <span className="text-right tabular-nums font-semibold text-[var(--primary)]">{margin}</span>
                      </div>
                    ))}
                  </div>
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-[11px]">
                    <span className="font-semibold text-[var(--text-primary)]">Studio Poster 4:5</span>
                    <span className="text-[var(--text-muted)]">Layer teks &amp; foto produk siap ekspor SVG/PNG</span>
                  </div>
                </div>
              </div>
            </figure>
          </div>
        </section>

        {/* Core Studios */}
        <section id="fitur" aria-labelledby="studios-title" className="lp-section">
          <div className="lp-wrap">
            <div className="lp-section-head text-center justify-items-center">
              <h2 id="studios-title" className="lp-h2">
                Satu aplikasi, empat ruang kerja terpadu
              </h2>
              <p className="lp-text">
                Dirancang agar pemilik usaha kecil tidak perlu berpindah-pindah aplikasi terpisah untuk mencatat stok, harga, dan laporan.
              </p>
            </div>

            <div className="grid gap-5 md:grid-cols-2 lg:grid-cols-4 items-stretch">
              <article className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 flex flex-col gap-3 shadow-xs h-full">
                <div className="w-10 h-10 rounded-xl bg-[var(--primary-subtle)] text-[var(--primary)] flex items-center justify-center">
                  <BriefcaseBusiness size={20} aria-hidden />
                </div>
                <h3 className="lp-h3">Operasional Usaha</h3>
                <p className="lp-text text-sm">
                  Kelola katalog produk &amp; jasa, transaksi pembelian, penjualan, dan batch persediaan FEFO.
                </p>
              </article>

              <article className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 flex flex-col gap-3 shadow-xs h-full">
                <div className="w-10 h-10 rounded-xl bg-[var(--primary-subtle)] text-[var(--primary)] flex items-center justify-center">
                  <BarChart3 size={20} aria-hidden />
                </div>
                <h3 className="lp-h3">Keuangan &amp; Asisten AI</h3>
                <p className="lp-text text-sm">
                  Pantau HPP, BEP, arus kas, margin, serta tanya jawab berbasis data usaha yang terverifikasi.
                </p>
              </article>

              <article className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 flex flex-col gap-3 shadow-xs h-full">
                <div className="w-10 h-10 rounded-xl bg-[var(--primary-subtle)] text-[var(--primary)] flex items-center justify-center">
                  <Sheet size={20} aria-hidden />
                </div>
                <h3 className="lp-h3">Spreadsheet Terintegrasi</h3>
                <p className="lp-text text-sm">
                  Susun hitung-hitungan dan simulasi usaha di lembar kerja Univer yang terhubung ke katalog.
                </p>
              </article>

              <article className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 flex flex-col gap-3 shadow-xs h-full">
                <div className="w-10 h-10 rounded-xl bg-[var(--primary-subtle)] text-[var(--primary)] flex items-center justify-center">
                  <Palette size={20} aria-hidden />
                </div>
                <h3 className="lp-h3">Desain &amp; Promosi</h3>
                <p className="lp-text text-sm">
                  Siapkan materi visual promosi, draft poster, dan caption kampanye untuk produk usahamu.
                </p>
              </article>
            </div>
          </div>
        </section>

        {/* How it works */}
        <section id="solusi" aria-labelledby="steps-title" className="lp-section lp-band">
          <div className="lp-wrap">
            <div className="lp-section-head">
              <h2 id="steps-title" className="lp-h2">
                Bagaimana cara kerjanya?
              </h2>
              <p className="lp-text">
                Alur kerja ringkas dari pencatatan harian hingga pengambilan keputusan harga dan stok.
              </p>
            </div>

            <ol className="grid gap-4 md:grid-cols-[1fr_auto_1fr_auto_1fr] items-stretch">
              <li className="lp-step rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 flex flex-col justify-between">
                <div>
                  <h3 className="lp-h3">Catat</h3>
                  <p className="lp-text">
                    Masukkan produk barang/jasa, pembelian stok, dan transaksi penjualan harian.
                  </p>
                </div>
              </li>
              <li className="flex items-center justify-center text-[var(--primary)]" aria-hidden="true">
                <ArrowRight size={22} className="hidden md:block" />
                <ArrowDown size={20} className="md:hidden" />
              </li>
              <li className="lp-step rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 flex flex-col justify-between">
                <div>
                  <h3 className="lp-h3">Pahami</h3>
                  <p className="lp-text">
                    Lihat omzet, HPP rata-rata, laba kotor, dan peringatan margin secara otomatis.
                  </p>
                </div>
              </li>
              <li className="flex items-center justify-center text-[var(--primary)]" aria-hidden="true">
                <ArrowRight size={22} className="hidden md:block" />
                <ArrowDown size={20} className="md:hidden" />
              </li>
              <li className="lp-step rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 flex flex-col justify-between">
                <div>
                  <h3 className="lp-h3">Kembangkan</h3>
                  <p className="lp-text">
                    Sesuaikan harga jual dan prioritas stok dengan lebih percaya diri.
                  </p>
                </div>
              </li>
            </ol>
          </div>
        </section>

        {/* Next Ecosystem */}
        <section id="tentang" className="lp-section">
          <div className="lp-wrap">
            <div className="lp-section-head">
              <h2 className="lp-h2">Ekosistem terhubung</h2>
              <p className="lp-text">Modul lanjutan yang mendukung pertumbuhan kanal penjualan usaha.</p>
            </div>

            <div className="grid gap-5 md:grid-cols-2 items-stretch">
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 flex flex-col gap-3 h-full">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span className="w-10 h-10 rounded-xl bg-[var(--primary-subtle)] text-[var(--primary)] flex items-center justify-center shrink-0">
                      <ShoppingBag size={18} aria-hidden />
                    </span>
                    <div className="font-bold text-base text-[var(--text-primary)]">Katalog Publik</div>
                  </div>
                  <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-[var(--primary-subtle)] text-[var(--primary)]">
                    Kanal Penjualan
                  </span>
                </div>
                <p className="text-sm leading-relaxed text-[var(--text-secondary)] m-0">
                  Siapkan etalase katalog yang terhubung dengan harga jual serta ketersediaan stok di Operasional tanpa menyalin data ulang.
                </p>
              </div>

              <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 flex flex-col gap-3 h-full">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span className="w-10 h-10 rounded-xl bg-[var(--primary-subtle)] text-[var(--primary)] flex items-center justify-center shrink-0">
                      <Share2 size={18} aria-hidden />
                    </span>
                    <div className="font-bold text-base text-[var(--text-primary)]">Distribusi Promosi</div>
                  </div>
                  <span className="text-[11px] font-semibold px-2.5 py-1 rounded-full bg-[var(--primary-subtle)] text-[var(--primary)]">
                    Konten Terstruktur
                  </span>
                </div>
                <p className="text-sm leading-relaxed text-[var(--text-secondary)] m-0">
                  Hubungkan materi promosi dari Desain &amp; Promosi ke rencana publikasi agar kampanye produk tetap konsisten.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Closing CTA */}
        <section className="lp-section">
          <div className="lp-wrap">
            <div className="lp-cta">
              <h2 className="lp-h2">Usaha tertata. Keputusan lebih tepat.</h2>
              <p className="lp-text">
                Mulai kelola katalog, biaya modal, dan catatan harian usaha Anda bersama MarketStudio.
              </p>
              <div className="lp-actions">
                <Link href="/login" className="lp-btn lp-btn-invert">
                  Mulai Sekarang
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="lp-footer">
        <div className="lp-wrap lp-footer-inner">
          <div className="flex items-center gap-2.5">
            <BrandLogo size={30} variant="light" />
            <p className="lp-copy">MarketStudio</p>
          </div>
          <div className="lp-footer-links">
            <Link href="/privasi">Privasi</Link>
            <Link href="/login">Masuk</Link>
            {!registrationClosed && <Link href="/register">Daftar</Link>}
          </div>
        </div>
      </footer>
    </div>
  );
}
