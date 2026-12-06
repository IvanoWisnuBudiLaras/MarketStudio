import Link from "next/link";

export const metadata = { title: "Pemberitahuan privasi | MarketStudio" };

export default function PrivacyPage() {
  return <main className="mx-auto grid max-w-2xl gap-4 p-6">
    <h1>Pemberitahuan privasi</h1>
    <section className="grid gap-2">
      <h2>Akun MarketStudio</h2>
      <p>MarketStudio memakai nama dan email untuk mengelola akun, memverifikasi pendaftaran, dan membantu pemulihan akses. Data usaha disimpan dalam workspace yang terpisah sesuai hak akses akun.</p>
      <h2>Akses demo privat</h2>
      <p>Untuk keamanan akses demo, MarketStudio mencatat waktu masuk, aktivitas sesi terakhir, alamat IP dari ingress Vercel, serta kategori browser dan sistem operasi dari user agent. Alamat IP tidak dipakai sebagai bukti identitas. GPS dan sidik jari perangkat tidak dikumpulkan.</p>
      <p>Super Admin dengan autentikasi dua faktor dapat memeriksa sesi demo. Alamat IP disamarkan secara bawaan. Setiap pembukaan alamat lengkap tercatat di audit. Metadata koneksi dihapus setelah 30 hari. Catatan penugasan dan tindakan administrator dipakai untuk audit pengelolaan akses.</p>
      <p>Hubungi pihak yang memberi Anda akses untuk pertanyaan atau permintaan terkait data Anda.</p>
    </section>
    <Link href="/login">Kembali ke halaman masuk</Link>
  </main>;
}
