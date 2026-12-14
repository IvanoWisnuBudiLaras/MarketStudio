# Design Decisions

**EXPORTED RUN RECORD — see actual gate statuses** · Run 2a358d8de396 · Revision 5

### Decisions
---
**Id:** D-CAT-GRID

**Subject:** Paradigma dan komposisi katalog operasional

**Statement:** Gunakan tabel semantik saat semua kolom dan tindakan muat. Saat kontainer sempit gunakan daftar padat dengan nama dan harga per satuan utuh. Seluruh nilai tetap tersedia di Detail. Untuk tugas membandingkan margin, biaya dan stok, sediakan tabel baca yang dapat digulir secara eksplisit tanpa mengubah pilihan, filter, atau tindakan yang diizinkan.

**Rationale:** Membaca, membandingkan, dan mengubah harga merupakan pekerjaan utama yang berbeda dari browsing katalog publik. Menjaga data tetap sejajar tanpa mengorbankan identitas produk.

### Alternatives
- Kartu visual sebagai default semua mobile: ditolak karena perbandingan numerik bisa makin lambat.
- Spreadsheet bebas seperti Excel: ditolak untuk fase ini karena edit semua sel tidak didukung; seleksi/navigasi familiar dapat diadaptasi tanpa affordance palsu.
- Tabel horizontal scroll dengan tiga tombol aksi per baris: mempertahankan akses data tetapi menambah biaya navigasi berulang.
### Depends On
_Not recorded._

### Evidence
- docs/design-intelligence/catalog-2a358d8de396/evidence/desktop.json
- docs/design-intelligence/catalog-2a358d8de396/evidence/catalog-768.json
- docs/design-intelligence/catalog-2a358d8de396/evidence/catalog-390.json
### Tests
- Browser container sempit/lebar, sidebar expanded/collapsed: semua kolom inti/aksi dapat diakses dan dua produk dapat dibandingkan tanpa kehilangan nilai.
- Bandingkan jumlah baris terlihat dan langkah akses tindakan dengan layout saat ini menggunakan data uji yang sama.
---
**Id:** D-CAT-REACH

**Subject:** Keterjangkauan seluruh record dan cakupan filter

**Statement:** Gunakan PaginationBar yang sudah dipakai di Pembelian dan Penjualan. Tampilkan rentang serta total hasil. Delapan baris menjadi awal verifikasi kepadatan. Reset halaman saat status, tipe atau pencarian berubah. Clamp setelah data berubah. Sediakan filter Kombinasi dan bedakan katalog kosong dari hasil filter kosong. Pencarian dan pengurutan berlaku untuk seluruh hasil sebelum pagination.

**Rationale:** Record kesembilan tidak boleh tidak dapat dijangkau hanya karena UI tidak memiliki kontrol halaman. Filter harus mencakup tipe yang sudah didukung.

### Alternatives
- Tampilkan semua record: layak untuk daftar kecil, evaluasi performa daftar besar.
- Pagination terkontrol: layak untuk daftar besar; tidak memaksakan limit 8.
- Virtualisasi: hanya jika pengukuran menunjukkan kebutuhan; bukan ambang jumlah fiktif.
### Depends On
- D-CAT-GRID
### Evidence
- docs/design-intelligence/catalog-2a358d8de396/evidence/cakupan.json
- web/app/business-submenus.tsx:415
### Tests
- Dengan 9+ record uji, semua record dapat dicapai; setelah filter/search tidak ada halaman kosong yang menyesatkan.
- Filter Barang/Jasa/Kombinasi mengembalikan tipe tepat; reset filter dan keadaan kosong sesuai izin.
---
**Id:** D-CAT-ACTIONS

**Subject:** Hierarki CRUD dan penempatan tindakan

**Statement:** Tambah membuka dialog. Nama produk membuka detail. Harga tetap punya tindakan langsung pada ruang lebar dan menu berlabel pada ruang sempit. Dialog menempatkan fokus pada isi saat dibuka, menahan Tab saat modal aktif, dan mengembalikan fokus saat ditutup. Escape menutup ketika aman, dengan konfirmasi jika draf berubah.

