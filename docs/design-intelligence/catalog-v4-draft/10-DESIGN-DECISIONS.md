# Design Decisions

**DRAFT — not strict approved, not implemented** · Run 2a358d8de396 · Revision 4

### Decisions
---
**Id:** D-CAT-GRID

**Subject:** Paradigma dan komposisi katalog operasional

**Statement:** Gunakan workspace tabel operasional sebagai default. Pada ruang sempit, gunakan compact record list dengan kolom/nilai inti yang tetap dapat dibandingkan; kartu visual hanya mode opsional jika tugas foto benar-benar relevan. Ukur lebar container aktual, bukan hanya viewport. Tidak membuat spreadsheet editable untuk nilai yang tidak memiliki kontrak tulis.

**Rationale:** Membaca, membandingkan, dan mengubah harga merupakan pekerjaan utama yang berbeda dari browsing katalog publik. Menjaga data tetap sejajar tanpa mengorbankan identitas produk.

### Alternatives
- Kartu visual sebagai default semua mobile: ditolak karena perbandingan numerik bisa makin lambat.
- Spreadsheet bebas seperti Excel: ditolak untuk fase ini karena edit semua sel tidak didukung; seleksi/navigasi familiar dapat diadaptasi tanpa affordance palsu.
- Tabel horizontal scroll dengan tiga tombol aksi per baris: mempertahankan akses data tetapi menambah biaya navigasi berulang.
### Depends On
_Not recorded._

### Evidence
- web/app/business-submenus.tsx:1338–1451, header data dan tiga aksi per baris.
- Snapshot referensi Carbon data table, run 08290bd3e7e5; tidak membuktikan preferensi lokal.
### Tests
- Browser container sempit/lebar, sidebar expanded/collapsed: semua kolom inti/aksi dapat diakses dan dua produk dapat dibandingkan tanpa kehilangan nilai.
- Bandingkan jumlah baris terlihat dan langkah akses tindakan dengan layout saat ini menggunakan data uji yang sama.
---
**Id:** D-CAT-REACH

**Subject:** Keterjangkauan seluruh record dan cakupan filter

**Statement:** Hapus pembatasan diam-diam delapan record. Default tampilkan semua jika ringan; jika pagination diperlukan, gunakan kontrol eksplisit jumlah/rentang, navigasi, ukuran halaman sesuai pengukuran, serta reset/clamp setelah filter berubah. Tambahkan Kombinasi; bedakan katalog kosong, hasil filter kosong dan akses terbatas.

**Rationale:** Record kesembilan tidak boleh tidak dapat dijangkau hanya karena UI tidak memiliki kontrol halaman. Filter harus mencakup tipe yang sudah didukung.

### Alternatives
- Tampilkan semua record: layak untuk daftar kecil, evaluasi performa daftar besar.
- Pagination terkontrol: layak untuk daftar besar; tidak memaksakan limit 8.
- Virtualisasi: hanya jika pengukuran menunjukkan kebutuhan; bukan ambang jumlah fiktif.
### Depends On
- D-CAT-GRID
### Evidence
- web/app/business-submenus.tsx:1034–1039,1086–1093,1303–1336,1370–1451; tidak ada pemanggilan setPage dalam ProdukSubmenuView.
- Tipe hybrid didukung pada 1015 dan catalog-io.ts:10,30–34,181–184.
### Tests
- Dengan 9+ record uji, semua record dapat dicapai; setelah filter/search tidak ada halaman kosong yang menyesatkan.
- Filter Barang/Jasa/Kombinasi mengembalikan tipe tepat; reset filter dan keadaan kosong sesuai izin.
---
**Id:** D-CAT-ACTIONS

**Subject:** Hierarki CRUD dan penempatan tindakan

**Statement:** Pertahankan form Tambah yang kontekstual; jangan pindahkan menjadi form permanen di samping tabel. Jadikan identitas produk sebagai akses detail yang eksplisit; tindakan rutin seperti Ubah Harga tetap cepat diakses, Arsip/Pulihkan dan opsi sekunder dikelompokkan dalam menu berlabel. Selection bar hanya saat ada pilihan. Gunakan pola dialog/drawer sesuai kebutuhan membaca konteks.

**Rationale:** Tiga tombol panjang pada setiap row mempersempit area data. Pengelompokan menurunkan kebisingan tanpa menyembunyikan operasi utama atau mengarang CRUD yang belum didukung.

