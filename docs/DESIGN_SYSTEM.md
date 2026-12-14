# MarketStudio — Design System & Design Guidelines

Status: standar kerja dokumentasi, 2026-12-08. Tidak mengubah scope, status approval, warna final, atau kontrak data. [Decision log](DECISIONS.md) dan ADR yang diterima tetap mengikat. Dokumen ini adalah pintu masuk UI tunggal; [path lama](design-system/DESIGN_SYSTEM.md) hanya alias.

## DS-01 — Arah dan otoritas
MarketStudio adalah satu aplikasi kerja UMKM dengan enam studio, bukan enam produk dengan UI masing-masing. Desain harus membuat pemilik usaha mengetahui posisi, pekerjaan yang dapat dilakukan sekarang, akibat tindakan, dan apakah hasilnya sudah benar-benar tersimpan. Prioritaskan task completion, kejelasan informasi dan data nyata di atas dekorasi. Bahasa Indonesia utama (D05).

| Referensi | Peran | Batas |
|---|---|---|
| Astryx (Meta) | Primitive UI, token, dialog, navigasi, accessibility, template | Gunakan API versi terpasang; bukan alasan menyalin seluruh template |
| Univer (DreamNum) | Editor workbook, grid, formula, menu, selection, sheet dan undo | Jangan membuat spreadsheet tiruan atau menjadikan formula klien ledger otoritatif |
| Canva | Referensi komposisi workspace editor dan contextual tools | Bukan dependency, bukan salinan brand, bukan pola semua halaman |
| Twenty CRM | Referensi metode review UI dan progressive disclosure | Bukan library atau aturan yang mengalahkan kebutuhan MarketStudio |

## DS-02 — Peta dokumen dan jalur kerja
1. Baca [AGENTS](../AGENTS.md), [keputusan](DECISIONS.md), ticket, dan PRD/TSD/acceptance dari studio yang dikerjakan.
2. Mulai [Design Reasoning](design-system/DESIGN_REASONING.md) untuk keputusan material; setelah memahami goal, prioritas, lifecycle dan medium, pilih pola di [Interaction & flow](design-system/INTERACTION_GUIDELINES.md) dan komposisi di [Layout patterns](design-system/LAYOUT_PATTERNS.md). Tulis state/transition yang relevan sebelum implementasi; review halaman produksi sejenis.
3. Baca [library & skills](design-system/LIBRARY_SKILLS.md) untuk API yang benar; gunakan komponen existing sebelum komponen baru.
4. Implementasi vertical slice terkecil. Jangan membuat control tanpa behavior atau menambah feature yang belum diotorisasi.
5. Ikuti [Design QA & evolution](design-system/DESIGN_QA.md) untuk pengujian dan evidence. Jika defect sistemik, perbarui pola/komponen/test, bukan hanya halaman.
6. Jika dokumen berbeda: aturan bisnis/security dan keputusan owner mengikat; ADR diterima yang lebih spesifik/baru mengalahkan contoh lama dalam scope yang sama. Konflik substantif dilaporkan, bukan diselesaikan diam-diam. Dokumen historis bukan requirement aktif.

## DS-03 — Visual foundation
- Tema runtime mengikuti [ADR-0005](adr/0005-unified-identity-grouped-nav-dan-production-ux.md) (memperbarui [ADR-0002](adr/0002-arsitektur-tema-global.md) dan [ADR-0004](adr/0004-bento-konsisten-isolasi-tema-dan-media-lokal.md)): satu identitas kanonik **Ocean Navy dengan aksi utama biru** (`#071B2B` dasar sidebar/gelap, `#2563EB` untuk aksi utama pada mode terang dan gelap, `#F2F5F6`/`#FFFFFF`/`#DCE6EA` permukaan terang), mendukung mode `light | dark | system` di ruang kerja serta mengunci rute publik ke mode terang kanonik. Ketentuan warna primer ini memperbarui ADR-0005 sesuai brief review 11 Desember 2026. Preset historis dinormalisasi ke `ocean-blue` tanpa pemilih multi-preset atau warna hex bebas.
- Sumber token runtime: [style.css](../web/app/style.css), [theme.tsx](../web/app/theme.tsx), [layout.tsx](../web/app/layout.tsx), dan [univer-theme.ts](../web/app/worksheet/univer-theme.ts). Gunakan `--canvas`, `--surface`, `--surface-elevated`, `--surface-muted`, `--sidebar-bg`, `--sidebar-fg`, `--primary`, `--primary-fg`, `--primary-subtle`, `--text-primary`, `--text-secondary`, `--border`, `--overlay`, `--tooltip-bg`, `--chart-*`, `--success*`, `--warning*`, `--danger*`, `--ai-*`. Jangan hardcode hex atau `dark:bg-*` pada TSX.
- Angka omzet, HPP, laba, margin, dan kas tampil netral dengan `tabular-nums`; warna status hanya sesuai makna eksplisit. AI menggunakan aksen cyan/teal, bukan ungu. Warna bukan satu-satunya pembeda.
- Tipografi: baseline body 14px, H1 clamp(1.4rem, 3vw, 1.85rem), H2 1.05rem. Hindari label uppercase berlebihan, nesting card, atau gradient dekoratif tanpa fungsi.
- Icon set Lucide; aksi penting berlabel jelas, icon-only bernama aksesibel, target sentuh minimal, kontras WCAG 2.2 AA, fokus terlihat.

