# MarketStudio Design System
Direction approved: Modern Minimalist × Enterprise Commerce (A+B), satu accent #2563EB, navy, putih dan coffee dark, customizable. Logo raster terakhir di assets/branding/logo-reference.png; jangan mengklaim SVG master.

## Brand, Themes & Tokens
Tiga theme preset resmi tersedia (`ocean-teal` sebagai default, `warm-monochrome`, `pastel-playful`) dengan tiga color mode (`light`, `dark` / Coffee Dark, `system` mengikuti `prefers-color-scheme`), disimpan lokal di `localStorage` (`marketstudio.theme.preset` & `marketstudio.theme.mode`) dan diterapkan via atribut `data-theme-preset` serta `data-theme-mode` pada `<html>`.

| Token | Ocean Teal (Light) | Coffee Dark |
|---|---|---|
| `--brand` | `#2563EB` | `#3B82F6` |
| `--sidebar-bg` | `#0B2240` | `#08182E` |
| `--background` | `#F4F7FB` | `#141210` |
| `--surface` | `#FFFFFF` | `#1C1917` |
| `--surface-elevated` | `#F8FAFC` | `#292524` |
| `--text-primary` | `#172033` | `#F5F5F4` |
| `--border` | `#DCE4EF` | `#3F3A36` |

### Semantic Rules & Typography
- **No Purple AI:** Seluruh permukaan, badge, dan ikon AI Business Review (`--ai-bg`, `--ai-border`, `--ai-accent`, `--ai-badge-bg`) menggunakan spektrum Ocean Blue / Cyan / Teal (`#0284C7` / `#0EA5E9`), dilarang menggunakan ungu.
- **No Auto-Green Financials:** Angka utama keuangan (Omzet, Laba Kotor, Margin, Arus Kas, HPP) wajib menggunakan tinta netral `--text-primary` dan `font-variant-numeric: tabular-nums`. Warna hijau/merah hanya dipakai untuk badge delta atau status stok eksplisit.
- **Typography & Grid:** Skala tipografi berbasis `14px` body (`clamp(1.4rem, 3vw, 1.85rem)` H1, `1.05rem` H2) dengan `tabular-nums` pada seluruh angka moneter, persentase, dan tabel. Layout Bento memakai **12-column responsive grid** (`.bento-grid-12`, `.col-span-3/4/6/8/12`) dengan breakpoint `1440px`, `1024px`, `768px`, dan `390px`.

## Layout, Contextual Navigation & Interaction
Desktop rail `68px`, sidebar `256px`, header sticky `60px`, content max-width `1400px`. Pada layar `<1024px`, navigasi tampil sebagai slide-over drawer dengan backdrop, tombol tutup eksplisit, dan `Escape` yang mengembalikan fokus ke pemicu.
- **Contextual Nested Navigation:** Sidebar menampilkan `Beranda` + enam studio (`Business Studio`, `Intelligence Studio`, `Spreadsheet Studio`, `Creative Studio`, `Commerce Studio`, `Social Studio`), dan **hanya studio yang sedang aktif** menampilkan daftar submenunya (misalnya 6 submenu Business Studio: `Ringkasan`, `Produk & Jasa`, `Pembelian`, `Penjualan`, `Persediaan`, `Keuangan`). Bagian bawah sidebar berisi `Pengaturan`, `Bantuan` (Glosarium istilah bisnis), kartu switcher `Usaha Aktif`, dan kartu `Profil` pengguna.
- **States & Error Handling:** Empty state memberi tindakan lanjutan, loading state memakai skeleton shimmer (`aria-busy="true"`), dan penanganan error terpadu (`formatUserError`) mencakup HTTP `400–504`, kondisi offline (`navigator.onLine`), serta fallback AI deterministik.
- **Contextual Help:** Istilah `HPP`, `BEP`, `Margin`, `Omzet`, `Laba`, `Arus kas`, `Costing`, dan `Persediaan` (FEFO) dilengkapi popover bantuan (`HelpTip`) dan laci Glosarium di `Bantuan`.

## Component contract
Button: default/hover/focus/disabled/loading; loading mencegah duplicate submit. Input: label, helper, error, required, keyboard. Table: sort/filter/pagination, empty/error, accessible row action. Dialog: focus trap, escape, return focus; destructive confirmation. Toast bukan satu-satunya bukti transaksi. AI panel: source, limitations, regenerate, copy, approve; tidak mengubah data tanpa action eksplisit. Publish status per channel, demo badge jelas.

