# Verification

**EXPORTED RUN RECORD — see actual gate statuses** · Run 2a358d8de396 · Revision 5

**Summary:** Audit baseline selesai menggunakan Chromium lokal, DOM, tangkapan layar dan inspeksi sumber. Hasil fail mencatat kondisi yang teramati pada UI saat ini. Strict review berlaku untuk rancangan. Implementasi dan QA rancangan menunggu approval.

### Checks
---
**Name:** Katalog desktop 1440 px

**Expected:** Katalog demo tampil sebagai tabel dan tindakan tersedia.

**Observed:** Aplikasi tampil dengan delapan baris, tabel 1094 px, dan tombol Detail, Ubah Harga, Arsipkan per baris.

**Status:** pass

**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/desktop.png

**Scope:** frontend

**Impact:** Bukti baseline komposisi desktop.

### Intent Ids
- I-CAT-ACCESS
### Finding Ids
_Not recorded._

**Artifact Sha256:** 63ca4dcf737ada8020ecff262ebec077af2a343fa0f48ec91302d5dcc5493e80

---
**Name:** Katalog 390 px

**Expected:** Harga per satuan dan aksi dapat dijangkau pada lebar sempit.

**Observed:** Tabel 901 px sementara dokumen 390 px. Tangkapan memperlihatkan harga terpotong di tepi daftar.

**Status:** fail

**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/catalog-390.png

**Scope:** frontend

**Impact:** Dasar mode ringkas dan tabel pembanding.

### Intent Ids
- I-CAT-ACCESS
### Finding Ids
- F-10949969f33b
**Artifact Sha256:** a979ee258c4223b46fa560099d721504484eedb9505c848e5261b789f4c4d0d3

---
**Name:** Katalog 768 px

**Expected:** Kontrol yang sering dipakai tetap dapat ditemukan.

**Observed:** Tangkapan awal memperlihatkan Detail, sedangkan tindakan berikutnya di luar bidang.

**Status:** fail

**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/catalog-768.png

**Scope:** frontend

**Impact:** Tindakan sempit membutuhkan menu berlabel. Lebar historis 1134 px masuk regresi.

### Intent Ids
- I-CAT-ACCESS
### Finding Ids
- F-1ff22e577ae3
- F-8f496afe2aa0
- F-b678dea5bc6c
**Artifact Sha256:** 6deef128ba5de49016c773640271ef1dfe457f250636ea0691d0286a44843ca5

---
**Name:** Keterjangkauan daftar

**Expected:** Katalog aktif menampilkan navigasi untuk semua 30 produk.

**Observed:** Terlihat delapan record. Tidak ada tombol navigasi halaman.

**Status:** fail

**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/cakupan.json

**Scope:** frontend

**Impact:** Pengguna perlu tahu nama produk untuk menjangkau record di luar daftar awal.

### Intent Ids
- I-CAT-ACCESS
### Finding Ids
- F-f870dbc6e73f
**Artifact Sha256:** 4ec31c74c02d9096e9d9877441d2b5ee58cd88fc54cc079eb98a07fd2e972a58

---
**Name:** Fokus dialog

**Expected:** Fokus masuk dialog, Tab tetap di dalam, Escape menutup pada keadaan aman.

**Observed:** Fokus masih di Tambah atau Impor. Tab menuju filter Aktif dan Escape menyisakan dialog Tambah.

**Status:** fail

**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/interaksi.json

**Scope:** frontend

**Impact:** Tugas input melalui keyboard dapat meninggalkan dialog.

### Intent Ids
- I-CAT-ACCESS
### Finding Ids
- F-ddb00d8c1397
**Artifact Sha256:** 94c5fe39db8e63aec4a7ef8f0a0727bc088fdea27d14db4f99695fd798756a1e

---
**Name:** Pratinjau impor CSV valid

**Expected:** Unggah sampel valid dan baca pratinjau tanpa commit.

**Observed:** Satu baris valid muncul, dengan tombol konfirmasi yang tidak ditekan.

**Status:** pass

**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/impor-preview.png

**Scope:** frontend

**Impact:** Membuktikan permukaan pratinjau yang dapat dipertahankan.

### Intent Ids
- I-CAT-TRANSFER
### Finding Ids
- F-9baef274573c
**Artifact Sha256:** e740d5f5518282adb495680b20431bf43a80f49515fb204059b95239624c4adb

---
**Name:** Pratinjau angka bermasalah

**Expected:** Harga kosong, abc dan nilai ambigu tidak siap diimpor.

**Observed:** Tiga input mendapat Valid dan tombol menawarkan impor tiga baris. Submit tidak dijalankan.

**Status:** fail