## DS-04 — Struktur aplikasi
Gunakan komposisi adaptif konteks (Direct Content, Content Container, Section Containers, Bento Action Center, Full Workspace, dan Master–Detail Inspector) sesuai [ADR-0005](adr/0005-unified-identity-grouped-nav-dan-production-ux.md) dan [layout patterns](design-system/LAYOUT_PATTERNS.md):
- Sidebar desktop 248px tetap menggunakan **Grouped Navigation** (`Menu Utama`, `Operasional`, `Keuangan & Analisis`, `Ruang Kerja`, `Lainnya`), tanpa nested Business Studio mega-submenu, tanpa tombol collapse desktop, dan tanpa global search (`Ctrl+K`). Mobile `<1024px` memakai laci geser dengan Escape & focus return.
- Global Topbar berisi tombol Light/Dark, Pusat Notifikasi (`NotificationCenter` — terpisah dari `ToastHost`), dan pengalih terpadu **Akun & Usaha (`AccountWorkspaceSwitcher`)** di kanan atas. Rute Superadmin (`/admin/**`) memakai topbar khusus admin tanpa pengalih usaha.
- Ringkasan Usaha berfungsi sebagai **Action Center** sesuai batas [ADR-0001](adr/0001-standar-ui-dan-penyederhanaan-ringkasan-usaha.md): cepat melompat ke transaksi/katalog/spreadsheet serta menampilkan progres persiapan dan perhatian nyata tanpa menanamkan form transaksi, input tanggal manual, atau panel AI Review di Beranda.
- Katalog `Produk & Jasa` mengikuti Direction D (FDIE `5902b0fe4a7d`): tabel presisi (`.ms-ledger`), panel inspector kontekstual kanan (`.ms-inspector`), dan bilah aksi massal mengambang di bawah daftar (`.ms-bulk-dock`).

## DS-05 — Kontrak komponen
Button: primary/secondary/destructive sesuai konteks, pending mencegah submit ganda. Input: label, required, helper, error terasosiasi, input terpelihara saat gagal. Table: toolbar, filter/sort/pagination bila perlu, empty/error, accessible row actions. Modal: trigger, backdrop, focus trap, Escape jika aman, explicit close, restore focus. Toast hanya pelengkap; transaksi punya bukti server/riwayat. Chat AI: sumber, periode, batas, aksi pengguna sebelum perubahan data. Publish: status per kanal, approval dan reconciliation. Tidak ada data demo default atau success palsu. Rincian dan pengecualian ada di [Interaction](design-system/INTERACTION_GUIDELINES.md).

## DS-06 — Evidence
Bukti historis di [Issue 62](design-system/evidence/issue-62/README.md), [Issue 7](design-system/evidence/issue-7/README.md), [Issue 80](design-system/evidence/issue-80/README.md), [P1–P2](design-system/evidence/p1-p2/README.md). Bukti ini tidak membuktikan versi sekarang. QA wajib untuk UI yang berubah; jangan mengklaim lulus tanpa browser evidence.

## DS-07 — Reasoning sebagai prerequisite, bukan aturan posisi
Mulai setiap perubahan desain material dari [Design Reasoning](design-system/DESIGN_REASONING.md), sebelum memilih archetype/komponen di DS-02. Gunakan [Feature Hierarchy](design-system/FEATURE_HIERARCHY.md) untuk level 1–5 per state (5 inti, 1 jarang/tidak dianjurkan), dengan risiko/frekuensi terpisah. Analisis [System Experience](design-system/SYSTEM_EXPERIENCE.md) agar UI sesuai lifecycle dan aktivitas paralel. Analisis [Spatial & Visual](design-system/SPATIAL_VISUAL_REASONING.md) berdasarkan viewport/container nyata, bukan inch. [Document Experience](design-system/DOCUMENT_EXPERIENCE.md) berlaku untuk workbook, ekspor, laporan dan dokumen. Contoh di dokumen lama adalah kandidat; pilih dengan alasan dan evidence, tidak menambah klik/form/fitur secara literal. Aturan domain, ADR, permission dan batas scope tetap mengikat. Catat keputusan/trade-off ringkas, bukan monolog internal.
