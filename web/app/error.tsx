"use client";

import Link from "next/link";
import { useEffect } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error("MarketStudio page error:", error);
  }, [error]);

  return (
    <main className="min-h-dvh flex items-center justify-center p-6 bg-[var(--canvas)] text-[var(--text-primary)]">
      <section className="max-w-md w-full rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-7 grid gap-4 text-center shadow-sm">
        <div className="w-12 h-12 rounded-xl bg-[var(--danger-bg)] text-[var(--danger-text)] mx-auto flex items-center justify-center">
          <AlertTriangle size={22} aria-hidden />
        </div>
        <div className="grid gap-1.5">
          <h1 className="m-0 text-xl font-bold text-[var(--text-primary)]">Terjadi kendala saat memuat halaman</h1>
          <p className="m-0 text-sm text-[var(--text-secondary)] leading-relaxed">
            Data usaha Anda tetap aman. Coba muat ulang tampilan ini atau kembali ke Ringkasan Usaha.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
          <button type="button" onClick={reset} className="text-sm">
            <RotateCcw size={15} aria-hidden />
            <span>Muat Ulang</span>
          </button>
          <Link href="/app" className="btn-secondary px-4 py-2.5 rounded-lg text-sm font-semibold no-underline">
            Kembali ke Ruang Kerja
          </Link>
        </div>
      </section>
    </main>
  );
}
