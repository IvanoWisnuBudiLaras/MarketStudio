# Root Cause Analysis

**DRAFT — not strict approved, not implemented** · Run 2a358d8de396 · Revision 4

### Causes
---
**Id:** R-PAGINATION

**Symptom:** Produk setelah delapan pertama tidak dapat dicapai melalui kontrol halaman katalog saat ini

### Chain
---
**Cause:** page diinisialisasi 1 dan pageSize 8; filtered dipotong menggunakan slice; setPage hanya deklarasi dalam komponen yang diinspeksi.

**Status:** observed

**Evidence:** business-submenus.tsx:1038–1039,1093,1370–1451; source-probes.json page-unreachable-page.

**Falsify:** Periksa seluruh ProdukSubmenuView dan uji 9 record pada browser; jika ada jalur lain yang mengubah halaman, revisi temuan.

---
**Cause:** Pembatasan ukuran halaman dibuat tanpa menyelesaikan affordance navigasi.

**Status:** hypothesis

**Evidence:** Tidak ada kontrol PaginationBar dalam ProdukSubmenuView; komponen lain menggunakan PaginationBar.

**Falsify:** Verifikasi apakah desain sebelumnya sengaja mengharapkan show-all atau server pagination.

### Decision Ids
- D-CAT-REACH
**Verification:** Semua record 1..N dapat dicapai, rentang dan reset filter benar.

---
**Id:** R-ROW-ACTIONS

**Symptom:** Aksi berulang memerlukan ruang horizontal dan mungkin tersembunyi

### Chain
---
**Cause:** Kolom Aksi memiliki tiga tombol teks dengan padding; tabel dibungkus overflow-x-auto.

**Status:** observed

**Evidence:** business-submenus.tsx:1338–1339,1411–1443; style.css:634.

**Falsify:** Ukur width/scrollWidth dan bounding boxes ketika sidebar terbuka.

---
**Cause:** Paradigma baca/ubah/arsip belum dipisahkan berdasarkan frekuensi.

**Status:** hypothesis

**Evidence:** Tiga aksi diberikan ruang yang mirip; belum ada telemetry frekuensi.

**Falsify:** Uji dua tugas scan dan mutation dengan pengguna; bandingkan direct action vs contextual menu.

### Decision Ids
- D-CAT-GRID
- D-CAT-ACTIONS
**Verification:** Ukur jumlah baris terlihat, akses kontrol, dan perbandingan angka pada container berbeda.

---
**Id:** R-FILTER-TYPE

**Symptom:** Tipe kombinasi tidak dapat dipilih secara eksplisit

### Chain
---
**Cause:** Filter hanya all/goods/service, sedangkan input dan parser menyediakan hybrid.

**Status:** observed

**Evidence:** business-submenus.tsx:1015,1034,1088–1089,1303–1307; catalog-io.ts:10,181–184.

**Falsify:** Periksa filter UI aktual dan tipe data yang diterima.

### Decision Ids
- D-CAT-REACH
- D-CAT-SORT
**Verification:** Filter Kombinasi dan kondisi non-stok/restricted benar tanpa menganggapnya nol.

---
**Id:** R-EXPORT-SCOPE

**Symptom:** File ekspor berpotensi berbeda dengan hasil pencarian/filter pengguna

### Chain
---
**Cause:** Export memakai sourceList, bukan filtered/selected, sementara label menu hanya format.

**Status:** observed

**Evidence:** business-submenus.tsx:1086–1093,1165–1184.

**Falsify:** Bandingkan record dalam file dengan hasil filter dan label cakupan.

---
**Cause:** Pengguna bisa mengira ekspor mengikuti tabel yang terlihat.

**Status:** hypothesis

**Evidence:** Cakupan tidak disebut pada label yang terlihat; belum ada uji pengguna.

**Falsify:** Uji pemahaman cakupan sebelum mengunduh.

### Decision Ids
- D-CAT-EXPORT
**Verification:** Cakupan diberitahukan dan jumlah record file cocok dengan pilihan.