**Rationale:** Tiga tombol panjang pada setiap row mempersempit area data. Pengelompokan menurunkan kebisingan tanpa menyembunyikan operasi utama atau mengarang CRUD yang belum didukung.

### Alternatives
- Semua aksi teks langsung: mudah ditemukan tetapi tidak skalabel di tabel sempit.
- Semua aksi hanya ikon/menu: ringkas tetapi aksi sering digunakan dapat menjadi sulit ditemukan.
### Depends On
- D-CAT-GRID
- D-CAT-REACH
### Evidence
- docs/design-intelligence/catalog-2a358d8de396/evidence/interaksi.json
- web/app/business-submenus.tsx:1054
### Tests
- Ubah harga, baca detail dan arsip/pulihkan dapat dicapai dengan keyboard dan touch; focus kembali ke trigger.
- Read-only tidak mendapat tindakan tulis; cancel tidak mengubah data; target produk jelas sebelum mutation.
---
**Id:** D-CAT-SORT

**Subject:** Sort dan filter operasional berdasarkan data yang tersedia

**Statement:** Urutkan nama dan harga pada seluruh hasil. Urutkan Margin dan Stok hanya jika sumber lengkap dan pengguna berhak membaca nilai. Nol, tidak berlaku, tanpa nilai, dan nilai dibatasi punya perlakuan berbeda. Jangan kategorikan stok menipis tanpa ambang yang disetujui. Filter Tanpa foto menjadi kandidat setelah uji tugas foto lokal, dengan cakupan perangkat yang eksplisit.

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

**Statement:** Ekspor menyebut status, filter dan jumlah sebelum unduhan. Pilih Hasil filter atau Semua di status ini. CSV/XLSX berada dalam satu pemilih format. Template tetap tersedia dari Impor. Pemilihan batch memiliki tujuan tersendiri.

**Rationale:** Export sourceList saat filter aktif dapat membuat file berbeda dari yang sedang dilihat. Template di menu ekspor mencampur dua tujuan.

### Alternatives
- Ekspor seluruh status tanpa pilihan: sederhana tetapi label wajib menyebut cakupan.
- Pisahkan tombol CSV dan XLSX di toolbar: tidak perlu jika keduanya variasi dari tujuan yang sama.
### Depends On
- D-CAT-REACH
### Evidence
- docs/design-intelligence/catalog-2a358d8de396/evidence/cakupan.json
- web/app/business-submenus.tsx:1170
### Tests
- Filter 3 dari 9 record uji, pilih cakupan hasil filter dan verifikasi file 3 record; cakupan seluruh status menghasilkan 9.
- CSV/XLSX mempertahankan header, nilai dan tipe yang sesuai; restricted tidak bocor.
---
**Id:** D-CAT-IMPORT-VALIDATE

**Subject:** Validasi impor dan integritas identitas baris

**Statement:** Periksa header sebelum membaca sel. Simpan nomor fisik dan enam nilai mentah. Terima angka digit rupiah sesuai kontrak yang ada serta sel numerik XLSX yang valid. Tandai harga kosong, teks dan pemisah ambigu. Minta koreksi di file dan unggah ulang. Pratinjau menampilkan nilai yang akan dikirim serta alasan tiap baris ditolak. Untuk baris invalid, tampilkan file, lembar pertama yang dibaca, nomor fisik, kolom dan alasan. Jelaskan jumlah baris yang dilewati sebelum konfirmasi. Jaga nilai nol eksplisit sesuai kontrak frontend yang sudah memakai batas minimum 0.

**Rationale:** Parser aktual mengubah kosong/abc menjadi 0 dan menomori ulang baris setelah baris kosong. Baris invalid kehilangan raw biaya jasa/deskripsi; koreksi dan pencocokan sumber menjadi tidak aman.

### Alternatives
- Tetap strip semua karakter selain angka: ditolak karena menerima data salah sebagai nol.
- Tolak file seluruhnya jika satu baris salah: aman tetapi membebani koreksi file besar.
- Preview edit terbatas atau unduh baris invalid lengkap: keduanya layak; pilih berdasarkan ukuran dan alur.
### Depends On
_Not recorded._