### Alternatives
- Semua aksi teks langsung: mudah ditemukan tetapi tidak skalabel di tabel sempit.
- Semua aksi hanya ikon/menu: ringkas tetapi aksi sering digunakan dapat menjadi sulit ditemukan.
### Depends On
- D-CAT-GRID
- D-CAT-REACH
### Evidence
- web/app/business-submenus.tsx:1212–1248,1251–1277,1411–1443,1453–1462; modal create dan tiga aksi row sudah ada.
### Tests
- Ubah harga, baca detail dan arsip/pulihkan dapat dicapai dengan keyboard dan touch; focus kembali ke trigger.
- Read-only tidak mendapat tindakan tulis; cancel tidak mengubah data; target produk jelas sebelum mutation.
---
**Id:** D-CAT-SORT

**Subject:** Sort dan filter operasional berdasarkan data yang tersedia

**Statement:** Sediakan sort Nama, Harga, Margin dan Stok ketika data diizinkan; gunakan null/restricted/non-stock sebagai state berbeda dari nol. Toolbar menampilkan search, status, filter tipe dan filter tambahan hanya jika aktif. Jangan menetapkan batas stok menipis tanpa nilai kontrak/aturan pengguna.

**Rationale:** Pengguna perlu menemukan dan membandingkan record, tetapi filter tambahan tidak boleh memenuhi toolbar atau memalsukan kondisi stok.

### Alternatives
- Semua filter sebagai chip permanen: cepat tetapi crowded dan sulit diperluas.
- Filter menu dengan indikator aktif: menjaga ruang; perlu label dan reset yang jelas.
### Depends On
- D-CAT-REACH
### Evidence
- web/app/business-submenus.tsx:1086–1093,1282–1336,1398–1409; filter saat ini terbatas, cost dan stok bisa restricted.
### Tests
- Sort angka numerik, bukan string rupiah; null/restricted tetap terpisah dan tidak bocor.
- Filter status/type/search dapat digabung dan direset; non-stok tidak dianggap stok 0.
---
**Id:** D-CAT-EXPORT

**Subject:** Cakupan ekspor dan pengelompokan format

**Statement:** Pertahankan satu entry Impor dan satu entry Ekspor. Format CSV/XLSX dipilih dalam konteks tindakan. Template berada di flow Impor. Ekspor harus menyatakan cakupan sebelum download: seluruh status aktif, hasil filter, atau pilihan jika didukung. Default hasil filter hanya jika label eksplisit; pengguna dapat memilih cakupan lain.

**Rationale:** Export sourceList saat filter aktif dapat membuat file berbeda dari yang sedang dilihat. Template di menu ekspor mencampur dua tujuan.

### Alternatives
- Ekspor seluruh status tanpa pilihan: sederhana tetapi label wajib menyebut cakupan.
- Pisahkan tombol CSV dan XLSX di toolbar: tidak perlu jika keduanya variasi dari tujuan yang sama.
### Depends On
- D-CAT-REACH
### Evidence
- web/app/business-submenus.tsx:1165–1207,1826–1840; ekspor memakai sourceList, template juga muncul di menu Ekspor.
### Tests
- Filter 3 dari 9 record uji, pilih cakupan hasil filter dan verifikasi file 3 record; cakupan seluruh status menghasilkan 9.
- CSV/XLSX mempertahankan header, nilai dan tipe yang sesuai; restricted tidak bocor.
---
**Id:** D-CAT-IMPORT-VALIDATE

**Subject:** Validasi impor dan integritas identitas baris

**Statement:** Simpan raw cells lengkap, nomor baris fisik sebelum menyaring baris kosong, mapping header yang jelas, dan hasil validasi terpisah. Tolak input harga kosong/teks nonnumerik; angka nol eksplisit hanya jika kontrak mengizinkannya. Jangan menebak format angka ambigu. Preview dapat menunjukkan dan mengoreksi baris invalid sebelum kirim.

**Rationale:** Parser aktual mengubah kosong/abc menjadi 0 dan menomori ulang baris setelah baris kosong. Baris invalid kehilangan raw biaya jasa/deskripsi; koreksi dan pencocokan sumber menjadi tidak aman.

### Alternatives
- Tetap strip semua karakter selain angka: ditolak karena menerima data salah sebagai nol.
- Tolak file seluruhnya jika satu baris salah: aman tetapi membebani koreksi file besar.
- Preview edit terbatas atau unduh baris invalid lengkap: keduanya layak; pilih berdasarkan ukuran dan alur.
### Depends On
_Not recorded._