---
**Id:** R-NUMERIC-IMPORT

**Symptom:** Harga kosong/teks diterima sebagai Rp0

### Chain
---
**Cause:** Regex menghapus semua huruf lalu Number('') bernilai 0; hanya finite dan >=0 diperiksa.

**Status:** observed

**Evidence:** catalog-io.ts:188–191; run:artifacts/catalog-parser-reproduction.json.

**Falsify:** Jalankan fungsi parseCatalogFile terhadap blank, abc, dan zero eksplisit.

### Decision Ids
- D-CAT-IMPORT-VALIDATE
**Verification:** Blank/abc invalid, zero eksplisit diperlakukan sesuai kontrak, harga tidak berubah sebelum persetujuan.

---
**Id:** R-ROW-IDENTITY

**Symptom:** Koreksi baris invalid tidak memiliki provenance utuh

### Chain
---
**Cause:** Nomor row dihitung setelah filter baris kosong; raw biaya jasa/deskripsi tidak ada di CatalogImportRow, payload null pada invalid.

**Status:** observed

**Evidence:** catalog-io.ts:17–26,175–221,242–246; parser reproduction cases physical row identity dan invalid row raw fields.

**Falsify:** Gunakan CSV dengan blank row dan baris jasa invalid; periksa seluruh raw fields.

### Decision Ids
- D-CAT-IMPORT-VALIDATE
- D-CAT-IMPORT-RECOVERY
**Verification:** Preview dan file koreksi mempertahankan physical row identity dan enam field asal.

---
**Id:** R-COMMIT-OUTCOME

**Symptom:** Setelah partial import, pengguna tidak tahu record gagal yang harus diperbaiki

### Chain
---
**Cause:** Loop save menangkap error tanpa menyimpan row identity atau reason, hanya increment fail; step 3 menampilkan counter.

**Status:** observed

**Evidence:** business-submenus.tsx:1900–1916,1925–1942.

**Falsify:** Jalankan interaksi impor dengan satu response gagal dan periksa per-row result.

---
**Cause:** Retry seluruh file dapat membuat duplikasi bila success tidak dipisahkan.

**Status:** hypothesis

**Evidence:** Tidak terlihat per-row outcome; jaminan idempotensi server tidak diperiksa.

**Falsify:** Uji controlled partial success dan periksa kontrak retry sebelum mengizinkan write ulang.

### Decision Ids
- D-CAT-IMPORT-RECOVERY
**Verification:** Hasil sukses/gagal/unknown dapat diidentifikasi dan hanya kegagalan pasti layak retry.

---
**Id:** R-BULK-TARGET

**Symptom:** Risiko salah harga atau salah target dalam operasi massal

### Chain
---
**Cause:** Preview menampilkan jumlah target, bukan diff harga per item; konversi menggunakan Number(bulkPriceVal || 0).

**Status:** observed

**Evidence:** business-submenus.tsx:1671,1704,1711–1713,1754–1759.

**Falsify:** Uji blank, invalid, dan harga perubahan berbeda per target tanpa commit produksi.

---
**Cause:** selectedIds bertahan ketika filter/status berubah; loop mencari allItems dan ok++ meski cabang price tidak memiliki item.

**Status:** observed

**Evidence:** business-submenus.tsx:1296,1315,1351–1354,1749–1773.

**Falsify:** Uji selected ID hilang dan mixed archived/active dalam controlled state.

### Decision Ids
- D-CAT-BATCH
**Verification:** Bekukan target, preview payload dan laporkan hasil sebenarnya per item.

---
**Id:** R-PERSISTENCE

**Symptom:** Foto dan edit produk berpotensi disalahpahami sebagai perubahan global

### Chain
---
**Cause:** Foto disimpan lewat helper IndexedDB lokal; frontend menggunakan aksi pricing/archive yang terpisah.

**Status:** observed

**Evidence:** local-media-store.ts:22–26,123,191; business-submenus.tsx:1095–1133,1741–1746.

**Falsify:** Periksa UI label persistence dan coba browser/profil terpisah dengan data uji.