### Evidence
- docs/design-intelligence/catalog-2a358d8de396/evidence/impor-angka.json
- web/app/lib/catalog-io.ts:188
### Tests
- CSV harga kosong/abc ditolak dengan pesan koreksi, bukan dianggap 0; zero eksplisit mengikuti kontrak.
- File dengan baris kosong mempertahankan nomor fisik; invalid row dapat dikoreksi tanpa kehilangan 6 field asal.
- Uji header tidak sesuai dan format lokal yang didukung; tidak melakukan write sebelum preview valid.
---
**Id:** D-CAT-IMPORT-RECOVERY

**Subject:** Pemulihan per baris dan hasil proses impor

**Statement:** Simpan hasil tiap baris selama wizard aktif. Tampilkan Tersimpan, Ditolak dan Belum terkonfirmasi. Cadangkan baris yang ditolak dengan enam kolom template, serta laporan terpisah dengan nomor dan alasan. Respons yang hilang masuk Belum terkonfirmasi dan dikeluarkan dari berkas siap impor ulang. Jika daftar katalog tidak dapat memastikan hasil memakai identitas otoritatif, tampilkan status itu sampai operator memeriksa secara manual. Tidak menjanjikan proses lanjut saat wizard atau tab ditutup.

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

**Statement:** Simpan pilihan antar halaman dalam hasil yang sama. Bersihkan pilihan saat filter atau status berubah dan umumkan alasannya. Bekukan ID, nama, status dan perubahan pada langkah konfirmasi. Terapkan aksi yang berlaku bagi seluruh target. Laporkan hasil masing-masing target dan konfirmasi tindakan destruktif yang didukung. Harga kosong atau bukan angka gagal. Pratinjau per item memakai formula, pembulatan dan batas yang sama dengan eksekusi. Target hilang atau berubah setelah pratinjau meminta konfirmasi baru. Hasil tanpa konfirmasi tetap terpisah dari target yang dipastikan ditolak.

**Rationale:** Bulk flow saat ini hanya menampilkan jumlah target; input kosong dapat menjadi nol, selectedIds dapat bertahan lintas status, dan ok++ terjadi setelah cabang price tanpa item. Potensi perubahan yang tidak dimaksudkan harus dicegah.

### Alternatives
- Konfirmasi jumlah saja: ringkas tetapi tidak cukup untuk perubahan harga massal.
- Inline editable grid: baik untuk individual edits; belum cocok untuk semua mutasi atau kontrak terbatas.
- Diff ringkas dengan detail expand: memungkinkan konfirmasi yang akurat tanpa modal terlalu panjang.
### Depends On
- D-CAT-ACTIONS
- D-CAT-REACH
### Evidence
- docs/design-intelligence/catalog-2a358d8de396/evidence/cakupan.json
- web/app/business-submenus.tsx:1743
### Tests
- Input kosong/non-finite tidak mengaktifkan commit; nilai negatif/zero divalidasi sesuai kontrak.
- Pilih record, ubah filter/status, lihat target jelas; item yang hilang tidak dihitung sukses.
- Preview per item sama dengan payload aktual; kegagalan parsial tidak mengulang perubahan sukses.
---
**Id:** D-CAT-CONTRACT

**Subject:** Batas edit dan foto sesuai kontrak frontend

**Statement:** Teruskan Tambah, Detail, Ubah harga, Arsipkan, Pulihkan dan foto sebagaimana di UI. Tampilkan batas foto lokal. Edit nama/satuan/deskripsi dan hapus permanen berada di luar kontrak frontend yang diperiksa. Pertahankan data costing otoritatif serta pembatasan akses.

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

**Status:** resolved

**Resolution:** Pisahkan nol eksplisit dari kosong dan nilai berformat ambigu. Pertahankan batas nilai yang diekspos oleh kontrak frontend dan masukkan verifikasi sebagai acceptance sebelum mengubah validator.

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

**Status:** resolved

**Resolution:** Kebutuhan dicatat di backlog produk. Desain ini mengandalkan affordance yang ada dan tidak membuka edit nama, satuan atau deskripsi.

**Impact:** Full CRUD cannot be promised in current scope.

**Test:** Inspect approved API-facing contract before implementation.

