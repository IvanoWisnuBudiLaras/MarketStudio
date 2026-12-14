# Layout patterns — composition before styling

Parent: [Design System](../DESIGN_SYSTEM.md) · [Interaction](INTERACTION_GUIDELINES.md) · [QA](DESIGN_QA.md).
Referensi: [Canva editor](https://www.canva.com/en/design-school/resources/using-and-customizing-templates/), [Canva app panel layout](https://www.canva.dev/docs/apps/design-guidelines/layout/). Yang terakhir khusus panel app Canva; adaptasi prinsip, bukan klaim seluruh layout Canva mengikuti aturan itu.

## LP-01 — Pilih archetype dari tujuan
| Tipe pekerjaan | Archetype | Contoh |
|---|---|---|
| Memahami kondisi usaha | Dashboard Bento | Ringkasan |
| Mencari/mengelola record | Collection/table | Produk & Jasa, pembelian, penjualan |
| Fokus input panjang | Dedicated form/wizard | onboarding |
| Analisis spreadsheet | Editor workspace | Spreadsheet |
| Percakapan dan artefak | Chat + optional split | Intelligence |
| Membuat aset visual | Canvas editor | Creative |
| Meninjau status distribusi | Collection + detail | Commerce/Social bila approved |

Jangan menerapkan Bento ke semua layar atau membuat form menjadi card permanen di daftar. Pilih existing template Astryx yang paling dekat, lalu adaptasikan informasi dan interaksi MarketStudio; lihat [skills](LIBRARY_SKILLS.md).

## LP-02 — Shell bersama
Desktop sidebar 256px/64px saat ringkas (ADR-0004); header sticky baseline 60px bila sesuai shell, konten biasa max-width 1400px; editor boleh memakai lebar viewport yang tersedia. Mobile navigation berupa drawer, dengan close dan focus restore. Satu studio aktif, submenu kontekstual, no duplicate navigation. Area bawah memuat bantuan, pengaturan, identitas usaha/profil sesuai scope. Panel internal editor bukan navbar baru. Fokus visual pada satu primary action; secondary action melalui toolbar/menu, bukan parade tombol.

## LP-03 — Collection layout
```text
Judul & tujuan                       [Tambah produk]
[Search] [Filter]             [Impor/Ekspor bila aktif]
-----------------------------------------------------
Tabel/list aktual                 [row actions ...]
-----------------------------------------------------
Pagination/status (bila diperlukan)

Klik Tambah → modal di atas backdrop gelap.
Bukan: tabel + form permanen di posisi manapun.
```
Pada mobile, prioritaskan kolom keputusan, detail sekunder dapat dibuka; jangan page-wide horizontal scroll. Table/editor yang memang membutuhkan grid dapat memiliki scroll internal yang terkontrol.

## LP-04 — Dashboard Bento
Gunakan grid responsif 12 kolom dan kelompokkan informasi berdasarkan keputusan, bukan ukuran card acak. Ikuti komposisi [ADR-0001](../adr/0001-standar-ui-dan-penyederhanaan-ringkasan-usaha.md) dan batas [ADR-0004](../adr/0004-bento-konsisten-isolasi-tema-dan-media-lokal.md). KPI netral, tren + katalog terkait, pemasukan/pengeluaran + ringkasan, list terlaris/transaksi/stok. Satu periode, reading order tetap ketika stack mobile. Empty chart kosong dengan penjelasan, tanpa nilai sintetis. Jangan menambah panel AI atau form transaksi. Target review 1440/1024/768/390, juga 1280 bila layout berubah. Jangan memaksakan 1 viewport jika informasi perlu scroll.

## LP-05 — Canva-inspired editor workspace
```text
[Shell]  [Judul draft]       [Save state]  [Preview/Export]
         [Contextual toolbar: bergantung pilihan objek]
         [Tools/panel] | [Canvas utama] | [Gallery/drafts]
                         [Zoom jika didukung]
```
Creative mengikuti ADR-0004: panel kiri kolapsibel, canvas pusat, galeri/draft kanan. Default canvas mendapatkan ruang terbesar; tool membuka panel terkait, inspector berganti berdasarkan selection. Jangan tampilkan seluruh properti ketika tidak ada objek terpilih. Sidebar panel vertikal dengan satu scroll; galeri visual grid, kontrol mengisi lebar panel, tidak ada horizontal page scroll. Pada viewport sempit, panel menjadi tab/sheet/drawer sesuai konteks dan canvas tetap dapat diakses. Undo/redo, drag/drop, zoom, export hanya tampil aktif jika implementasi nyata dan berizin. Tidak meniru logo, warna, aset Canva atau menambah Canva SDK.

## LP-06 — Univer workspace
Native menu, toolbar, formula bar, grid, sheet tabs dan status bar mengikuti Univer, bukan rekreasi dengan Astryx. Astryx untuk shell, CTA eksternal dan status app. Split BEP/analisis tertutup secara default sampai trigger, nonmodal bila perlu membaca grid; collapse kembali tanpa recreate editor, kehilangan selection atau data. Mobile prioritaskan workbook, panel tambahan dapat dibuka/tutup; keyboard shortcut native tidak ditangkap shell. Detail teknis: [integration](../SPREADSHEET_INTEGRATION.md).

## LP-07 — Intelligence workspace
Default chat-first, composer dapat dijangkau, empty suggestions hanya saat relevan. Analysis Canvas tertutup sesuai ADR-0004; buka saat aksi pengguna/hasil yang memang mendukung artefak dengan affordance jelas, split kolapsibel/fullscreen. Mobile pilih fokus chat atau artefak tanpa kehilangan konteks; jangan memaksa dua kolom sempit. Lihat [handover](../INTELLIGENCE_WORKSPACE_HANDOVER.md).

## LP-08 — Quality before color
Review grayscale/neutral untuk hierarchy, spacing, alignment, density dan affordance, lalu tema runtime yang aktif untuk contrast/status. Hindari nested scrolling, komponen terpotong, card di dalam card dan dekorasi yang mengambil ruang kerja. Pengecualian editor/table scroll harus jelas batasnya. Jangan mengganti tema runtime sampai keputusan baru.

## LP-09 — Reason from space, not preset
Archetype bukan template wajib. Gunakan [Spatial & visual reasoning](SPATIAL_VISUAL_REASONING.md) untuk menghitung ruang efektif, viewport height, container width, content size, zoom, keyboard dan layer/color roles. Gunakan [Feature hierarchy](FEATURE_HIERARCHY.md) untuk prioritas kontrol dan overflow. Evaluasi apakah panel benar-benar membantu atau hanya menciptakan klik/scroll. Native workbook dan artifact juga mengikuti [Document experience](DOCUMENT_EXPERIENCE.md).