---
**Cause:** User mungkin berharap foto tersinkron, belum ada penelitian pengguna.

**Status:** hypothesis

**Evidence:** Foto lokal terpisah dari data penawaran; tidak ada bukti preferensi pengguna.

**Falsify:** Validasi pemahaman pengguna dan kontrak penyimpanan sebelum desain final.

### Decision Ids
- D-CAT-CONTRACT
**Verification:** Label menjelaskan storage lokal; tidak ada affordance edit tanpa kontrak.

### Findings
---
**Title:** Catalog slices records but has no page control in inspected component

**Classification:** defect

**Severity:** major

**Confidence:** observed

**Evidence:** business-submenus.tsx:1038–1039,1093,1370–1451; setPage declaration only in scoped component.

**Impact:** Records after first page may be unreachable.

**Fix:** Explicit reachability and page/reset controls or show-all based on actual performance.

**Test:** Browser 9+ controlled records; every record reachable.

---
**Title:** CSV blank and nonnumeric price accepted as zero

**Classification:** defect

**Severity:** major

**Confidence:** observed

**Evidence:** run:artifacts/catalog-parser-reproduction.json; actual parseCatalogFile execution with blank and abc.

**Impact:** User may import unintended Rp0 price.

**Fix:** Reject blank/non-numeric input before conversion; preserve explicit zero if contract permits.

**Test:** Repeat actual parser tests.

---
**Title:** Physical row provenance and complete raw fields lost

**Classification:** defect

**Severity:** major

**Confidence:** observed

**Evidence:** catalog-io.ts:17–26,202–221,242–246; actual parser artifact.

**Impact:** Correcting failed rows becomes inaccurate or lossy.

**Fix:** Keep physical row id and six raw fields.

**Test:** Blank row and invalid service row round-trip.

---
**Title:** Import and bulk result counters lack target-level outcome

**Classification:** risk

**Severity:** major

**Confidence:** observed

**Evidence:** business-submenus.tsx:1906–1916,1925–1942,1749–1780.

**Impact:** Cannot identify failed records reliably; retry may replay success.

**Fix:** Per-target outcome and safe retry boundary.

**Test:** Controlled failure/unknown outcome; no replay success.

---
**Title:** Bulk preview does not expose per-item diff

**Classification:** risk

**Severity:** major

**Confidence:** observed

**Evidence:** business-submenus.tsx:1711–1713,1754–1759.

**Impact:** Blank price or wrong target could be committed; actual browser behavior pending.

**Fix:** Validate input and preview exact target/diff.

**Test:** Controlled blank/invalid and hidden target.

---
**Title:** Combined type filter missing and export scope not labeled

**Classification:** defect

**Severity:** minor

**Confidence:** observed

**Evidence:** business-submenus.tsx:1034,1303–1307,1165–1184.

**Impact:** Combined records cannot be filtered explicitly; exported set may not match expectation.

**Fix:** Add supported combined type and explicit file scope.

**Test:** Filter hybrid and compare output counts.

### Source Probes
---
**Path:** web/app/business-submenus.tsx

**Symbol:** ProdukSubmenuView

### Scope
- 971
- 2107
**Sha256:** 781f96c3d5b1353f8d62b37ebc73a0f4f45e928fa43785c6950e48e5a397a7b0

### Signals
---
**Id:** page-unreachable-page

**Title:** Sliced collection without visible page setter use

**Path:** web/app/business-submenus.tsx

### Lines
- 1038
- 1093
**Evidence Status:** static_source_candidate

**Question:** Can users access records beyond the first slice? Check controls and other setters before declaring defect.

**Pattern:** pagination

---
**Id:** row-actions

**Title:** Multiple actions in table records

**Path:** web/app/business-submenus.tsx

### Lines
- 1418
- 1431
- 1441
- 1643
- 1644
- 1645
- 1767
- 1959
- 2005
- 2006
**Evidence Status:** static_source_candidate

**Question:** Do repeated text buttons consume column width? Compare direct common action + overflow; measure actual container.

