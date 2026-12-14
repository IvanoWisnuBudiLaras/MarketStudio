import Link from "next/link";
import { ArrowLeft, Compass } from "lucide-react";

export default function NotFound() {
  return (
    <main className="min-h-dvh flex items-center justify-center p-6 bg-[var(--canvas)] text-[var(--text-primary)]">
      <section className="max-w-md w-full rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-7 grid gap-4 text-center shadow-sm">
        <div className="w-12 h-12 rounded-xl bg-[var(--primary-subtle)] text-[var(--primary)] mx-auto flex items-center justify-center">
          <Compass size={22} aria-hidden />
        </div>
        <div className="grid gap-1.5">
          <span className="text-xs font-semibold text-[var(--text-muted)]">404 · Halaman tidak ditemukan</span>
          <h1 className="m-0 text-xl font-bold text-[var(--text-primary)]">Halaman tidak tersedia</h1>
          <p className="m-0 text-sm text-[var(--text-secondary)] leading-relaxed">
            Alamat yang Anda tuju tidak ditemukan atau sudah dipindahkan. Kembali ke ruang kerja untuk melanjutkan aktivitas usaha Anda.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
          <Link href="/app" className="primary-link text-sm">
            <ArrowLeft size={16} aria-hidden />
            <span>Buka Ruang Kerja</span>
          </Link>
          <Link href="/" className="btn-secondary px-4 py-2.5 rounded-lg text-sm font-semibold no-underline">
            Ke Beranda Publik
          </Link>
        </div>
      </section>
    </main>
  );
}