### Evidence
- web/app/lib/catalog-io.ts:17–28,175–221,242–246.
- run:artifacts/catalog-parser-reproduction.json — eksekusi fungsi CSV aktual: kosong dan abc valid dengan unit_price_idr=0; baris fisik 4 diberi nomor 3; raw biaya/deskripsi tidak disimpan untuk baris invalid.
### Tests
- CSV harga kosong/abc ditolak dengan pesan koreksi, bukan dianggap 0; zero eksplisit mengikuti kontrak.
- File dengan baris kosong mempertahankan nomor fisik; invalid row dapat dikoreksi tanpa kehilangan 6 field asal.
- Uji header tidak sesuai dan format lokal yang didukung; tidak melakukan write sebelum preview valid.
---
**Id:** D-CAT-IMPORT-RECOVERY

**Subject:** Pemulihan per baris dan hasil proses impor

**Statement:** Pisahkan invalid-before-submit, pending, success, failed dan outcome-unknown per row. Simpan identitas/nomor asli, payload/raw fields, alasan error yang aman, dan status. Tampilkan hasil per baris, unduh baris gagal lengkap, dan retry hanya kegagalan yang pasti belum tersimpan. Outcome tidak pasti harus direkonsiliasi dengan daftar aktual sebelum retry.

**Rationale:** Menghitung ok/fail saja membuat pengguna tidak tahu baris mana yang perlu diperbaiki dan dapat mengulang baris sukses. Jangan menjanjikan deduplikasi server yang belum ada.

### Alternatives
- Hanya unduh invalid dari preview: tidak menyelesaikan kegagalan saat save.
- Retry semua baris: ditolak karena dapat menggandakan data.
- Hentikan di kegagalan pertama: mengurangi partial commit tetapi tidak menghapus risiko proses terputus.
### Depends On
- D-CAT-IMPORT-VALIDATE
### Evidence
- web/app/business-submenus.tsx:1854–1942; catch hanya fail++, hasil step 3 hanya counter.
- web/app/lib/catalog-io.ts:17–26,202–221; raw fields belum lengkap.
### Tests
- Dalam pengujian controlled save, satu valid berhasil, satu gagal saat save, satu invalid: hasil menunjukkan identitas dan alasan masing-masing.
- Download failed-only tidak memuat success; ambiguous commit tidak otomatis retry; reload data dan rekonsiliasi.
---
**Id:** D-CAT-BATCH

**Subject:** Target dan pratinjau perubahan massal yang aman

**Statement:** Selection state harus memiliki cakupan yang terlihat. Saat status/filter berubah, pilih kebijakan clear atau pertahankan dengan jumlah hidden yang jelas; bekukan snapshot target saat konfirmasi. Hanya tampilkan aksi yang cocok dengan seluruh target atau nyatakan subset dengan persetujuan. Validasi finite/blank; tampilkan per produk harga lama → baru, alasan dan efek sebelum submit. Hasil per item, tidak menghitung sukses jika operasi tidak dijalankan.

**Rationale:** Bulk flow saat ini hanya menampilkan jumlah target; input kosong dapat menjadi nol, selectedIds dapat bertahan lintas status, dan ok++ terjadi setelah cabang price tanpa item. Potensi perubahan yang tidak dimaksudkan harus dicegah.

### Alternatives
- Konfirmasi jumlah saja: ringkas tetapi tidak cukup untuk perubahan harga massal.
- Inline editable grid: baik untuk individual edits; belum cocok untuk semua mutasi atau kontrak terbatas.
- Diff ringkas dengan detail expand: memungkinkan konfirmasi yang akurat tanpa modal terlalu panjang.
### Depends On
- D-CAT-ACTIONS
- D-CAT-REACH
### Evidence
- web/app/business-submenus.tsx:1251–1277,1296,1315,1348–1355,1641–1706,1711–1713,1749–1780; perubahan memakai Number(bulkPriceVal || 0).
### Tests
- Input kosong/non-finite tidak mengaktifkan commit; nilai negatif/zero divalidasi sesuai kontrak.
- Pilih record, ubah filter/status, lihat target jelas; item yang hilang tidak dihitung sukses.
- Preview per item sama dengan payload aktual; kegagalan parsial tidak mengulang perubahan sukses.
---
**Id:** D-CAT-CONTRACT

