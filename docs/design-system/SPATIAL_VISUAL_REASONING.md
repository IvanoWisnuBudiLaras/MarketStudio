# Spatial & visual reasoning — ukuran, warna, ruang dan persepsi

Parent: [Design Reasoning](DESIGN_REASONING.md) · [Layout](LAYOUT_PATTERNS.md) · [QA](DESIGN_QA.md).
Rujukan: [Fluent layout](https://fluent2.microsoft.design/layout), [Fluent accessibility](https://fluent2.microsoft.design/accessibility), [Microsoft available window size](https://learn.microsoft.com/windows/apps/design/layout/screen-sizes-and-breakpoints-for-responsive-design), [Canva app panel layout](https://www.canva.dev/docs/apps/design-guidelines/layout/), [WCAG 2.2](https://www.w3.org/TR/WCAG22/). Nilai proyek tetap mengikuti token/ADR; contoh berikut bukan redesign tema.

## SV-01 — Ukur ruang yang tersedia, bukan inch perangkat
Ukuran fisik layar tidak menentukan CSS viewport. Resolusi, device pixel ratio, OS scaling, browser zoom, chrome/tab/address bar, window split, orientation, browser sidebars, safe areas, keyboard virtual dan panel aplikasi mengubah ruang aktual. Chrome/Brave/Safari bisa berbeda. Jangan menyamakan laptop 14 inch dengan satu breakpoint. Gunakan CSS pixels dan actual viewport/container. Ukur viewport width/height dan container content box di browser; pada mobile pertimbangkan visual viewport saat keyboard terbuka. DPR mempengaruhi raster clarity, bukan alasan menebak CSS width. Media/container queries mengikuti ruang yang dibutuhkan konten; breakpoint bukan daftar perangkat.

Contoh budget: viewport 1024 CSS px, sidebar 256, gap/padding total 48 → konten sekitar 720 sebelum panel tambahan. Jika split panel 320 + gap 16, main area sekitar 384; tabel/worksheet mungkin kehilangan fungsi. Bandingkan collapse sidebar, split resizable, drawer atau single-focus; jangan sekadar mengecilkan font. Ini ilustrasi, bukan ukuran runtime terukur. Height budget: viewport efektif minus header/toolbar/footer/safe area; modal/dialog body scroll terkontrol, action footer dapat dijangkau saat viewport pendek/keyboard terbuka.

## SV-02 — Pilih lebar dari fungsi dan isi
- Full-width untuk grid/canvas yang benar-benar menggunakan ruang; bukan semua form, badge, tombol atau teks. Form pendek dapat centered/constrained; panjang label, field value, error text, hit target dan keyboard menentukan min width.
- Gunakan intrinsic sizing, min/max constraints, flexible grid, min-width:0 pada flex/grid yang relevan, wrapping, container queries jika perlu. Jangan menetapkan ukuran absolut hanya karena screenshot desktop pas. Jangan menumpuk gap/padding/card di setiap nesting sehingga ruang habis. Text panjang tidak boleh memotong makna penting; detail truncation perlu cara akses lengkap.
- Pilih alignment dan spacing berdasarkan hubungan: label dekat value, related actions dekat objek, kelompok berbeda memiliki pemisah/whitespace. Jangan mewarnai dan membungkus semua kelompok sebagai card; whitespace sering cukup. Primary CTA kuat karena posisi, hierarchy dan label, tidak harus paling besar atau satu layar penuh.
- Density untuk pekerjaan berulang seperti tabel boleh lebih rapat bila tetap terbaca dan accessible; target sentuh 44×44 sebagai standar proyek, bukan klaim semua device harus memakai dimensi desktop yang sama. Desktop mouse, touch, keyboard dan screen reader punya kebutuhan berbeda.
- Reflow: 320 CSS px untuk konten umum, 200% text zoom; uji 400% browser zoom/reflow ketika relevan. Dua dimensi yang memang diperlukan seperti spreadsheet, tabel lebar atau canvas boleh punya scroll area lokal dengan aksesibilitas; bukan alasan page-wide overflow. Pada 320/390/768/1024/1280/1440/1920 serta portrait/landscape/short-height, pilih sampel sesuai perubahan; bukan klaim setiap dimensi diuji. Uji 1366×768 dan jendela rendah termasuk browser chrome yang memang mengurangi viewport efektif.

## SV-03 — Warna adalah informasi dan hubungan layer
Sebelum pilih warna, tentukan fungsi: canvas, surface, surface elevated, border, text, selected, focus, primary, disabled, status, overlay, data series. Gunakan token semantik, bukan hex per fitur. Warna tidak boleh menggantikan label, icon/status dan state. Normal text target AA 4.5:1, large text 3:1 sesuai definisi WCAG, komponen/state visual yang diperlukan 3:1 terhadap adjacent color sesuai kriteria. Uji light/dark dan background nyata, bukan token foreground saja.

| Surface | Kapan lebih masuk akal | Risiko yang perlu diuji |
|---|---|---|
| Transparent / inherited | icon action, secondary controls, toolbar yang satu kelompok dengan canvas | affordance hilang, teks/hover tidak kontras terhadap background berubah |
| Neutral opaque | panel/form yang perlu stabilitas baca dan boundary | terlalu banyak card/garis, area berat |
| Isolated/elevated | dialog, popover, floating inspector, objek terpilih yang perlu pemisahan | z-index, portal/theme, occlusion, excessive shadows |
| Translucent/overlay | modal backdrop atau layer pemisah yang memang membutuhkan konteks visual | contrast komposit, interaction background, alpha tidak cukup atau terlalu berat |
| Accent/semantic | aksi utama, selected/focus/status sesuai peran | visual noise, makna warna salah, color-only feedback |

Transparan bukan default untuk semua tombol; opaque bukan default semua panel. Overlay dim bukan pengganti inert/focus trap. Contrast transparansi diukur setelah compositing terhadap background aktual; jika background gambar atau bervariasi, gunakan surface stabil atau treatment sesuai kebutuhan. Hindari saturasi bersaing di seluruh layar. Warna angka finansial netral sesuai DS-03. Jangan ubah D04 atau tema runtime hanya karena contoh referensi. Uji hierarchy grayscale terlebih dahulu; warna kemudian memperkuat makna.

## SV-04 — Visual review yang dapat dipelajari
Lihat screenshot aktual beberapa state dan viewport, termasuk panjang teks Bahasa Indonesia, angka rupiah besar, zoom, sidebar collapse dan modal. Periksa alignment, whitespace, focal point, density, clipping, scroll nesting, contrast, touch target, relation label-value, posisi fixed/sticky. Evaluasi apakah konten penting hilang saat browser/keyboard mengambil ruang. Bandingkan minimal dua komposisi jika masalah visual material; jangan sekadar menukar warna. Catat hasil terukur (misal available width, scrollWidth/clientWidth, computed contrast, visible actions) dan subjektif (owner menilai terlalu berat) secara terpisah. Screenshot bukan bukti keyboard/focus/interaction; browser assertions melengkapinya.
