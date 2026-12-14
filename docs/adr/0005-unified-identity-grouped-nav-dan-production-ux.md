# ADR-0005: Identitas Visual Tunggal, Navigasi Terkelompok, dan Pengalaman Produksi MarketStudio

Status: Diterima / Diimplementasikan (Frontend), 2026-12-09.
Konteks terkait: [ADR-0001](0001-standar-ui-dan-penyederhanaan-ringkasan-usaha.md), [ADR-0002](0002-arsitektur-tema-global.md), [ADR-0004](0004-bento-konsisten-isolasi-tema-dan-media-lokal.md), dan [Design System](../DESIGN_SYSTEM.md).

## Konteks & Masalah
Audit visual dan pengalaman pengguna di seluruh permukaan MarketStudio menemukan beberapa fragmentasi:
1. Halaman publik (`/`, `/login`, `/register`) dan komponen chat menggunakan warna biru generik (`#2563EB`/`#1D4ED8`) yang bertabrakan dengan palet utama Ocean-Navy/Teal MarketStudio, sementara `Pengaturan` mempertahankan pemilih 3 preset + hex kustom.
2. Navigasi utama membungkus menu operasional ke dalam submenu bertingkat `Business Studio`, menyediakan tombol lipat sidebar 64px serta kartu akun/usaha di bawah sidebar, dan menyertakan pencarian global `Ctrl+K` yang tidak diperlukan.
3. Umpan balik aksi (toast) tercampur konsep dengan riwayat notifikasi lonceng.
4. Pengaturan akun/profil/dokumen/privasi tersebar atau belum terkelola dalam satu hub dengan brankas dokumen usaha.
5. Konsol Superadmin (`/admin/**`) belum memiliki topbar terdedikasi, masih menggunakan istilah "Tenant", menyertakan placeholder pengembang (`host.docker.internal`, `ag/gemini-*`), dan belum memiliki Manajer Hak Akses berbasis template & pratinjau diff.

## Keputusan
1. **Identitas Visual Tunggal (Ocean Navy & Teal):**
   - Menyatukan seluruh aplikasi pada satu palet kanonik (`#071B2B` Ocean Navy untuk sidebar/dasar gelap, `#167D8D` Ocean Teal untuk aksi utama Light dan `#58BCCA` untuk Dark, `#F2F5F6`/`#FFFFFF`/`#DCE6EA` untuk permukaan terang).
   - Mempertahankan pilihan mode **Terang / Gelap / Ikuti Sistem** pada aplikasi internal dan menjaga halaman publik tetap terkunci ke mode terang kanonik.
   - Menghapus pemilih multi-preset dan input warna hex bebas di antarmuka pengguna; alias preset lama (`monochrome-coffee`, `pastel-bloom`) dinormalisasi otomatis ke `ocean-blue`.
   - Menyelaraskan tema **Univer Spreadsheet** melalui API tema resmi (`buildUniverTheme`) menggunakan skala Ocean-Teal dan Ocean-Slate tanpa merusak pewarnaan sel pengguna.
2. **Navigasi Terkelompok (Grouped Navigation) & Topbar Global:**
   - Sidebar desktop tetap 248px tanpa collapse 64px (`Menu Utama`, `Operasional`, `Keuangan & Analisis`, `Ruang Kerja`, `Lainnya`) dengan akses langsung ke `Produk & Jasa`, `Pembelian`, `Penjualan`, `Persediaan`, `Keuangan & Laporan`, `HPP & BEP`, `Spreadsheet`, `Asisten AI`, `Desain & Promosi`, `Pengaturan`, dan `Pusat Bantuan`. Mobile `<1024px` memakai laci geser dengan Escape & focus return.
   - Menghapus kartu akun/usaha dari bawah sidebar serta menghapus pencarian global `Ctrl+K`.
   - Topbar global di sisi kanan berisi tombol ganti Terang/Gelap, Pusat Notifikasi (`NotificationCenter`), dan pengalih terpadu **Akun & Usaha (`AccountWorkspaceSwitcher`)** yang menampilkan logo dan motto usaha dari penyimpanan lokal terpartisi.
3. **Pemisahan Notifikasi:**
   - Umpan balik tindakan sesaat dikirim ke `ToastHost` (`useToast()`) yang menutup otomatis dan tidak mengotori riwayat lonceng.
   - Pemberitahuan penting yang dapat ditinjau ulang (peringatan kedaluwarsa FEFO, stok menipis, mode simulasi/offline) tampil pada `NotificationCenter` dengan filter `Semua | Operasional | Sistem` dan pelacakan status dibaca per ruang kerja.
4. **Onboarding Interaktif & Alur Autentikasi Terstruktur:**
   - Halaman masuk & daftar menggunakan Split Layout dengan panel brand di kiri dan formulir langsung di kanan (tanpa kartu pembungkus ganda).
   - Registrasi 3 tahap: (1) Informasi Akun & Usaha (tanpa field `username` wajib), (2) Personalisasi bidang usaha dengan chip terkelompok + opsi `Bidang Usaha Lainnya…`, (3) Identitas Usaha opsional (Logo, Motto, Deskripsi) yang dapat dilewati.
   - Pengenalan aplikasi bagi akun baru menggunakan tur sorot (*spotlight*) interaktif berbasis `localStorage` (`marketstudio.tour.v1:{actorId}`) tanpa memaksa pengguna membuat transaksi palsu, serta dapat diputar ulang melalui `Pusat Bantuan`.
5. **Katalog Produk & Jasa (Direction D — FDIE `5902b0fe4a7d`):**
   - Daftar presisi (`.ms-ledger`) dengan fallback monogram, panel detail kontekstual di sisi kanan (`.ms-inspector`) saat baris dipilih, bilah aksi massal mengambang di bawah daftar (`.ms-bulk-dock`) beserta pratinjau harga sebelum → sesudah, dan daftar baris ringkas pada mobile.
6. **Hub Pengaturan, Brankas Dokumen Usaha & Pusat Bantuan SaaS:**
   - `SettingsHub` menata pengaturan dalam sub-navigasi selektif (`Profil Usaha`, `Dokumen Usaha`, `Pengaturan Bisnis`, `Akun Pribadi`, `Keamanan`, `Preferensi & AI`, `Notifikasi`, `Data & Privasi`).
   - Dokumen usaha disimpan di IndexedDB (`marketstudio_business_docs_v1`, batas 5 MB/berkas, terpartisi per akun + usaha) hingga API penyimpanan server tersedia.
7. **Konsol Superadmin (`/admin/**`):**
   - Shell terpisah dengan topbar khusus admin (tanpa pengalih usaha), tab terpadu `Ringkasan Sistem | Monitoring Teknis`, daftar pengguna dengan laci izin terkelompok dan tab terpisah untuk `Akun Demo Privat`, penggantian istilah `Tenant` → `Usaha`, rute baru `/admin/permissions` dengan template salinan lokal & pratinjau diff massal sebelum menyimpan, serta `AI Provider Manager` bebas placeholder pengembang.

## Konsekuensi & Ketergantungan Backend (Read-Only Scope)
Perubahan ini murni berada di lapisan frontend (`web/app/**`) dan tidak mengubah endpoint backend (`app/**`). Kemampuan berikut ditandai secara jujur sebagai ketergantungan backend mendatang:
- Sinkronisasi brankas dokumen usaha, pengubahan kata sandi terautentikasi / 2FA pengguna, pemblokiran akun dari Superadmin, penarikan otomatis `/v1/models` serta pengujian inference per model, dan persistensi template kebijakan izin lintas perangkat.
