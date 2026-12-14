# ADR-0001: Standar Design System UI dan Penyederhanaan Ringkasan Usaha

- **Status:** Diterima
- **Tanggal:** 2026-12-02
- **Konteks:** Business Studio (`MarketStudio`)

## Konteks

Pada iterasi awal *Ringkasan Usaha*, halaman utama Business Studio memuat terlalu banyak elemen operasional (form tambah produk, pembelian tunai, penjualan tunai, tombol *Aksi Cepat*, panel *AI Business Review*, pemilih tanggal manual, serta dua daftar katalog yang duplikat). Selain itu, navigasi sidebar masih memiliki item *Beranda* yang tidak berfungsi sebagai rute terpisah, dan beberapa tabel (seperti *Transaksi Terbaru*) memicu scroll horizontal.

Di sisi teknis, tim dan coding agent (Antigravity, Prime Agent, Codex) membutuhkan standar library UI yang seragam agar tidak membuat komponen primitif sendiri dari nol.

## Keputusan

1. **Standar Design System Terpadu**
   - **`@astryxdesign/core` (Astryx by Meta)** ditetapkan sebagai fondasi design system utama (navigasi, tombol, badge, dialog, tipografi, spacing, dan dark mode), dilengkapi `@astryxdesign/cli` untuk inspeksi API komponen.
   - **`recharts`** digunakan untuk visualisasi grafik laporan bisnis (*Tren Penjualan* dan *Pemasukan & Pengeluaran*).
   - **`lucide-react`** digunakan untuk ikon yang konsisten, dan **`@univerjs/*`** untuk *Spreadsheet Studio*.
   - **`shadcn/ui`** bersifat opsional (*on-demand*) hanya jika Astryx belum menyediakan komponen tertentu.

2. **Penyederhanaan & Tata Letak *Ringkasan Usaha***
   - **Periode Waktu**: Disederhanakan menjadi kategori **Harian**, **Mingguan**, **Bulanan**, **Tahunan**, dan **Maks**. **DILARANG** menambahkan kembali pemilih tanggal manual (`Tanggal (Asia/Jakarta)`), tombol `Panduan Istilah` (dipindah ke *Bantuan*), atau kartu `AI Business Review` di halaman *Ringkasan Usaha*.
   - **Navigasi**: Item *Beranda* di sidebar dihapus; form *Buat profil usaha* hanya muncul saat belum ada ruang kerja atau di menu *Pengaturan*.
   - **Fokus Informasi**: *Aksi Cepat*, *AI Business Review*, serta form *Tambah produk*, *Pembelian tunai*, dan *Penjualan tunai* dihapus dari halaman Ringkasan agar tetap berada di halaman operasional masing-masing.
   - **Komposisi Bento**:
     - Baris 1: 4 kartu KPI (*Penjualan*, *Pengeluaran*, *Persediaan*, *Laba Kotor*).
     - Baris 2: *Tren Penjualan* disandingkan dengan *Katalog Usaha* (format tabel interaktif; klik baris produk untuk memfilter grafik tren).
     - Baris 3: Grafik 2 warna *Pemasukan & Pengeluaran* disandingkan dengan *Ringkasan Keuangan*.
     - Baris 4: *Produk/Jasa Terlaris*, *Transaksi Terbaru* (hanya kolom *Waktu*, *Jenis*, *Nominal* tanpa scroll horizontal), dan *Kondisi Persediaan*.

## Konsekuensi

- Halaman *Ringkasan Usaha* menjadi lebih bersih, fokus pada pemantauan performa usaha, dan bebas dari duplikasi form maupun scroll horizontal.
- Seluruh coding agent memiliki satu rujukan resmi di [docs/DESIGN_SYSTEM.md](../DESIGN_SYSTEM.md) dan ADR ini.