**Pattern:** row-actions

---
**Id:** export-scope

**Title:** Export uses a source list while filtering exists

**Path:** web/app/business-submenus.tsx

### Lines
- 1170
- 1181
**Evidence Status:** static_source_candidate

**Question:** Is export scope explicitly all/status, filtered or selected? Verify label and counts.

**Pattern:** file-transfer

---
**Id:** selection-scope

**Title:** Selection state and status/filter transitions coexist

**Path:** web/app/business-submenus.tsx

### Lines
- 1272
- 1296
- 1315
- 1351
- 1354
- 1380
- 1381
- 1780
**Evidence Status:** static_source_candidate

**Question:** Are selected IDs from hidden rows retained deliberately? Check mixed status, permission and bulk target preview.

**Pattern:** batch-toolbar

---
**Id:** enum-coverage

**Title:** Hybrid/combined type exists

**Path:** web/app/business-submenus.tsx

### Lines
- 1015
- 1305
- 1306
- 1307
- 1519
- 1522
**Evidence Status:** static_source_candidate

**Question:** Do filter choices cover every supported type? Inspect exact enum and UI; do not invent category.

**Pattern:** sort-filter

---
**Id:** import-outcome

**Title:** Import progress aggregates counters

**Path:** web/app/business-submenus.tsx

### Lines
- 1011
- 1221
- 1769
- 1771
- 1903
- 1909
- 1911
- 1913
- 1929
- 1930
- 1935
**Evidence Status:** static_source_candidate

**Question:** Does commit result retain row identity, full raw fields and failure reason? Can failed-only retry avoid replaying success?

**Pattern:** import-recovery

---
**Id:** bulk-validation

**Title:** Bulk price input and conversion

**Path:** web/app/business-submenus.tsx

### Lines
- 999
- 1671
- 1704
- 1755
- 1756
- 1757
- 1758
- 1759
**Evidence Status:** static_source_candidate

**Question:** Does preview show per-item diff, invalid/empty values and exact targets before write? Validate contract without changing backend.

**Pattern:** batch-preview

---
**Id:** photo-persistence

**Title:** Photo identity and storage UI

**Path:** web/app/business-submenus.tsx

### Lines
- 1027
- 1388
- 1567
- 1687
- 1743
- 1744
**Evidence Status:** static_source_candidate

**Question:** Does photo persistence match the user's expectation? Verify local/shared scope and fallback before choosing photo-first design.

**Pattern:** visual-cards

**Note:** Static source observations, not runtime/visual claims. Human impact and root cause must be checked against evidence.

---
**Path:** web/app/lib/catalog-io.ts

**Symbol:** 

### Scope
- 1
- 247
**Sha256:** a9ea797ed4d2656100e48dfc6cd71e5e018472e1d8f71b73acfd23265eacc77b

### Signals
---
**Id:** enum-coverage

**Title:** Hybrid/combined type exists

**Path:** web/app/lib/catalog-io.ts

### Lines
- 10
- 30
- 32
- 33
- 34
- 38
**Evidence Status:** static_source_candidate

**Question:** Do filter choices cover every supported type? Inspect exact enum and UI; do not invent category.

**Pattern:** sort-filter

---
**Id:** numeric-normalization

**Title:** Numeric conversion after stripping nonnumeric characters

**Path:** web/app/lib/catalog-io.ts

### Lines
- 188
- 194
**Evidence Status:** static_source_candidate

**Question:** Do blank or nonnumeric prices become zero? Verify actual parser and accepted locale semantics.

**Pattern:** native-input

---
**Id:** row-provenance

**Title:** Header skipping and row filtering before indexing

**Path:** web/app/lib/catalog-io.ts

### Lines
- 166
- 244
- 245
- 246
**Evidence Status:** static_source_candidate

**Question:** Are source row numbers and header order preserved? Check full raw fields for correction.

**Pattern:** import-recovery

**Note:** Static source observations, not runtime/visual claims. Human impact and root cause must be checked against evidence.

