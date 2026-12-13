# Bukti Verifikasi Paralel: Creative Studio, P07/P08, UI/UX, Responsivitas & Aksesibilitas

- **Worktree:** `/tmp/marketstudio-creative-ux-20261213`
- **Branch:** `antigravity/creative-ux-parallel-20261213`
- **Batas paralel:** Hanya menyentuh Creative Studio, P07/P08, UI/UX, responsivitas, dan aksesibilitas (`02-acceptance.csv` tidak diubah).

## Perubahan Terverifikasi

1. **P07 — Poster Text Wrapping Parity, Auto-Fit & Unicode PNG (`app/creative.py`, `tests/test_poster_export.py`, `web/app/poster-photo-layout.tsx`, `web/app/other-studios.tsx`)**
   - Menyatukan pengukuran dan pembungkusan teks SVG & PNG lewat `_fit_text_block` dan `_load_poster_font` (Pillow FreeType + font sistem NotoSans/LiberationSans/DejaVu + fallback `load_default(size=...)`).
   - Menghapus pemotongan keras (`[:34]`, `[:30]`, `[:18]`, `[:22]`, `[:72]`) dan mendukung glyph Unicode penuh (`·`, `—`, `•`, `“`, `”`) pada PNG serta padding 2 baris pill harga/CTA.
   - Menyelaraskan batas input frontend `price_label` (`maxLength={60}`) dan `cta_text` (`maxLength={80}`) dengan validasi backend.
   - Uji: `.venv/bin/python -m unittest tests/test_poster_export.py -v` → **7/7 OK**; inspeksi visual Chromium (`/tmp/creative-ux-verify/creative-p08-1440.png` & `/tmp/p07-verify.png`).

2. **P08 — Creative Studio Layer Editor & Transparansi (`web/app/poster-photo-layout.tsx`, `web/app/other-studios.tsx`, `web/app/style.css`)**
   - Menambahkan nudge keyboard panah (`Arrow*` / `Shift+Arrow*`) pada fieldset kontrol layer P08.
   - Menambahkan latar checkerboard `.ms-checkerboard` pada kanvas pratinjau agar transparansi alpha foto terlihat jelas.

3. **U01–U06 — Visual Design, Admin U02 Copy, Responsivitas & Mobile Safe-Area (`web/app/style.css`, `web/app/layout.tsx`, `web/app/catalog/CatalogLedgerTable.tsx`, `web/app/admin/**`)**
   - Memperbaiki overlap ikon pada input Login/Register via `.input-wrap input { padding: 0 42px 0 40px !important; }` (`emailPadLeft: 40px` terukur di `/tmp/creative-ux-verify/login-1440.png`).
   - Melebarkan kolom `Aksi` katalog (`w-32` → `w-36`) sehingga ikon `...` tidak terpotong di tepi kanan (`/tmp/creative-ux-verify/katalog-1440.png`).
   - Menyelaraskan label Admin U02: `USER`/`SUPER_ADMIN` → `Pengguna`/`Super Admin` (`users.tsx`), `Severity` → `Tingkat` (`audit-log.tsx`), `Timeout (detik)` → `Batas Waktu (detik)` (`system-settings.tsx`).
   - Menambahkan `viewport` (`viewportFit: "cover"`, `interactiveWidget: "resizes-content"`) di `layout.tsx`, `scroll-margin-bottom: 84px` pada kontrol form, serta `env(safe-area-inset-bottom)` pada bottom-sheet mobile dan bulk dock (`U05`).
   - Responsive sweep Playwright (`1440`, `1280`, `768`, `375`) pada `/tmp/creative-ux-verify/`: **`overflowIssues: []`**, **`pageErrors: []`**.

## Hasil Uji Terakhir (Pasca-Cleanup Build Temporer)

- `.venv/bin/python -m unittest tests/test_poster_export.py -v` → **8/8 OK** (termasuk `test_layer_dimensions_persist_and_export_consistently` untuk `width` `20..100` & `height` `10..100`, persistensi `PATCH`/`GET`, paritas preview/export SVG & PNG, serta validasi `422`).
- `cd web && npx tsc --noEmit` → **0 errors**
- `cd web && node --test tests/*.test.mjs` → **52/52 pass**
- Bukti screenshot tersimpan di `/tmp/creative-ux-verify/` (`login-1440.png`, `katalog-1440.png`, `creative-p08-1440.png`, `creative-p08-1280.png`, `creative-p08-768.png`, `creative-p08-375.png`, `landing-1440.png`, `landing-375.png`, `creative-p08-drag-1440.png`, `creative-p08-drag-375.png`).

## Pembaruan Lanjutan P08 & Visual Polish (Pasca-`e272ba9`)

4. **P08 — Dimensi Layer Bebas (`width`/`height`), Manipulasi Kanvas Langsung & Undo/Redo (`app/creative.py`, `tests/test_poster_export.py`, `web/app/poster-photo-layout.tsx`, `web/app/other-studios.tsx`)**
   - Menambahkan dukungan opsional `width` (`20..100`) dan `height` (`10..100`) pada `layer_layout` di semua 7 layer (`title`, `headline`, `caption`, `price`, `cta`, `background`, `photo`) serta `_layer_box_px` untuk menjaga paritas pembungkusan teks SVG & PNG.
   - Menambahkan preset kanvas default `"4:5"` (`aspect-[4/5] max-w-[440px]`), heading semantik `<h1>Desain & Promosi</h1>`, overlay interaktif `Editor layer kanvas interaktif` (klik pilih, seret posisi `x`/`y`, handle resize sudut `width`/`height`, pill koordinat langsung), slider `Lebar`/`Tinggi`, dan `Ctrl+Z` / `Ctrl+Shift+Z` (serta `Cmd+Z`) undo/redo tersinkronisasi.
   - Verifikasi Playwright (`node /tmp/verify-creative-ux.mjs` dengan `.next-p08-verify`): `overlayBox: { width: 422, height: 528 }`, `persistedWidth: "68"`, `reloadedWidth: "68"` (lolos reload + simpan draft), `overflowIssues: []`, `pageErrors: []`.

5. **Creative Studio & Landing Page Polish (`web/app/creative-image-studio.tsx`, `web/app/landing.css`, `web/app/page.tsx`)**
   - Memperbaiki tab `Aktif` / `Arsip` di `creative-image-studio.tsx` menggunakan `.ms-seg` + `.ms-seg-btn` agar tombol tidak aktif tidak berwarna biru solid.
   - Menyatukan palet `.lp.lp-blue-white` pada `landing.css` ke warna kanonik Ocean-Navy/Teal (`--primary: #137180`, `--primary-hover: #0E5A66`, `--primary-subtle: #E9F5F7`, `--focus-ring: #137180`, `--canvas: #F2F5F6`) dan menambahkan strip `"Studio Poster 4:5 — Layer teks & foto produk siap ekspor SVG/PNG"` pada preview hero `page.tsx`.
   - Catatan visual `landing-375.png`: tombol `"Mulai Gratis"` pada topbar mobile `375px` cukup rapat di tepi kanan (tanpa horizontal overflow, `scrollWidth <= 375`); dapat dirapikan bila diperlukan pada iterasi polish berikutnya.

## Keterbatasan Tersisa
- Virtual keyboard fisik & notch safe-area (`U05`) baru diverifikasi secara konfigurasi CSS/viewport dan emulasi desktop/mobile Chromium, bukan pada perangkat iOS/Android fisik.
- `P02`/`P03`/`P04` live AI generation tetap bergantung pada provider eksternal terkonfigurasi.
