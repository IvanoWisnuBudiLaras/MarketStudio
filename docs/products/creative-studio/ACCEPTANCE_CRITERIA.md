# Creative Studio — Acceptance criteria kandidat

### TEST-CRE-01 — Asset upload
Given workspace yang valid dan fixture sesuai requirement, when user menjalankan operasi asset upload, then File unsupported ditolak; asset private tenant tidak bocor.
Negative path: unauthenticated, wrong tenant, invalid input dan dependency failure tidak boleh menghasilkan perubahan domain tanpa izin. Untuk write, periksa audit dan idempotency; untuk read, periksa permission dan tidak ada side effect.

### TEST-CRE-02 — Draft editor
Given workspace yang valid dan fixture sesuai requirement, when user menjalankan operasi draft editor, then Reload mempertahankan draft; undo tidak mengubah source asset.
Negative path: unauthenticated, wrong tenant, invalid input dan dependency failure tidak boleh menghasilkan perubahan domain tanpa izin. Untuk write, periksa audit dan idempotency; untuk read, periksa permission dan tidak ada side effect.

### TEST-CRE-03 — AI copy
Given workspace yang valid dan fixture sesuai requirement, when user menjalankan operasi ai copy, then Tidak mengarang diskon, klaim kesehatan atau harga; user dapat edit.
Negative path: unauthenticated, wrong tenant, invalid input dan dependency failure tidak boleh menghasilkan perubahan domain tanpa izin. Untuk write, periksa audit dan idempotency; untuk read, periksa permission dan tidak ada side effect.

### TEST-CRE-04 — Export review
Given workspace yang valid dan fixture sesuai requirement, when user menjalankan operasi export review, then Asset output sesuai version yang direview; export tidak publish.
Negative path: unauthenticated, wrong tenant, invalid input dan dependency failure tidak boleh menghasilkan perubahan domain tanpa izin. Untuk write, periksa audit dan idempotency; untuk read, periksa permission dan tidak ada side effect.

## Design acceptance cross-reference (2026-12-08)
Untuk perubahan UI, gunakan gate relevan di [Design QA](../../design-system/DESIGN_QA.md) dan flow di [Interaction](../../design-system/INTERACTION_GUIDELINES.md) bersama acceptance bisnis di atas. Ini test design, bukan bukti lulus.

## Persyaratan Creative Studio Kanonik (P01–P10 & UX 2026-12-14)

Tabel kanonik dari `docs/production-readiness/02-acceptance-baseline-98.csv`:

| ID | Gate | Kriteria | Bukti minimal |
| --- | --- | --- | --- |
| P01 | M | Foto katalog persisten lintas reload/perangkat, original terjaga | upload + reload |
| P02 | K | Generasi poster live dari model disetujui, status/progres nyata | live job + file output |
| P03 | M | Mode Otomatis menghasilkan desain sesuai foto dan promosi | visual evaluation |
| P04 | M | Mode Detail mengikuti instruksi efek/warna/posisi yang relevan | visual evaluation |
| P05 | K | Produk asli, merek dan informasi promosi tidak berubah menyesatkan | source/output comparison |
| P06 | M | Background removal/edit area tersedia bila capability teruji, keterbatasan jujur | visual + capability test |
| P07 | K | Harga/diskon/nama/logo ditampilkan akurat, teks tidak terpotong | layer validation + screenshot |
| P08 | M | Layer move/resize/edit, undo/redo, simpan dan buka kembali | browser workflow |
| P09 | M | Ekspor poster sesuai preview, rasio benar, file valid | export visual comparison |
| P10 | M | Revisi manual dan AI sesuai kuota, tanpa video atau hidden multiple calls | usage + UI tests |

Kontrak implementasi & UX permanen yang telah diverifikasi lintas sesi:
- **P07 — Paritas Wrap & Unicode SVG/PNG (`app/creative.py`, `tests/test_poster_export.py`):** Pengukuran & pembungkusan teks terpadu lewat `_fit_text_block` dan `_load_poster_font` (Pillow FreeType `NotoSans`/`LiberationSans`/`DejaVu` + fallback `load_default`), mendukung glyph Unicode penuh (`·`, `—`, `•`, `“`, `”`) serta 2 baris pill harga (`maxLength=60`) & CTA (`maxLength=80`) tanpa pemotongan keras.
- **P08 — Editor Layer Bebas 7 Layer (`app/creative.py`, `web/app/poster-photo-layout.tsx`, `web/app/other-studios.tsx`):** Mendukung `x` (`0..100`), `y` (`0..100`), `scale` (`50..150`), `width` (`20..100`), dan `height` (`10..100`) untuk seluruh 7 layer (`title`, `headline`, `caption`, `price`, `cta`, `background`, `photo`); overlay kanvas interaktif (pilih, seret `x`/`y`, resize sudut `width`/`height`), nudge keyboard panah (`Arrow*`/`Shift+Arrow*`), `Ctrl+Z`/`Ctrl+Shift+Z` (`Cmd+Z`) undo/redo hingga 50 langkah, latar `.ms-checkerboard` untuk transparansi alpha foto, serta preset kanvas default `4:5`.
- **P09 & P10 — Ekspor & Penjagaan Kuota (`app/service.py`, `app/quota.py`, `tests/test_jobs.py`):** Ekspor SVG/PNG terikat versi, revisi, dan SHA-256 pratinjau; error pre-billing (`image_provider_unavailable`, `image_provider_unconfigured`, `image_provider_unauthorized`) masuk `known_rejection` (kuota direfund), sedangkan error pasca-dispatch tetap non-retryable (`poster_outcome_unknown`) dengan audit aman `creative_image.failed`.
- **U01/U03/U07 — Pengalaman Creative Studio:** Brand primer `#2563EB`, tab `.ms-seg` + `.ms-seg-btn` untuk `Aktif`/`Arsip`, skeleton loading (`role="status" aria-busy="true"`), bar error `role="alert"` dengan tombol `Coba lagi` & `Tutup`, serta alur mobile `375px` pembuatan hingga unduh SVG tanpa overflow.
