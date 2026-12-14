export interface TourStep {
  id: string;
  targetSelector: string;
  title: string;
  body: string;
  cue: string;
}

export const ONBOARDING_TOUR_STEPS: TourStep[] = [
  {
    id: "ringkasan",
    targetSelector: '[data-tour="nav-ringkasan"]',
    title: "Pusat Kendali Usaha",
    body: "Di Ringkasan Usaha Anda melihat omzet, pengeluaran, stok, serta hal yang perlu dicek hari ini dalam satu layar.",
    cue: "Langkah awal setiap pagi sebelum berjualan",
  },
  {
    id: "produk",
    targetSelector: '[data-tour="nav-produk"]',
    title: "Atur Katalog Produk & Jasa",
    body: "Simpan barang dagangan, layanan jasa, atau paket kombinasi beserta harga jual dan foto produk tanpa mengubah transaksi lama.",
    cue: "Tidak perlu membuat data contoh untuk mulai",
  },
  {
    id: "penjualan",
    targetSelector: '[data-tour="nav-penjualan"]',
    title: "Catat Penjualan & Pembelian Nyata",
    body: "Setiap transaksi yang dicatat di sini otomatis menghitung biaya modal rata-rata, stok tersedia, dan laporan arus kas.",
    cue: "Anda dapat keluar dan kembali kapan saja",
  },
  {
    id: "ai",
    targetSelector: '[data-tour="nav-ai"]',
    title: "Tanya Asisten AI Usaha",
    body: "Saat fitur AI aktif, tanyakan analisis margin, stok menipis, atau simulasi harga berdasarkan catatan bisnis Anda.",
    cue: "Opsional dan tetap menjaga privasi workspace",
  },
  {
    id: "switcher",
    targetSelector: '[data-tour="account-switcher"]',
    title: "Identitas Usaha & Pengaturan",
    body: "Beralih usaha, buka Pengaturan Dokumen Usaha, atau putar ulang panduan ini kapan saja melalui Pusat Bantuan.",
    cue: "Tur ini selesai dan tidak muncul otomatis lagi",
  },
];

export const CONTEXTUAL_HINTS: Record<string, { title: string; body: string }> = {
  produk: {
    title: "Tip Cepat Katalog",
    body: "Klik salah satu baris produk untuk membuka panel ubah harga cepat di sisi kanan, atau centang beberapa produk sekaligus untuk ubah harga massal.",
  },
  spreadsheet: {
    title: "Lembar Kerja Terhubung",
    body: "Tab Ringkasan dan Produk & Jasa disinkronkan otomatis dari transaksi. Gunakan tab khusus di kanan untuk hitungan bebas Anda.",
  },
  pengaturan: {
    title: "Dokumen & Branding",
    body: "Unggah logo usaha agar tampil di topbar, dan simpan arsip NIB/NPWP/perizinan di menu Dokumen Usaha.",
  },
};
