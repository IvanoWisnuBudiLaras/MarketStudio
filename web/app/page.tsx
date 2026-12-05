import Link from "next/link";
import { isRegistrationClosed } from "./lib/runtime-mode";

export const dynamic = "force-dynamic";

export default function LandingPage() {
  const registrationClosed = isRegistrationClosed();
  const studios = [
    ["Business Studio", "Catat produk, pembelian, penjualan, dan pantau usaha Anda."],
    ["Intelligence Studio", "Tinjau informasi usaha dan gunakan analisis yang tersedia."],
    ["Spreadsheet Studio", "Kelola lembar kerja yang terhubung dengan data usaha."],
    ["Creative Studio", "Siapkan aset visual dan draf konten untuk usaha."],
  ];
  return <main className="min-h-dvh bg-[var(--canvas)] text-[var(--text-primary)]">
    <header className="mx-auto flex max-w-5xl items-center justify-between gap-3 p-4"><strong className="text-lg">MarketStudio</strong><nav aria-label="Navigasi utama" className="flex items-center gap-3"><Link href="/login">Masuk</Link>{!registrationClosed && <Link href="/register">Daftar</Link>}</nav></header>
    <section className="mx-auto grid max-w-5xl gap-5 px-4 py-12 sm:py-20"><h1 className="m-0 max-w-3xl text-3xl font-semibold sm:text-5xl">Kelola usaha dalam satu ruang kerja.</h1><p className="m-0 max-w-2xl text-sm text-[var(--text-muted)] sm:text-base">Catat kegiatan usaha, lihat informasi penting, dan siapkan kebutuhan kerja harian dengan MarketStudio.</p><div className="flex flex-wrap gap-3"><Link className="rounded-md bg-[var(--primary)] px-4 py-2 text-sm font-semibold text-[var(--primary-fg)]" href="/login">Masuk</Link>{!registrationClosed && <Link className="rounded-md border border-[var(--border)] px-4 py-2 text-sm font-semibold" href="/register">Daftar</Link>}</div></section>
    <section aria-labelledby="studios-title" className="mx-auto grid max-w-5xl gap-4 px-4 pb-16"><h2 id="studios-title" className="m-0 text-xl font-semibold">Empat Studio untuk usaha</h2><div className="grid gap-3 sm:grid-cols-2">{studios.map(([title, description]) => <article key={title} className="rounded-md border border-[var(--border)] p-4"><h3 className="m-0 text-base font-semibold">{title}</h3><p className="mb-0 mt-2 text-sm text-[var(--text-muted)]">{description}</p></article>)}</div></section>
  </main>;
}
