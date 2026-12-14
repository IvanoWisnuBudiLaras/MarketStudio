# ADR-0004: Bento Konsisten, Isolasi Tema Publik, dan Media Lokal (IndexedDB)

- **Status:** Diterima
- **Tanggal:** 2026-12-07
- **Konteks:** MarketStudio Frontend (`web/`)

## Keputusan

1. **Isolasi Tema Dashboard vs Halaman Publik**
   - Halaman publik (`/`, `/login`, `/register`, `/privasi`, `/terima-demo`) selalu dikunci ke palet biru-putih terang (`ocean-blue` + `light`) dan tidak dipengaruhi oleh preferensi tema atau mode gelap pengguna di dalam dashboard (`/app`, `/worksheet`, `/admin`).
2. **Invarian Ringkasan Usaha & Bantuan**
   - Pemilih `Tanggal (Asia/Jakarta)` dan kartu `AI Business Review` dilarang hadir di halaman *Ringkasan Usaha*.
   - `Panduan Istilah` ditempatkan di dalam drawer *Bantuan* dengan mode walkthrough bertahap.
3. **Media Lokal & Katalog Bulk/Impor-Ekspor**
   - Logo usaha, motto opsional, dan foto produk disimpan per akun dan workspace di IndexedDB (`web/app/lib/local-media-store.ts`) tanpa mengubah skema backend.
   - Katalog *Produk & Jasa* mendukung foto produk dengan fallback grafis bila kosong, *Bulk Edit* bertahap, serta *Impor/Ekspor* CSV dan Excel `.xlsx` (`read-excel-file` & `write-excel-file`, lisensi MIT).
4. **Layout Bento & Split Kolapsibel**
   - *Intelligence Studio* menggunakan desain percakapan bergaya Julius AI (session-only chat tanpa riwayat permanen, tombol **Chat Baru**, 4 prompt awal pastel, dan *Analysis Canvas* opsional yang tertutup secara default serta dapat diperluas menjadi fullscreen).
   - *Creative Studio* menggunakan satu NavLink tunggal tanpa submenu dengan layout Bento ala Canva 1 layar (panel alat kiri kolapsibel, kanvas pratinjau tengah, galeri & draft kanan).
   - *Spreadsheet Studio* menempatkan form input (seperti *Hitung BEP*) pada panel split dua kolom yang dapat dibuka dan ditutup.
5. **Isolasi Akses & Sidebar**
   - Akun `SUPER_ADMIN` selalu diarahkan otomatis ke `/admin` dari rute `/login`, `/register`, `/app`, dan `/worksheet`.
   - Lebar sidebar desktop adalah `256px` (`64px` saat diringkas) agar logo dan tulisan `MarketStudio` tampil penuh tanpa terpotong.