**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/impor-angka.json

**Scope:** frontend

**Impact:** Menetapkan prioritas validasi input dan bentuk pratinjau.

### Intent Ids
- I-CAT-TRANSFER
### Finding Ids
- F-48dbf6718239
**Artifact Sha256:** 463b6448e1ed9090c9d6953cdf498ca0f7368ac0ad84bc018e56a89f7c4fb97a

---
**Name:** Unduhan CSV setelah pencarian

**Expected:** Unduhan selaras dengan cakupan yang dibaca pengguna.

**Observed:** Satu hasil pencarian menghasilkan 30 baris CSV.

**Status:** fail

**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/cakupan.json

**Scope:** frontend

**Impact:** Scope ekspor perlu disebutkan sebelum unduh.

### Intent Ids
- I-CAT-TRANSFER
### Finding Ids
- F-71eb000565e8
**Artifact Sha256:** 4ec31c74c02d9096e9d9877441d2b5ee58cd88fc54cc079eb98a07fd2e972a58

---
**Name:** Pilihan batch setelah berpindah status

**Expected:** Tab Arsip kosong tidak menyimpan target aktif sebagai tindakan yang tersedia.

**Observed:** Bulk Edit (1) dan Batal Pilihan tetap terlihat. Tidak ada perubahan yang dijalankan.

**Status:** fail

**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/arsip-pilihan.png

**Scope:** frontend

**Impact:** Konfirmasi perlu memuat identitas dan status target.

### Intent Ids
- I-CAT-RECOVERY
### Finding Ids
- F-6cfe225d686a
**Artifact Sha256:** 111f1e92d602fa894b77b3e855ecdd306eb00d3ae199da2b4c8b9ca4c1a0c432

---
**Name:** Posisi baris dan nilai sumber

**Expected:** Parser mempertahankan indeks fisik dan seluruh enam nilai mentah.

**Observed:** Pemeriksaan sumber menemukan filter baris kosong sebelum penomoran dan subset raw fields.

**Status:** fail

**Artifact:** web/app/lib/catalog-io.ts

**Scope:** frontend

**Impact:** Spesifikasi parser dan audit hasil perlu mempertahankan provenance.

### Intent Ids
- I-CAT-TRANSFER
- I-CAT-RECOVERY
### Finding Ids
- F-326d3da5cf5b
**Artifact Sha256:** a9ea797ed4d2656100e48dfc6cd71e5e018472e1d8f71b73acfd23265eacc77b

---
**Name:** Hasil per target dan pratinjau batch

**Expected:** UI menampilkan nilai harga sebelum/selesai dan hasil per identitas.

**Observed:** Pada sumber, harga per item dihitung dalam loop commit. Impor dan batch menambah penghitung agregat.

**Status:** fail

**Artifact:** web/app/business-submenus.tsx

**Scope:** frontend

**Impact:** Hasil campuran dan koneksi putus memiliki risiko pengulangan yang tidak aman.

### Intent Ids
- I-CAT-RECOVERY
### Finding Ids
- F-16a886be2c10
- F-338d219f7320
**Artifact Sha256:** 781f96c3d5b1353f8d62b37ebc73a0f4f45e928fa43785c6950e48e5a397a7b0

---
**Name:** Filter tipe Kombinasi

**Expected:** Tipe Kombinasi bisa dipilih sebagai filter.

**Observed:** Sumber menyediakan semua tipe, Barang dan Jasa. Tipe Kombinasi tetap dapat muncul di data.

**Status:** fail

**Artifact:** web/app/business-submenus.tsx

**Scope:** frontend

**Impact:** Pemisahan katalog campuran belum tersedia.

### Intent Ids
- I-CAT-ACCESS
### Finding Ids
- F-e16d77420d6e
**Artifact Sha256:** 781f96c3d5b1353f8d62b37ebc73a0f4f45e928fa43785c6950e48e5a397a7b0

### Limitations
- Demo sintetis satu workspace dagang, peran pemilik, Chromium, lebar 390/768/1440 px. Belum ada pengujian tugas pemilik usaha, perangkat fisik, 1134 px, zoom atau seluruh tema.
- Preview file dan unduhan CSV diperiksa. Belum menjalankan create, ubah harga, arsip, pulihkan, commit impor, commit batch, XLSX runtime atau persistensi foto. Catatan kegagalan parsing lanjutan berasal dari inspeksi frontend.
- Cek rancangan mencakup izin dan nilai terbatas, variasi Barang/Jasa/Kombinasi, akses keyboard dan pembaca layar, retry dengan respons hilang, CSV/XLSX, dan lintas perangkat. Hasil aktual untuk rancangan belum tersedia.