**Subject:** Batas edit dan foto sesuai kontrak frontend

**Statement:** Pertahankan create/read/pricing/archive/restore sesuai affordance yang sudah ada. Nama/satuan/deskripsi edit penuh tetap kebutuhan yang dicatat, bukan aksi palsu; konfirmasi kontrak aktual sebelum implementasi. Foto yang disimpan lokal diberi keterangan cakupan perangkat dan fallback; jangan mengklaim sinkronisasi atau publikasi otomatis.

**Rationale:** Kebutuhan CRUD tetap penting, tetapi pengalaman yang menjanjikan perubahan tanpa persistence mengurangi kepercayaan. Foto lokal tidak setara katalog tersinkron.

### Alternatives
- Edit lokal untuk nama/satuan/deskripsi: ditolak karena bisa berbeda dari data laporan.
- Tampilkan kontrol edit penuh disabled permanen: ditolak kecuali ada manfaat penjelasan yang jelas.
- Tunda tindakan yang tidak didukung sambil menyediakan detail read-only dan aksi nyata.
### Depends On
- D-CAT-ACTIONS
### Evidence
- web/app/business-submenus.tsx:1095–1133,1024–1031,1741–1746; frontend save pricing/archive dan media lokal.
- web/app/lib/local-media-store.ts:22–26,123,191; IndexedDB.
- Audit V2 melaporkan endpoint edit penuh belum ada; kontrak server tidak diaudit ulang pada pekerjaan ini.
### Tests
- Read-only/detail dan pricing/archive/restore sesuai izin dan kontrak aktual; reload mengembalikan keadaan yang benar.
- Foto lokal diberi batas cakupan yang jelas; missing photo tidak menghalangi pembacaan data; jangan klaim sinkronisasi.
### Intent
---
**Id:** I-CAT-ACCESS

**Experience:** Every relevant record can be found, compared and acted on within actual available space.

### Decision Ids
- D-CAT-GRID
- D-CAT-REACH
- D-CAT-ACTIONS
- D-CAT-SORT
**Acceptance:** 9+ fixture records reachable, hybrid filter works, no hidden essential action, compare numerical values across container states.

---
**Id:** I-CAT-TRANSFER

**Experience:** Transfer scope and input provenance are explicit, invalid input cannot become an unintended zero.

### Decision Ids
- D-CAT-EXPORT
- D-CAT-IMPORT-VALIDATE
**Acceptance:** Scoped CSV/XLSX record count matches label; blank/abc rejected; physical row identity and all six raw fields preserved.

---
**Id:** I-CAT-RECOVERY

**Experience:** User can identify every import/bulk outcome and recover without replaying success.

### Decision Ids
- D-CAT-IMPORT-RECOVERY
- D-CAT-BATCH
**Acceptance:** Controlled partial failure and uncertain result show per-row/target state, validation and exact retry boundary.

---
**Id:** I-CAT-HONEST

**Experience:** Only actual supported mutations and persistence claims are presented.

### Decision Ids
- D-CAT-CONTRACT
**Acceptance:** Permission checks, no unsupported full edit or false sync, explicit local photo scope.

### Ambiguities
---
**Topic:** Default mobile paradigm

**Status:** assumption

**Resolution:** Compact list or adaptive table for operational comparison; cards optional only if task evidence supports.

**Impact:** Visual browse may be less convenient if most mobile users prioritize photos.

**Test:** Task comparison in actual browser and owner feedback.

---
**Topic:** Explicit zero price and locale parsing

**Status:** assumption

**Resolution:** Do not infer zero from blank/text; explicit zero only if approved contract allows; verify accepted IDR formats.

**Impact:** Incorrect validation may reject legitimate free item or accept corrupted number.

**Test:** Review existing API-facing validation and run parser regression.

---
**Topic:** Retry after unknown commit

**Status:** resolved

**Resolution:** No automatic retry on unknown; reconcile with actual data before deciding.

**Impact:** May require manual correction where no idempotency support.

**Test:** Controlled interrupted save and reload.

---
**Topic:** Katalog full edit

**Status:** assumption

**Resolution:** Keep requirement deferred until existing contract is confirmed; no fake UI.

**Impact:** Full CRUD cannot be promised in current scope.

**Test:** Inspect approved API-facing contract before implementation.