## Pola alur inti

- **Satu tindakan utama per state.** Gunakan tombol utama untuk langkah berikutnya. Di Beranda, urutannya mengikuti kesiapan usaha: buat profil, tambah produk atau jasa pertama, lalu catat transaksi. Tautan terkait, pilihan demo, contoh isian, dan pemuatan ulang laporan memakai gaya sekunder. Letakkan panduan panjang di bagian yang bisa dibuka saat dibutuhkan. Ini menerapkan Hick’s Law dan Selective Attention.
- **Kelompokkan berdasarkan keputusan pengguna.** Tempatkan arus kas bersih beserta kas masuk dan keluar dalam satu area. Letakkan laba kotor beserta omzet dan harga pokok penjualan (HPP) di sebelahnya atau langsung di bawahnya pada layar sempit. Beri satu periode laporan yang jelas, lalu tampilkan stok akhir dan transaksi terbaru sebagai konteks. Pertahankan urutan baca yang sama di HTML dan mobile. Gunakan nilai, periode, dan status penilaian dari laporan. Jika suatu nilai belum dinilai, tampilkan status tersebut. Ini menerapkan Law of Proximity, Law of Common Region, dan Chunking.
- **Pertahankan posisi dan perilaku kontrol.** Sidebar tetap memuat seluruh Studio, termasuk Creative Studio. Navigasi cepat di ponsel menandai halaman aktif dan drawer mengembalikan fokus saat ditutup dengan Escape. Tab memakai tombol panah serta Home/End. Kontrol sentuh berukuran minimal 44 × 44 piksel, dengan fokus keyboard terlihat. Ikon garis memakai SVG inline 24 × 24 dan warna teks. Ikon dekoratif memakai `aria-hidden`, aksi utama memakai label teks, dan tombol ikon saja memiliki nama aksesibel. Gunakan lockup MarketStudio di sidebar dan potongan mark dari PNG yang sama di header ringkas dan favicon. Ini menerapkan Jakob’s Law dan Fitts’s Law.
- **Minta isian saat konteksnya tersedia.** Pilih produk atau jasa sebelum menampilkan kuantitas dan nominal transaksi. Di Analisis, tampilkan kolom survei manual saat sumber itu dipilih. Kaitkan error ke field dengan `aria-describedby` dan `aria-invalid`, jelaskan cara memperbaikinya, pertahankan input, lalu fokuskan field pertama yang perlu diperbaiki. Beri status saat menyimpan dan hasil yang dapat diperiksa pada riwayat atau laporan di tanggal transaksi.
- **Tunjukkan konteks data pada titik keputusan.** Tandai demo pada workspace dan halaman, serta tampilkan sumber dan periode data historis di hasil analisis. Gunakan narasi singkat untuk menjelaskan perbedaan makna angka. Tempatkan jejak audit, status pajak, dan mutasi stok pada rincian laporan.
- **Pisahkan pengaturan dari pekerjaan utama.** Aksi sekunder “Atur ringkasan” membuka dialog samping dengan pilihan modul dan “Pulihkan tampilan”. Terapkan pilihan segera dan simpan daftar modul tersembunyi di browser per `workspace_id`. Pertahankan modul kas dan laba sebagai bagian tetap. Dialog menahan fokus selama terbuka, dapat ditutup dengan Escape, mengembalikan fokus ke pemicu, dan dapat digulir pada layar pendek. Untuk stok habis, tampilkan barang dengan jumlah nol dari katalog saat ini. Nilai stok akhir tetap mengikuti tanggal laporan.

Rujukan prinsip ada di [Laws of UX](https://lawsofux.com/). Bukti penerapan pada 390 dan 1440 piksel tersedia di [verifikasi Issue #62](evidence/issue-62/README.md) dan [verifikasi status transaksi Issue #7](evidence/issue-7/README.md).

## Integration
Astryx meta/astryx dan Univer dream-num/univer adalah pilihan arah; verify React compatibility, actual token API, license dan commercial boundaries. Jangan mengarang import atau CLI command. Spike satu button, form, table, theme toggle dan workbook; uji build dan keyboard. Fabric.js kandidat editor, bukan mandatory. QA: contrast WCAG 2.2 AA target, keyboard, focus, screen reader, zoom, mobile, dark/custom theme, loading/error/empty. Catat hasil aktual dan screenshot jika tersedia.
