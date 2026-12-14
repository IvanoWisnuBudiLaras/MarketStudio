# Strict Review

**EXPORTED RUN RECORD — see actual gate statuses** · Run 2a358d8de396 · Revision 5

**Verdict:** pass

**Summary:** Rancangan lulus strict review sebagai rencana audit. Revisi 5 menyelaraskan pemilihan, pemulihan dan akses pembanding. Setiap temuan material punya disposisi dan acceptance. Kontrak frontend dipakai sebagai batas. Uji pengguna, pengujian mutasi dan pemeriksaan UI rancangan tetap menjadi syarat verifikasi implementasi.

### Findings
_Not recorded._

**Intent Review:** Uji rival tabel horizontal, kartu foto dan spreadsheet. Daftar adaptif mempertahankan akses cepat di kontainer sempit. Mode Bandingkan mempertahankan kerja numerik. Risiko utama berpindah dari kepadatan ke penemuan aksi, scope file, dan ketepatan target, sehingga setiap keadaan punya tes. Klaim preferensi perangkat dan frekuensi tetap hipotesis.

### Assessments
---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/cakupan.json

**Evidence:** Aktif (30), delapan baris dan tanpa tombol halaman.

**Challenge:** Pagination masih bisa membuat hasil terakhir tak terjangkau setelah arsip.

**Alternative:** Tampilkan semua baris untuk katalog kecil.

**Reason:** Pemisahan daftar kosong dan pencarian kosong harus menghasilkan tindakan yang berbeda. Komponen punya navigasi eksplisit. Reset/clamp menjaga halaman valid saat jumlah berubah.

**Test:** Mulai halaman terakhir, ubah filter dan coba jangkau item ke-9 tanpa pencarian.

**Id:** dimension:human_workflow

**Verdict:** accept

**Artifact Sha256:** 4ec31c74c02d9096e9d9877441d2b5ee58cd88fc54cc079eb98a07fd2e972a58

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/catalog-390.json

**Evidence:** Pada 390 px dokumen selebar 390 px dan tabel selebar 901 px. Pada desktop tabel 1094 px.

**Challenge:** Daftar ringkas dapat memperlambat perbandingan dua margin non-berdekatan.

**Alternative:** Tabel horizontal dengan kolom identitas tetap terlihat.

**Reason:** Tabel mempertahankan perbandingan kolom. Daftar sempit mempertahankan tindakan pada satu record. Daftar mempertahankan harga utuh dan akses detail, dengan tabel pembanding pada query yang sama.

**Test:** Bandingkan harga dan margin dua produk pada 390 dan 768 px. Ukur clipping, pencarian dan perpindahan mode.

**Id:** dimension:paradigm_reference

**Verdict:** accept

**Artifact Sha256:** c9f4bf01b3ceaa25210a936140f21123e6895a2de32878590471c198f926c174

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/catalog-390.json

**Evidence:** Pada 390 px dokumen selebar 390 px dan tabel selebar 901 px. Pada desktop tabel 1094 px.

**Challenge:** Daftar ringkas dapat memperlambat perbandingan dua margin non-berdekatan.

**Alternative:** Tabel horizontal dengan kolom identitas tetap terlihat.

**Reason:** Judul, toolbar dan data membentuk satu hierarki. Ukur area sebelum baris pertama selain lebar. Daftar mempertahankan harga utuh dan akses detail, dengan tabel pembanding pada query yang sama.

**Test:** Bandingkan harga dan margin dua produk pada 390 dan 768 px. Ukur clipping, pencarian dan perpindahan mode.

**Id:** dimension:composition

**Verdict:** accept

**Artifact Sha256:** c9f4bf01b3ceaa25210a936140f21123e6895a2de32878590471c198f926c174

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/cakupan.json

**Evidence:** Saat Arsip kosong, Bulk Edit (1) dan Batal Pilihan masih terlihat.

**Challenge:** Peralihan filter atau perubahan data dapat menyebabkan target tersembunyi atau selisih usang.

**Alternative:** Cakupan lintas filter dengan penghitung target tersembunyi.

**Reason:** Pemisahan aksi katalog, aksi per produk dan pilihan massal membuat cakupan terbaca. Pilihan bertahan lintas halaman dalam filter yang sama. Pindah konteks mengosongkan pilihan dan snapshot mengikat konfirmasi.

**Test:** Pilih dua dari halaman berbeda, ganti filter, lalu coba perubahan nilai dan target saat konfirmasi.

**Id:** dimension:interaction

**Verdict:** accept

**Artifact Sha256:** 4ec31c74c02d9096e9d9877441d2b5ee58cd88fc54cc079eb98a07fd2e972a58

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/catalog-390.json

**Evidence:** Pada 390 px dokumen selebar 390 px dan tabel selebar 901 px. Pada desktop tabel 1094 px.

**Challenge:** Daftar ringkas dapat memperlambat perbandingan dua margin non-berdekatan.

**Alternative:** Tabel horizontal dengan kolom identitas tetap terlihat.

**Reason:** Ambang layout mengikuti kontainer setelah chrome. 390 px dan 768 px sudah menunjukkan kebutuhan itu. Daftar mempertahankan harga utuh dan akses detail, dengan tabel pembanding pada query yang sama.

**Test:** Bandingkan harga dan margin dua produk pada 390 dan 768 px. Ukur clipping, pencarian dan perpindahan mode.

**Id:** dimension:responsive

**Verdict:** accept

**Artifact Sha256:** c9f4bf01b3ceaa25210a936140f21123e6895a2de32878590471c198f926c174

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/interaksi.json

**Evidence:** Fokus Tambah masih pada pemicu, Tab berpindah ke Aktif (30), Escape menyisakan dialog.

**Challenge:** Menu sekunder dapat menyembunyikan tindakan yang berulang. Dialog dapat memindahkan fokus ke latar.

**Alternative:** Semua tindakan sebagai tombol langsung dengan satu drawer yang tetap.

**Reason:** Fokus awal, Tab, Escape dan pengembalian fokus masuk kontrak interaksi. Harga tetap langsung saat muat, menu sempit berlabel, dialog terbuka sesuai tugas dan punya jalur pemulihan fokus.

**Test:** Ubah dua harga dengan keyboard, tutup dengan Escape lalu periksa posisi fokus.

**Id:** dimension:accessibility

**Verdict:** accept

**Artifact Sha256:** 94c5fe39db8e63aec4a7ef8f0a0727bc088fdea27d14db4f99695fd798756a1e

---
**Artifact:** web/app/business-submenus.tsx

**Evidence:** Pemanggilan pricing di 1102, archive/unarchive di 1123, foto memakai actorId/workspaceId di 1743.

**Challenge:** UI bisa memberi kesan semua atribut dapat ditulis atau foto tersedia lintas perangkat.

**Alternative:** Tambahkan editor atribut dan sinkronisasi foto.

**Reason:** PaginationBar dan tombol Astryx tersedia. Pecah komponen menurut tugas dan gunakan handler yang sudah ada. Label tindakan menyatakan operasi yang sudah terhubung. Batas perizinan dan penyimpanan foto terbaca.

**Test:** Baca detail dengan peran terbatas dan buka katalog dari profil browser kedua setelah memilih foto di lingkungan uji.

**Id:** dimension:feasibility

**Verdict:** accept

**Artifact Sha256:** 781f96c3d5b1353f8d62b37ebc73a0f4f45e928fa43785c6950e48e5a397a7b0

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/catalog-390.json

**Evidence:** Pada 390 px dokumen selebar 390 px dan tabel selebar 901 px. Pada desktop tabel 1094 px.

**Challenge:** Daftar ringkas dapat memperlambat perbandingan dua margin non-berdekatan.

**Alternative:** Tabel horizontal dengan kolom identitas tetap terlihat.

**Reason:** Uji keputusan pada keadaan katalog yang memicu perubahan tersebut. Daftar mempertahankan harga utuh dan akses detail, dengan tabel pembanding pada query yang sama.

**Test:** Browser container sempit/lebar, sidebar expanded/collapsed: semua kolom inti/aksi dapat diakses dan dua produk dapat dibandingkan tanpa kehilangan nilai. Bandingkan jumlah baris terlihat dan langkah akses tindakan dengan layout saat ini menggunakan data uji yang sama. Bandingkan harga dan margin dua produk pada 390 dan 768 px. Ukur clipping, pencarian dan perpindahan mode.

**Id:** decision:D-CAT-GRID

**Verdict:** accept

**Artifact Sha256:** c9f4bf01b3ceaa25210a936140f21123e6895a2de32878590471c198f926c174

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/cakupan.json

**Evidence:** Aktif (30), delapan baris dan tanpa tombol halaman.

**Challenge:** Pagination masih bisa membuat hasil terakhir tak terjangkau setelah arsip.

**Alternative:** Tampilkan semua baris untuk katalog kecil.

**Reason:** Uji keputusan pada keadaan katalog yang memicu perubahan tersebut. Komponen punya navigasi eksplisit. Reset/clamp menjaga halaman valid saat jumlah berubah.

**Test:** Dengan 9+ record uji, semua record dapat dicapai; setelah filter/search tidak ada halaman kosong yang menyesatkan. Filter Barang/Jasa/Kombinasi mengembalikan tipe tepat; reset filter dan keadaan kosong sesuai izin. Mulai halaman terakhir, ubah filter dan coba jangkau item ke-9 tanpa pencarian.

**Id:** decision:D-CAT-REACH

**Verdict:** accept

**Artifact Sha256:** 4ec31c74c02d9096e9d9877441d2b5ee58cd88fc54cc079eb98a07fd2e972a58

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/interaksi.json

**Evidence:** Fokus Tambah masih pada pemicu, Tab berpindah ke Aktif (30), Escape menyisakan dialog.

**Challenge:** Menu sekunder dapat menyembunyikan tindakan yang berulang. Dialog dapat memindahkan fokus ke latar.

**Alternative:** Semua tindakan sebagai tombol langsung dengan satu drawer yang tetap.

**Reason:** Uji keputusan pada keadaan katalog yang memicu perubahan tersebut. Harga tetap langsung saat muat, menu sempit berlabel, dialog terbuka sesuai tugas dan punya jalur pemulihan fokus.

**Test:** Ubah harga, baca detail dan arsip/pulihkan dapat dicapai dengan keyboard dan touch; focus kembali ke trigger. Read-only tidak mendapat tindakan tulis; cancel tidak mengubah data; target produk jelas sebelum mutation. Ubah dua harga dengan keyboard, tutup dengan Escape lalu periksa posisi fokus.

**Id:** decision:D-CAT-ACTIONS

**Verdict:** accept

**Artifact Sha256:** 94c5fe39db8e63aec4a7ef8f0a0727bc088fdea27d14db4f99695fd798756a1e

---
**Artifact:** web/app/business-submenus.tsx

**Evidence:** Filter goods/service diterapkan pada 1090. UI tipe pada sekitar 1310 hanya mengekspos dua tipe spesifik.

**Challenge:** Nilai biaya atau stok yang tidak berlaku dapat terlihat sebagai angka nol.

**Alternative:** Pertahankan urutan awal dan filter nama saja.

**Reason:** Uji keputusan pada keadaan katalog yang memicu perubahan tersebut. Tambahkan hanya urutan yang bermakna untuk nilai tersedia. Dukungan kategori Kombinasi mengikuti model UI yang ada.

**Test:** Sort angka numerik, bukan string rupiah; null/restricted tetap terpisah dan tidak bocor. Filter status/type/search dapat digabung dan direset; non-stok tidak dianggap stok 0. Urutkan fixture nilai null dan nol dengan peran terbatas dan pilih filter Kombinasi.

**Id:** decision:D-CAT-SORT

**Verdict:** accept

**Artifact Sha256:** 781f96c3d5b1353f8d62b37ebc73a0f4f45e928fa43785c6950e48e5a397a7b0

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/cakupan.json

**Evidence:** Pencarian memberi satu hasil dan CSV berisi 30 baris.

**Challenge:** Lingkup tersimpan pada popup bisa kedaluwarsa jika filter bergerak.

**Alternative:** Satu aksi unduh semua dengan label eksplisit.

**Reason:** Uji keputusan pada keadaan katalog yang memicu perubahan tersebut. Dua pilihan nama cakupan dan hitungan memberi kontrol pada tugas snapshot dan berbagi subset.

**Test:** Filter 3 dari 9 record uji, pilih cakupan hasil filter dan verifikasi file 3 record; cakupan seluruh status menghasilkan 9. CSV/XLSX mempertahankan header, nilai dan tipe yang sesuai; restricted tidak bocor. Ganti status atau pencarian, buka ekspor lagi, periksa hitungan dan isi CSV/XLSX.

**Id:** decision:D-CAT-EXPORT

**Verdict:** accept

**Artifact Sha256:** 4ec31c74c02d9096e9d9877441d2b5ee58cd88fc54cc079eb98a07fd2e972a58

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/impor-angka.json

**Evidence:** Harga kosong, abc dan 18.000 mendapat status Valid pada pratinjau.

**Challenge:** Pembaca dapat mengubah angka berformat lokal atau menunjuk baris yang salah.

**Alternative:** Terima hanya template terstandar dan tolak file secara keseluruhan saat salah.

**Reason:** Uji keputusan pada keadaan katalog yang memicu perubahan tersebut. Header dan nilai mentah diperiksa secara eksplisit. Pratinjau mengungkap nilai kirim dan membolehkan subset setelah konfirmasi.

**Test:** CSV harga kosong/abc ditolak dengan pesan koreksi, bukan dianggap 0; zero eksplisit mengikuti kontrak. File dengan baris kosong mempertahankan nomor fisik; invalid row dapat dikoreksi tanpa kehilangan 6 field asal. Uji header tidak sesuai dan format lokal yang didukung; tidak melakukan write sebelum preview valid. Masukkan header tertukar, baris kosong di tengah, harga 0, abc dan 18.000. Cocokkan row, pesan dan payload.

**Id:** decision:D-CAT-IMPORT-VALIDATE

**Verdict:** accept

**Artifact Sha256:** 463b6448e1ed9090c9d6953cdf498ca0f7368ac0ad84bc018e56a89f7c4fb97a

---
**Artifact:** web/app/business-submenus.tsx

**Evidence:** Pada 1904–1915 loop impor mengubah jumlah sukses/gagal tanpa merekam ID baris atau jenis kegagalan.

**Challenge:** Respons hilang setelah penyimpanan dapat mengakibatkan duplikasi saat pengulangan.

**Alternative:** Batalkan retry dari UI dan serahkan semua kegagalan kepada operator.

**Reason:** Uji keputusan pada keadaan katalog yang memicu perubahan tersebut. Pisahkan penolakan pasti dari hasil belum terkonfirmasi. Hanya penolakan pasti masuk file untuk dicoba lagi.

**Test:** Dalam pengujian controlled save, satu valid berhasil, satu gagal saat save, satu invalid: hasil menunjukkan identitas dan alasan masing-masing. Download failed-only tidak memuat success; ambiguous commit tidak otomatis retry; reload data dan rekonsiliasi. Simulasikan sukses, penolakan dan putus setelah kirim. Buktikan dua hasil terakhir masuk kategori berbeda.

**Id:** decision:D-CAT-IMPORT-RECOVERY

**Verdict:** accept

**Artifact Sha256:** 781f96c3d5b1353f8d62b37ebc73a0f4f45e928fa43785c6950e48e5a397a7b0

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/cakupan.json

**Evidence:** Saat Arsip kosong, Bulk Edit (1) dan Batal Pilihan masih terlihat.

**Challenge:** Peralihan filter atau perubahan data dapat menyebabkan target tersembunyi atau selisih usang.

**Alternative:** Cakupan lintas filter dengan penghitung target tersembunyi.

**Reason:** Uji keputusan pada keadaan katalog yang memicu perubahan tersebut. Pilihan bertahan lintas halaman dalam filter yang sama. Pindah konteks mengosongkan pilihan dan snapshot mengikat konfirmasi.

**Test:** Input kosong/non-finite tidak mengaktifkan commit; nilai negatif/zero divalidasi sesuai kontrak. Pilih record, ubah filter/status, lihat target jelas; item yang hilang tidak dihitung sukses. Preview per item sama dengan payload aktual; kegagalan parsial tidak mengulang perubahan sukses. Pilih dua dari halaman berbeda, ganti filter, lalu coba perubahan nilai dan target saat konfirmasi.

**Id:** decision:D-CAT-BATCH

**Verdict:** accept

**Artifact Sha256:** 4ec31c74c02d9096e9d9877441d2b5ee58cd88fc54cc079eb98a07fd2e972a58

---
**Artifact:** web/app/business-submenus.tsx

**Evidence:** Pemanggilan pricing di 1102, archive/unarchive di 1123, foto memakai actorId/workspaceId di 1743.

**Challenge:** UI bisa memberi kesan semua atribut dapat ditulis atau foto tersedia lintas perangkat.

**Alternative:** Tambahkan editor atribut dan sinkronisasi foto.

**Reason:** Uji keputusan pada keadaan katalog yang memicu perubahan tersebut. Label tindakan menyatakan operasi yang sudah terhubung. Batas perizinan dan penyimpanan foto terbaca.

**Test:** Read-only/detail dan pricing/archive/restore sesuai izin dan kontrak aktual; reload mengembalikan keadaan yang benar. Foto lokal diberi batas cakupan yang jelas; missing photo tidak menghalangi pembacaan data; jangan klaim sinkronisasi. Baca detail dengan peran terbatas dan buka katalog dari profil browser kedua setelah memilih foto di lingkungan uji.

**Id:** decision:D-CAT-CONTRACT

**Verdict:** accept

**Artifact Sha256:** 781f96c3d5b1353f8d62b37ebc73a0f4f45e928fa43785c6950e48e5a397a7b0

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/catalog-390.json

**Evidence:** Pada 390 px dokumen selebar 390 px dan tabel selebar 901 px. Pada desktop tabel 1094 px.

**Challenge:** Daftar ringkas dapat memperlambat perbandingan dua margin non-berdekatan.

**Alternative:** Tabel horizontal dengan kolom identitas tetap terlihat.

**Reason:** Mode daftar dan tabel berbagi filter, halaman dan identitas. Daftar mempertahankan harga utuh dan akses detail, dengan tabel pembanding pada query yang sama.

**Test:** Bandingkan harga dan margin dua produk pada 390 dan 768 px. Ukur clipping, pencarian dan perpindahan mode.

**Id:** capability:C-CAT-1

**Verdict:** accept

**Artifact Sha256:** c9f4bf01b3ceaa25210a936140f21123e6895a2de32878590471c198f926c174

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/cakupan.json

**Evidence:** Aktif (30), delapan baris dan tanpa tombol halaman.

**Challenge:** Pagination masih bisa membuat hasil terakhir tak terjangkau setelah arsip.

**Alternative:** Tampilkan semua baris untuk katalog kecil.

**Reason:** Urut dan filter dilakukan sebelum pagination. Komponen punya navigasi eksplisit. Reset/clamp menjaga halaman valid saat jumlah berubah.

**Test:** Mulai halaman terakhir, ubah filter dan coba jangkau item ke-9 tanpa pencarian.

**Id:** capability:C-CAT-2

**Verdict:** accept

**Artifact Sha256:** 4ec31c74c02d9096e9d9877441d2b5ee58cd88fc54cc079eb98a07fd2e972a58

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/interaksi.json

**Evidence:** Fokus Tambah masih pada pemicu, Tab berpindah ke Aktif (30), Escape menyisakan dialog.

**Challenge:** Menu sekunder dapat menyembunyikan tindakan yang berulang. Dialog dapat memindahkan fokus ke latar.

**Alternative:** Semua tindakan sebagai tombol langsung dengan satu drawer yang tetap.

**Reason:** Create/detail/pricing/archive/restore tetap dapat ditemukan melalui kontrol berlabel. Harga tetap langsung saat muat, menu sempit berlabel, dialog terbuka sesuai tugas dan punya jalur pemulihan fokus.

**Test:** Ubah dua harga dengan keyboard, tutup dengan Escape lalu periksa posisi fokus.

**Id:** capability:C-CAT-3

**Verdict:** accept

**Artifact Sha256:** 94c5fe39db8e63aec4a7ef8f0a0727bc088fdea27d14db4f99695fd798756a1e

---
**Artifact:** web/app/business-submenus.tsx

**Evidence:** Filter goods/service diterapkan pada 1090. UI tipe pada sekitar 1310 hanya mengekspos dua tipe spesifik.

**Challenge:** Nilai biaya atau stok yang tidak berlaku dapat terlihat sebagai angka nol.

**Alternative:** Pertahankan urutan awal dan filter nama saja.

**Reason:** Kombinasi berasal dari data yang sudah ada. Ambang stok dan nilai costing dibatasi kontrak. Tambahkan hanya urutan yang bermakna untuk nilai tersedia. Dukungan kategori Kombinasi mengikuti model UI yang ada.

**Test:** Urutkan fixture nilai null dan nol dengan peran terbatas dan pilih filter Kombinasi.

**Id:** capability:C-CAT-4

**Verdict:** accept

**Artifact Sha256:** 781f96c3d5b1353f8d62b37ebc73a0f4f45e928fa43785c6950e48e5a397a7b0

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/cakupan.json

**Evidence:** Pencarian memberi satu hasil dan CSV berisi 30 baris.

**Challenge:** Lingkup tersimpan pada popup bisa kedaluwarsa jika filter bergerak.

**Alternative:** Satu aksi unduh semua dengan label eksplisit.

**Reason:** Ekspor membawa count dan scope. Template ditempatkan pada impor. Dua pilihan nama cakupan dan hitungan memberi kontrol pada tugas snapshot dan berbagi subset.

**Test:** Ganti status atau pencarian, buka ekspor lagi, periksa hitungan dan isi CSV/XLSX.

**Id:** capability:C-CAT-5

**Verdict:** accept

**Artifact Sha256:** 4ec31c74c02d9096e9d9877441d2b5ee58cd88fc54cc079eb98a07fd2e972a58

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/impor-angka.json

**Evidence:** Harga kosong, abc dan 18.000 mendapat status Valid pada pratinjau.

**Challenge:** Pembaca dapat mengubah angka berformat lokal atau menunjuk baris yang salah.

**Alternative:** Terima hanya template terstandar dan tolak file secara keseluruhan saat salah.

**Reason:** Operator memeriksa nilai kirim dan baris sumber sebelum mengonfirmasi subset. Header dan nilai mentah diperiksa secara eksplisit. Pratinjau mengungkap nilai kirim dan membolehkan subset setelah konfirmasi.

**Test:** Masukkan header tertukar, baris kosong di tengah, harga 0, abc dan 18.000. Cocokkan row, pesan dan payload.

**Id:** capability:C-CAT-6

**Verdict:** accept

**Artifact Sha256:** 463b6448e1ed9090c9d6953cdf498ca0f7368ac0ad84bc018e56a89f7c4fb97a

---
**Artifact:** web/app/business-submenus.tsx

**Evidence:** Pada 1904–1915 loop impor mengubah jumlah sukses/gagal tanpa merekam ID baris atau jenis kegagalan.

**Challenge:** Respons hilang setelah penyimpanan dapat mengakibatkan duplikasi saat pengulangan.

**Alternative:** Batalkan retry dari UI dan serahkan semua kegagalan kepada operator.

**Reason:** Berkas retry memuat penolakan pasti. Laporan menyimpan nomor dan alasan. Pisahkan penolakan pasti dari hasil belum terkonfirmasi. Hanya penolakan pasti masuk file untuk dicoba lagi.

**Test:** Simulasikan sukses, penolakan dan putus setelah kirim. Buktikan dua hasil terakhir masuk kategori berbeda.

**Id:** capability:C-CAT-7

**Verdict:** accept

**Artifact Sha256:** 781f96c3d5b1353f8d62b37ebc73a0f4f45e928fa43785c6950e48e5a397a7b0

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/cakupan.json

**Evidence:** Saat Arsip kosong, Bulk Edit (1) dan Batal Pilihan masih terlihat.

**Challenge:** Peralihan filter atau perubahan data dapat menyebabkan target tersembunyi atau selisih usang.

**Alternative:** Cakupan lintas filter dengan penghitung target tersembunyi.

**Reason:** Preview batch membandingkan nilai lama dan baru pada target yang dikunci. Pilihan bertahan lintas halaman dalam filter yang sama. Pindah konteks mengosongkan pilihan dan snapshot mengikat konfirmasi.

**Test:** Pilih dua dari halaman berbeda, ganti filter, lalu coba perubahan nilai dan target saat konfirmasi.

**Id:** capability:C-CAT-8

**Verdict:** accept

**Artifact Sha256:** 4ec31c74c02d9096e9d9877441d2b5ee58cd88fc54cc079eb98a07fd2e972a58

---
**Artifact:** web/app/business-submenus.tsx

**Evidence:** Pemanggilan pricing di 1102, archive/unarchive di 1123, foto memakai actorId/workspaceId di 1743.

**Challenge:** UI bisa memberi kesan semua atribut dapat ditulis atau foto tersedia lintas perangkat.

**Alternative:** Tambahkan editor atribut dan sinkronisasi foto.

**Reason:** Foto lokal diberi batas perangkat dan tidak menjadi syarat untuk membaca daftar. Label tindakan menyatakan operasi yang sudah terhubung. Batas perizinan dan penyimpanan foto terbaca.

**Test:** Baca detail dengan peran terbatas dan buka katalog dari profil browser kedua setelah memilih foto di lingkungan uji.

**Id:** capability:C-CAT-9

**Verdict:** accept

**Artifact Sha256:** 781f96c3d5b1353f8d62b37ebc73a0f4f45e928fa43785c6950e48e5a397a7b0

---
**Artifact:** web/app/business-submenus.tsx

**Evidence:** Pemanggilan pricing di 1102, archive/unarchive di 1123, foto memakai actorId/workspaceId di 1743.

**Challenge:** UI bisa memberi kesan semua atribut dapat ditulis atau foto tersedia lintas perangkat.

**Alternative:** Tambahkan editor atribut dan sinkronisasi foto.

**Reason:** Edit penuh dicatat sebagai celah produk. UI hanya menyediakan operasi yang punya jalur tulis saat ini. Label tindakan menyatakan operasi yang sudah terhubung. Batas perizinan dan penyimpanan foto terbaca.

**Test:** Baca detail dengan peran terbatas dan buka katalog dari profil browser kedua setelah memilih foto di lingkungan uji.

**Id:** capability:C-CAT-FULL-EDIT

**Verdict:** accept

**Artifact Sha256:** 781f96c3d5b1353f8d62b37ebc73a0f4f45e928fa43785c6950e48e5a397a7b0

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/catalog-390.json

**Evidence:** Pada 390 px dokumen selebar 390 px dan tabel selebar 901 px. Pada desktop tabel 1094 px.

**Challenge:** Daftar ringkas dapat memperlambat perbandingan dua margin non-berdekatan.

**Alternative:** Tabel horizontal dengan kolom identitas tetap terlihat.

**Reason:** Foto boleh membantu identifikasi. Tampilan visual khusus menunggu bukti manfaat. Daftar mempertahankan harga utuh dan akses detail, dengan tabel pembanding pada query yang sama.

**Test:** Bandingkan harga dan margin dua produk pada 390 dan 768 px. Ukur clipping, pencarian dan perpindahan mode.

**Id:** capability:C-CAT-VISUAL-VIEW

**Verdict:** accept

**Artifact Sha256:** c9f4bf01b3ceaa25210a936140f21123e6895a2de32878590471c198f926c174

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/cakupan.json

**Evidence:** Aktif (30), delapan baris dan tanpa tombol halaman.

**Challenge:** Pagination masih bisa membuat hasil terakhir tak terjangkau setelah arsip.

**Alternative:** Tampilkan semua baris untuk katalog kecil.

**Reason:** Metrik penerimaan memeriksa akses ID terakhir, keterbacaan harga dan aksi yang dapat ditemukan. Komponen punya navigasi eksplisit. Reset/clamp menjaga halaman valid saat jumlah berubah.

**Test:** 9+ fixture records reachable, hybrid filter works, no hidden essential action, compare numerical values across container states. Mulai halaman terakhir, ubah filter dan coba jangkau item ke-9 tanpa pencarian.

**Id:** intent:I-CAT-ACCESS

**Verdict:** accept

**Artifact Sha256:** 4ec31c74c02d9096e9d9877441d2b5ee58cd88fc54cc079eb98a07fd2e972a58

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/impor-angka.json

**Evidence:** Harga kosong, abc dan 18.000 mendapat status Valid pada pratinjau.

**Challenge:** Pembaca dapat mengubah angka berformat lokal atau menunjuk baris yang salah.

**Alternative:** Terima hanya template terstandar dan tolak file secara keseluruhan saat salah.

**Reason:** Pratinjau file dan cakupan unduh mengurangi dua jenis kesalahan yang sudah direproduksi. Header dan nilai mentah diperiksa secara eksplisit. Pratinjau mengungkap nilai kirim dan membolehkan subset setelah konfirmasi.

**Test:** Scoped CSV/XLSX record count matches label; blank/abc rejected; physical row identity and all six raw fields preserved. Masukkan header tertukar, baris kosong di tengah, harga 0, abc dan 18.000. Cocokkan row, pesan dan payload.

**Id:** intent:I-CAT-TRANSFER

**Verdict:** accept

**Artifact Sha256:** 463b6448e1ed9090c9d6953cdf498ca0f7368ac0ad84bc018e56a89f7c4fb97a

---
**Artifact:** web/app/business-submenus.tsx

**Evidence:** Pada 1904–1915 loop impor mengubah jumlah sukses/gagal tanpa merekam ID baris atau jenis kegagalan.

**Challenge:** Respons hilang setelah penyimpanan dapat mengakibatkan duplikasi saat pengulangan.

**Alternative:** Batalkan retry dari UI dan serahkan semua kegagalan kepada operator.

**Reason:** Rancangan mempertahankan jalan pemulihan tanpa mengulang hasil yang mungkin tersimpan. Pisahkan penolakan pasti dari hasil belum terkonfirmasi. Hanya penolakan pasti masuk file untuk dicoba lagi.

**Test:** Controlled partial failure and uncertain result show per-row/target state, validation and exact retry boundary. Simulasikan sukses, penolakan dan putus setelah kirim. Buktikan dua hasil terakhir masuk kategori berbeda.

**Id:** intent:I-CAT-RECOVERY

**Verdict:** accept

**Artifact Sha256:** 781f96c3d5b1353f8d62b37ebc73a0f4f45e928fa43785c6950e48e5a397a7b0

---
**Artifact:** web/app/business-submenus.tsx

**Evidence:** Pemanggilan pricing di 1102, archive/unarchive di 1123, foto memakai actorId/workspaceId di 1743.

**Challenge:** UI bisa memberi kesan semua atribut dapat ditulis atau foto tersedia lintas perangkat.

**Alternative:** Tambahkan editor atribut dan sinkronisasi foto.

**Reason:** Operasi frontend dan visibilitas data dibatasi izin serta sumber saat ini. Label tindakan menyatakan operasi yang sudah terhubung. Batas perizinan dan penyimpanan foto terbaca.

**Test:** Permission checks, no unsupported full edit or false sync, explicit local photo scope. Baca detail dengan peran terbatas dan buka katalog dari profil browser kedua setelah memilih foto di lingkungan uji.

**Id:** intent:I-CAT-HONEST

**Verdict:** accept

**Artifact Sha256:** 781f96c3d5b1353f8d62b37ebc73a0f4f45e928fa43785c6950e48e5a397a7b0

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/interaksi.json

**Evidence:** Fokus Tambah masih pada pemicu, Tab berpindah ke Aktif (30), Escape menyisakan dialog.

**Challenge:** Menu sekunder dapat menyembunyikan tindakan yang berulang. Dialog dapat memindahkan fokus ke latar.

**Alternative:** Semua tindakan sebagai tombol langsung dengan satu drawer yang tetap.

**Reason:** Frekuensi cek dan ubah harga tetap hipotesis. Jalan langsung desktop mengurangi biaya bila frekuensinya tinggi. Harga tetap langsung saat muat, menu sempit berlabel, dialog terbuka sesuai tugas dan punya jalur pemulihan fokus.

**Test:** Ubah dua harga dengan keyboard, tutup dengan Escape lalu periksa posisi fokus.

**Id:** habit:1

**Verdict:** accept

**Artifact Sha256:** 94c5fe39db8e63aec4a7ef8f0a0727bc088fdea27d14db4f99695fd798756a1e

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/catalog-390.json

**Evidence:** Pada 390 px dokumen selebar 390 px dan tabel selebar 901 px. Pada desktop tabel 1094 px.

**Challenge:** Daftar ringkas dapat memperlambat perbandingan dua margin non-berdekatan.

**Alternative:** Tabel horizontal dengan kolom identitas tetap terlihat.

**Reason:** Pola lintas perangkat adalah hipotesis. Kedua mode tetap dapat mencari, membaca harga dan membuka detail. Daftar mempertahankan harga utuh dan akses detail, dengan tabel pembanding pada query yang sama.

**Test:** Bandingkan harga dan margin dua produk pada 390 dan 768 px. Ukur clipping, pencarian dan perpindahan mode.

**Id:** habit:2

**Verdict:** accept

**Artifact Sha256:** c9f4bf01b3ceaa25210a936140f21123e6895a2de32878590471c198f926c174

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/catalog-390.json

**Evidence:** Pada 390 px dokumen selebar 390 px dan tabel selebar 901 px. Pada desktop tabel 1094 px.

**Challenge:** Daftar ringkas dapat memperlambat perbandingan dua margin non-berdekatan.

**Alternative:** Tabel horizontal dengan kolom identitas tetap terlihat.

**Reason:** Carbon mendukung toolbar terikat tabel. Kerapatan akhir diuji dengan label dan kontainer MarketStudio. Daftar mempertahankan harga utuh dan akses detail, dengan tabel pembanding pada query yang sama.

**Test:** Bandingkan harga dan margin dua produk pada 390 dan 768 px. Ukur clipping, pencarian dan perpindahan mode.

**Id:** reference:1

**Verdict:** accept

**Artifact Sha256:** c9f4bf01b3ceaa25210a936140f21123e6895a2de32878590471c198f926c174

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/impor-angka.json

**Evidence:** Harga kosong, abc dan 18.000 mendapat status Valid pada pratinjau.

**Challenge:** Pembaca dapat mengubah angka berformat lokal atau menunjuk baris yang salah.

**Alternative:** Terima hanya template terstandar dan tolak file secara keseluruhan saat salah.

**Reason:** Dokumentasi CSV Shopify mendukung kejelasan format dan cakupan. Kebijakan overwrite Shopify tidak ditransfer. Header dan nilai mentah diperiksa secara eksplisit. Pratinjau mengungkap nilai kirim dan membolehkan subset setelah konfirmasi.

**Test:** Masukkan header tertukar, baris kosong di tengah, harga 0, abc dan 18.000. Cocokkan row, pesan dan payload.

**Id:** reference:2

**Verdict:** accept

**Artifact Sha256:** 463b6448e1ed9090c9d6953cdf498ca0f7368ac0ad84bc018e56a89f7c4fb97a

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/cakupan.json

**Evidence:** Saat Arsip kosong, Bulk Edit (1) dan Batal Pilihan masih terlihat.

**Challenge:** Peralihan filter atau perubahan data dapat menyebabkan target tersembunyi atau selisih usang.

**Alternative:** Cakupan lintas filter dengan penghitung target tersembunyi.

**Reason:** Snapshot Shopify mengonfirmasi aksi pengelolaan tunggal/massal. Detail bulk editor bersifat rujukan pola, bukan bukti preferensi. Pilihan bertahan lintas halaman dalam filter yang sama. Pindah konteks mengosongkan pilihan dan snapshot mengikat konfirmasi.

**Test:** Pilih dua dari halaman berbeda, ganti filter, lalu coba perubahan nilai dan target saat konfirmasi.

**Id:** reference:3

**Verdict:** accept

**Artifact Sha256:** 4ec31c74c02d9096e9d9877441d2b5ee58cd88fc54cc079eb98a07fd2e972a58

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/interaksi.json

**Evidence:** Fokus Tambah masih pada pemicu, Tab berpindah ke Aktif (30), Escape menyisakan dialog.

**Challenge:** Menu sekunder dapat menyembunyikan tindakan yang berulang. Dialog dapat memindahkan fokus ke latar.

**Alternative:** Semua tindakan sebagai tombol langsung dengan satu drawer yang tetap.

**Reason:** Pengujian berikutnya meliputi pencarian, tab Arsip, dialog dan fokus. Jasa serta persistensi mutasi tetap kesenjangan QA, dengan affordance terkonfirmasi dari frontend. Harga tetap langsung saat muat, menu sempit berlabel, dialog terbuka sesuai tugas dan punya jalur pemulihan fokus.

**Test:** Ubah dua harga dengan keyboard, tutup dengan Escape lalu periksa posisi fokus.

**Id:** blind-unknown:1

**Verdict:** accept

**Artifact Sha256:** 94c5fe39db8e63aec4a7ef8f0a0727bc088fdea27d14db4f99695fd798756a1e

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/cakupan.json

**Evidence:** Pencarian memberi satu hasil dan CSV berisi 30 baris.

**Challenge:** Lingkup tersimpan pada popup bisa kedaluwarsa jika filter bergerak.

**Alternative:** Satu aksi unduh semua dengan label eksplisit.

**Reason:** CSV dan pilihan lintas status sudah direproduksi. XLSX terlihat pada kontrak frontend, verifikasi runtime tercatat sebelum rilis. Dua pilihan nama cakupan dan hitungan memberi kontrol pada tugas snapshot dan berbagi subset.

**Test:** Ganti status atau pencarian, buka ekspor lagi, periksa hitungan dan isi CSV/XLSX.

**Id:** blind-unknown:2

**Verdict:** accept

**Artifact Sha256:** 4ec31c74c02d9096e9d9877441d2b5ee58cd88fc54cc079eb98a07fd2e972a58

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/interaksi.json

**Evidence:** Fokus Tambah masih pada pemicu, Tab berpindah ke Aktif (30), Escape menyisakan dialog.

**Challenge:** Menu sekunder dapat menyembunyikan tindakan yang berulang. Dialog dapat memindahkan fokus ke latar.

**Alternative:** Semua tindakan sebagai tombol langsung dengan satu drawer yang tetap.

**Reason:** Frekuensi belum diukur. Desain mempertahankan jalur harga langsung di ruang lebar dan jalur berlabel di ruang sempit. Harga tetap langsung saat muat, menu sempit berlabel, dialog terbuka sesuai tugas dan punya jalur pemulihan fokus.

**Test:** Ubah dua harga dengan keyboard, tutup dengan Escape lalu periksa posisi fokus.

**Id:** blind-unknown:3

**Verdict:** accept

**Artifact Sha256:** 94c5fe39db8e63aec4a7ef8f0a0727bc088fdea27d14db4f99695fd798756a1e

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/catalog-390.json

**Evidence:** Pada 390 px dokumen selebar 390 px dan tabel selebar 901 px. Pada desktop tabel 1094 px.

**Challenge:** Daftar ringkas dapat memperlambat perbandingan dua margin non-berdekatan.

**Alternative:** Tabel horizontal dengan kolom identitas tetap terlihat.

**Reason:** Tombol pilihan dua mode visual lama diganti perilaku adaptif. Pembandingan numerik tetap memiliki tabel. Daftar mempertahankan harga utuh dan akses detail, dengan tabel pembanding pada query yang sama.

**Test:** Uji switcher Tabel <-> Kartu di desktop dan pastikan tidak ada clipping kolom Aksi pada 1134px–1440px. Uji tampilan Kartu di 390x844 tanpa horizontal overflow. Bandingkan harga dan margin dua produk pada 390 dan 768 px. Ukur clipping, pencarian dan perpindahan mode.

**Id:** prior:D-CAT-VIEW-SWITCH

**Verdict:** accept

**Artifact Sha256:** c9f4bf01b3ceaa25210a936140f21123e6895a2de32878590471c198f926c174

---
**Artifact:** web/app/business-submenus.tsx

**Evidence:** Filter goods/service diterapkan pada 1090. UI tipe pada sekitar 1310 hanya mengekspos dua tipe spesifik.

**Challenge:** Nilai biaya atau stok yang tidak berlaku dapat terlihat sebagai angka nol.

**Alternative:** Pertahankan urutan awal dan filter nama saja.

**Reason:** Tipe, urutan dan ketersediaan field punya desain konkret. Filter stok rendah/foto tetap usulan terpisah. Tambahkan hanya urutan yang bermakna untuk nilai tersedia. Dukungan kategori Kombinasi mengikuti model UI yang ada.

**Test:** Klik header kolom Harga Jual / Stok / Margin mengubah urutan baris secara konsisten. Filter 'Stok Menipis/Habis' hanya menampilkan item dengan qty_on_hand <= 3. Urutkan fixture nilai null dan nol dengan peran terbatas dan pilih filter Kombinasi.

**Id:** prior:D-CAT-SORT-FILTER

**Verdict:** accept

**Artifact Sha256:** 781f96c3d5b1353f8d62b37ebc73a0f4f45e928fa43785c6950e48e5a397a7b0

---
**Artifact:** web/app/business-submenus.tsx

**Evidence:** Pada 1904–1915 loop impor mengubah jumlah sukses/gagal tanpa merekam ID baris atau jenis kegagalan.

**Challenge:** Respons hilang setelah penyimpanan dapat mengakibatkan duplikasi saat pengulangan.

**Alternative:** Batalkan retry dari UI dan serahkan semua kegagalan kepada operator.

**Reason:** Usulan recovery diperketat dengan hasil belum terkonfirmasi dan pemisahan file penolakan. Pisahkan penolakan pasti dari hasil belum terkonfirmasi. Hanya penolakan pasti masuk file untuk dicoba lagi.

**Test:** Unggah file CSV dengan 1 baris valid dan 1 baris invalid, lalu verifikasi tombol Unduh Baris Gagal menghasilkan CSV berisi hanya baris invalid. Simulasikan sukses, penolakan dan putus setelah kirim. Buktikan dua hasil terakhir masuk kategori berbeda.

**Id:** prior:D-CAT-IMPORT-RECOVERY

**Verdict:** accept

**Artifact Sha256:** 781f96c3d5b1353f8d62b37ebc73a0f4f45e928fa43785c6950e48e5a397a7b0

---
**Artifact:** web/app/business-submenus.tsx

**Evidence:** Pemanggilan pricing di 1102, archive/unarchive di 1123, foto memakai actorId/workspaceId di 1743.

**Challenge:** UI bisa memberi kesan semua atribut dapat ditulis atau foto tersedia lintas perangkat.

**Alternative:** Tambahkan editor atribut dan sinkronisasi foto.

**Reason:** Penundaan edit penuh tetap sesuai batas kontrak frontend. Label tindakan menyatakan operasi yang sudah terhubung. Batas perizinan dan penyimpanan foto terbaca.

**Test:** Pastikan modal Detail hanya menampilkan informasi read-only untuk nama/satuan/deskripsi dan kontrol edit untuk foto. Baca detail dengan peran terbatas dan buka katalog dari profil browser kedua setelah memilih foto di lingkungan uji.

**Id:** prior:D-CAT-DEFER-FULL-EDIT

**Verdict:** accept

**Artifact Sha256:** 781f96c3d5b1353f8d62b37ebc73a0f4f45e928fa43785c6950e48e5a397a7b0

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/cakupan.json

**Evidence:** Aktif (30), delapan baris dan tanpa tombol halaman.

**Challenge:** Pagination masih bisa membuat hasil terakhir tak terjangkau setelah arsip.

**Alternative:** Tampilkan semua baris untuk katalog kecil.

**Reason:** Slice tanpa kontrol merupakan mekanisme teramati. Ukur akses daftar melalui UI setelah perbaikan. Komponen punya navigasi eksplisit. Reset/clamp menjaga halaman valid saat jumlah berubah.

**Test:** Semua record 1..N dapat dicapai, rentang dan reset filter benar. Mulai halaman terakhir, ubah filter dan coba jangkau item ke-9 tanpa pencarian.

**Id:** cause:R-PAGINATION

**Verdict:** accept

**Artifact Sha256:** 4ec31c74c02d9096e9d9877441d2b5ee58cd88fc54cc079eb98a07fd2e972a58

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/interaksi.json

**Evidence:** Fokus Tambah masih pada pemicu, Tab berpindah ke Aktif (30), Escape menyisakan dialog.

**Challenge:** Menu sekunder dapat menyembunyikan tindakan yang berulang. Dialog dapat memindahkan fokus ke latar.

**Alternative:** Semua tindakan sebagai tombol langsung dengan satu drawer yang tetap.

**Reason:** Tiga tombol per baris menyerap ruang. Uji bila satu tindakan dipertahankan langsung dan sisanya masuk menu. Harga tetap langsung saat muat, menu sempit berlabel, dialog terbuka sesuai tugas dan punya jalur pemulihan fokus.

**Test:** Ukur jumlah baris terlihat, akses kontrol, dan perbandingan angka pada container berbeda. Ubah dua harga dengan keyboard, tutup dengan Escape lalu periksa posisi fokus.

**Id:** cause:R-ROW-ACTIONS

**Verdict:** accept

**Artifact Sha256:** 94c5fe39db8e63aec4a7ef8f0a0727bc088fdea27d14db4f99695fd798756a1e

---
**Artifact:** web/app/business-submenus.tsx

**Evidence:** Filter goods/service diterapkan pada 1090. UI tipe pada sekitar 1310 hanya mengekspos dua tipe spesifik.

**Challenge:** Nilai biaya atau stok yang tidak berlaku dapat terlihat sebagai angka nol.

**Alternative:** Pertahankan urutan awal dan filter nama saja.

**Reason:** Model mendukung hybrid. Uji ketiga tipe dengan data yang sama. Tambahkan hanya urutan yang bermakna untuk nilai tersedia. Dukungan kategori Kombinasi mengikuti model UI yang ada.

**Test:** Filter Kombinasi dan kondisi non-stok/restricted benar tanpa menganggapnya nol. Urutkan fixture nilai null dan nol dengan peran terbatas dan pilih filter Kombinasi.

**Id:** cause:R-FILTER-TYPE

**Verdict:** accept

**Artifact Sha256:** 781f96c3d5b1353f8d62b37ebc73a0f4f45e928fa43785c6950e48e5a397a7b0

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/cakupan.json

**Evidence:** Pencarian memberi satu hasil dan CSV berisi 30 baris.

**Challenge:** Lingkup tersimpan pada popup bisa kedaluwarsa jika filter bergerak.

**Alternative:** Satu aksi unduh semua dengan label eksplisit.

**Reason:** Ekspor memakai status sumber di luar query. Pilih dan label cakupan sebelum file dibuat. Dua pilihan nama cakupan dan hitungan memberi kontrol pada tugas snapshot dan berbagi subset.

**Test:** Cakupan diberitahukan dan jumlah record file cocok dengan pilihan. Ganti status atau pencarian, buka ekspor lagi, periksa hitungan dan isi CSV/XLSX.

**Id:** cause:R-EXPORT-SCOPE

**Verdict:** accept

**Artifact Sha256:** 4ec31c74c02d9096e9d9877441d2b5ee58cd88fc54cc079eb98a07fd2e972a58

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/impor-angka.json

**Evidence:** Harga kosong, abc dan 18.000 mendapat status Valid pada pratinjau.

**Challenge:** Pembaca dapat mengubah angka berformat lokal atau menunjuk baris yang salah.

**Alternative:** Terima hanya template terstandar dan tolak file secara keseluruhan saat salah.

**Reason:** Normalisasi menghapus karakter sebelum konversi. Bedakan 0 eksplisit dari input kosong maupun teks. Header dan nilai mentah diperiksa secara eksplisit. Pratinjau mengungkap nilai kirim dan membolehkan subset setelah konfirmasi.

**Test:** Blank/abc invalid, zero eksplisit diperlakukan sesuai kontrak, harga tidak berubah sebelum persetujuan. Masukkan header tertukar, baris kosong di tengah, harga 0, abc dan 18.000. Cocokkan row, pesan dan payload.

**Id:** cause:R-NUMERIC-IMPORT

**Verdict:** accept

**Artifact Sha256:** 463b6448e1ed9090c9d6953cdf498ca0f7368ac0ad84bc018e56a89f7c4fb97a

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/impor-angka.json

**Evidence:** Harga kosong, abc dan 18.000 mendapat status Valid pada pratinjau.

**Challenge:** Pembaca dapat mengubah angka berformat lokal atau menunjuk baris yang salah.

**Alternative:** Terima hanya template terstandar dan tolak file secara keseluruhan saat salah.

**Reason:** Penyaringan baris sebelum pemberian nomor merusak provenance. Cek nomor fisik dan header dengan fixture. Header dan nilai mentah diperiksa secara eksplisit. Pratinjau mengungkap nilai kirim dan membolehkan subset setelah konfirmasi.

**Test:** Preview dan file koreksi mempertahankan physical row identity dan enam field asal. Masukkan header tertukar, baris kosong di tengah, harga 0, abc dan 18.000. Cocokkan row, pesan dan payload.

**Id:** cause:R-ROW-IDENTITY

**Verdict:** accept

**Artifact Sha256:** 463b6448e1ed9090c9d6953cdf498ca0f7368ac0ad84bc018e56a89f7c4fb97a

---
**Artifact:** web/app/business-submenus.tsx

**Evidence:** Pada 1904–1915 loop impor mengubah jumlah sukses/gagal tanpa merekam ID baris atau jenis kegagalan.

**Challenge:** Respons hilang setelah penyimpanan dapat mengakibatkan duplikasi saat pengulangan.

**Alternative:** Batalkan retry dari UI dan serahkan semua kegagalan kepada operator.

**Reason:** Penghitung hasil menghilangkan identitas. Pengulangan hanya aman ketika outcome diketahui. Pisahkan penolakan pasti dari hasil belum terkonfirmasi. Hanya penolakan pasti masuk file untuk dicoba lagi.

**Test:** Hasil sukses/gagal/unknown dapat diidentifikasi dan hanya kegagalan pasti layak retry. Simulasikan sukses, penolakan dan putus setelah kirim. Buktikan dua hasil terakhir masuk kategori berbeda.

**Id:** cause:R-COMMIT-OUTCOME

**Verdict:** accept

**Artifact Sha256:** 781f96c3d5b1353f8d62b37ebc73a0f4f45e928fa43785c6950e48e5a397a7b0

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/cakupan.json

**Evidence:** Saat Arsip kosong, Bulk Edit (1) dan Batal Pilihan masih terlihat.

**Challenge:** Peralihan filter atau perubahan data dapat menyebabkan target tersembunyi atau selisih usang.

**Alternative:** Cakupan lintas filter dengan penghitung target tersembunyi.

**Reason:** ID pilihan tersimpan terpisah dari filter. Bersihkan pada perubahan semantik dan bekukan target. Pilihan bertahan lintas halaman dalam filter yang sama. Pindah konteks mengosongkan pilihan dan snapshot mengikat konfirmasi.

**Test:** Bekukan target, preview payload dan laporkan hasil sebenarnya per item. Pilih dua dari halaman berbeda, ganti filter, lalu coba perubahan nilai dan target saat konfirmasi.

**Id:** cause:R-BULK-TARGET

**Verdict:** accept

**Artifact Sha256:** 4ec31c74c02d9096e9d9877441d2b5ee58cd88fc54cc079eb98a07fd2e972a58

---
**Artifact:** web/app/business-submenus.tsx

**Evidence:** Pemanggilan pricing di 1102, archive/unarchive di 1123, foto memakai actorId/workspaceId di 1743.

**Challenge:** UI bisa memberi kesan semua atribut dapat ditulis atau foto tersedia lintas perangkat.

**Alternative:** Tambahkan editor atribut dan sinkronisasi foto.

**Reason:** Foto ditangani local store tersegmentasi actor/workspace. Label dan QA menutup klaim sinkronisasi. Label tindakan menyatakan operasi yang sudah terhubung. Batas perizinan dan penyimpanan foto terbaca.

**Test:** Label menjelaskan storage lokal; tidak ada affordance edit tanpa kontrak. Baca detail dengan peran terbatas dan buka katalog dari profil browser kedua setelah memilih foto di lingkungan uji.

**Id:** cause:R-PERSISTENCE

**Verdict:** accept

**Artifact Sha256:** 781f96c3d5b1353f8d62b37ebc73a0f4f45e928fa43785c6950e48e5a397a7b0

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/cakupan.json

**Evidence:** Aktif (30), delapan baris dan tanpa tombol halaman.

**Challenge:** Pagination masih bisa membuat hasil terakhir tak terjangkau setelah arsip.

**Alternative:** Tampilkan semua baris untuk katalog kecil.

**Reason:** Uji katalog benar-benar kosong dan hasil pencarian kosong untuk melihat tindakan lanjut yang tepat. Komponen punya navigasi eksplisit. Reset/clamp menjaga halaman valid saat jumlah berubah.

**Test:** First-use, read-only dan hasil filter kosong menunjukkan next step tepat. Mulai halaman terakhir, ubah filter dan coba jangkau item ke-9 tanpa pencarian.

**Id:** scenario:first-use

**Verdict:** accept

**Artifact Sha256:** 4ec31c74c02d9096e9d9877441d2b5ee58cd88fc54cc079eb98a07fd2e972a58

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/interaksi.json

**Evidence:** Fokus Tambah masih pada pemicu, Tab berpindah ke Aktif (30), Escape menyisakan dialog.

**Challenge:** Menu sekunder dapat menyembunyikan tindakan yang berulang. Dialog dapat memindahkan fokus ke latar.

**Alternative:** Semua tindakan sebagai tombol langsung dengan satu drawer yang tetap.

**Reason:** Uji pengubahan beberapa harga berurutan dengan shortcut keyboard yang wajar dan jalan kembali yang jelas. Harga tetap langsung saat muat, menu sempit berlabel, dialog terbuka sesuai tugas dan punya jalur pemulihan fokus.

**Test:** Hitung langkah update pada beberapa record dan bandingkan dengan baseline. Ubah dua harga dengan keyboard, tutup dengan Escape lalu periksa posisi fokus.

**Id:** scenario:repeated

**Verdict:** accept

**Artifact Sha256:** 94c5fe39db8e63aec4a7ef8f0a0727bc088fdea27d14db4f99695fd798756a1e

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/cakupan.json

**Evidence:** Aktif (30), delapan baris dan tanpa tombol halaman.

**Challenge:** Pagination masih bisa membuat hasil terakhir tak terjangkau setelah arsip.

**Alternative:** Tampilkan semua baris untuk katalog kecil.

**Reason:** Uji batas delapan, sembilan, 30 dan halaman terakhir setelah jumlah data berkurang. Komponen punya navigasi eksplisit. Reset/clamp menjaga halaman valid saat jumlah berubah.

**Test:** 9+ fixture records dapat dijangkau; ukur render pada dataset uji lebih besar. Mulai halaman terakhir, ubah filter dan coba jangkau item ke-9 tanpa pencarian.

**Id:** scenario:data-growth

**Verdict:** accept

**Artifact Sha256:** 4ec31c74c02d9096e9d9877441d2b5ee58cd88fc54cc079eb98a07fd2e972a58

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/catalog-390.json

**Evidence:** Pada 390 px dokumen selebar 390 px dan tabel selebar 901 px. Pada desktop tabel 1094 px.

**Challenge:** Daftar ringkas dapat memperlambat perbandingan dua margin non-berdekatan.

**Alternative:** Tabel horizontal dengan kolom identitas tetap terlihat.

**Reason:** Ukur kontainer efektif pada tata letak dan zoom sasaran. Cari harga terpotong dan tindakan offscreen. Daftar mempertahankan harga utuh dan akses detail, dengan tabel pembanding pada query yang sama.

**Test:** Periksa container aktual 360–1280 CSS px, sidebar expanded/collapsed, zoom. Bandingkan harga dan margin dua produk pada 390 dan 768 px. Ukur clipping, pencarian dan perpindahan mode.

**Id:** scenario:small-container

**Verdict:** accept

**Artifact Sha256:** c9f4bf01b3ceaa25210a936140f21123e6895a2de32878590471c198f926c174

---
**Artifact:** web/app/business-submenus.tsx

**Evidence:** Pada 1904–1915 loop impor mengubah jumlah sukses/gagal tanpa merekam ID baris atau jenis kegagalan.

**Challenge:** Respons hilang setelah penyimpanan dapat mengakibatkan duplikasi saat pengulangan.

**Alternative:** Batalkan retry dari UI dan serahkan semua kegagalan kepada operator.

**Reason:** Satu sukses, satu ditolak, satu belum terkonfirmasi harus menghasilkan tiga status dan satu baris retry. Pisahkan penolakan pasti dari hasil belum terkonfirmasi. Hanya penolakan pasti masuk file untuk dicoba lagi.

**Test:** Simulasi controlled save failure, cek identitas hasil dan larangan replay success. Simulasikan sukses, penolakan dan putus setelah kirim. Buktikan dua hasil terakhir masuk kategori berbeda.

**Id:** scenario:partial-failure

**Verdict:** accept

**Artifact Sha256:** 781f96c3d5b1353f8d62b37ebc73a0f4f45e928fa43785c6950e48e5a397a7b0

---
**Artifact:** web/app/business-submenus.tsx

**Evidence:** Pada 1904–1915 loop impor mengubah jumlah sukses/gagal tanpa merekam ID baris atau jenis kegagalan.

**Challenge:** Respons hilang setelah penyimpanan dapat mengakibatkan duplikasi saat pengulangan.

**Alternative:** Batalkan retry dari UI dan serahkan semua kegagalan kepada operator.

**Reason:** Setelah pengguna menutup draf, jalur hasil transaksi belum terkonfirmasi harus dapat dijelaskan tanpa membuat janji resume. Pisahkan penolakan pasti dari hasil belum terkonfirmasi. Hanya penolakan pasti masuk file untuk dicoba lagi.

**Test:** Cancel sebelum commit tidak menulis; interruption saat commit menunjukkan status yang dapat direkonsiliasi. Simulasikan sukses, penolakan dan putus setelah kirim. Buktikan dua hasil terakhir masuk kategori berbeda.

**Id:** scenario:interruption

**Verdict:** accept

**Artifact Sha256:** 781f96c3d5b1353f8d62b37ebc73a0f4f45e928fa43785c6950e48e5a397a7b0

---
**Artifact:** web/app/business-submenus.tsx

**Evidence:** Pemanggilan pricing di 1102, archive/unarchive di 1123, foto memakai actorId/workspaceId di 1743.

**Challenge:** UI bisa memberi kesan semua atribut dapat ditulis atau foto tersedia lintas perangkat.

**Alternative:** Tambahkan editor atribut dan sinkronisasi foto.

**Reason:** Buktikan daftar dan editor menaati hak baca/tulis yang terpisah. Nilai tersembunyi tidak menjadi nol. Label tindakan menyatakan operasi yang sudah terhubung. Batas perizinan dan penyimpanan foto terbaca.

**Test:** Tes kombinasi izin dan ekspor tanpa kebocoran data. Baca detail dengan peran terbatas dan buka katalog dari profil browser kedua setelah memilih foto di lingkungan uji.

**Id:** scenario:permission

**Verdict:** accept

**Artifact Sha256:** 781f96c3d5b1353f8d62b37ebc73a0f4f45e928fa43785c6950e48e5a397a7b0

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/impor-angka.json

**Evidence:** Harga kosong, abc dan 18.000 mendapat status Valid pada pratinjau.

**Challenge:** Pembaca dapat mengubah angka berformat lokal atau menunjuk baris yang salah.

**Alternative:** Terima hanya template terstandar dan tolak file secara keseluruhan saat salah.

**Reason:** Periksa header ganda/terbalik, kosong, 0 eksplisit, desimal, tanda dan nilai salah format. Header dan nilai mentah diperiksa secara eksplisit. Pratinjau mengungkap nilai kirim dan membolehkan subset setelah konfirmasi.

**Test:** Reproduksi parser fixture aktual, uji perbaikan menolak blank/abc. Masukkan header tertukar, baris kosong di tengah, harga 0, abc dan 18.000. Cocokkan row, pesan dan payload.

**Id:** scenario:invalid-input

**Verdict:** accept

**Artifact Sha256:** 463b6448e1ed9090c9d6953cdf498ca0f7368ac0ad84bc018e56a89f7c4fb97a

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/cakupan.json

**Evidence:** Saat Arsip kosong, Bulk Edit (1) dan Batal Pilihan masih terlihat.

**Challenge:** Peralihan filter atau perubahan data dapat menyebabkan target tersembunyi atau selisih usang.

**Alternative:** Cakupan lintas filter dengan penghitung target tersembunyi.

**Reason:** Pilih lintas halaman lalu ganti filter/status. Pastikan target lama tidak ikut dieksekusi. Pilihan bertahan lintas halaman dalam filter yang sama. Pindah konteks mengosongkan pilihan dan snapshot mengikat konfirmasi.

**Test:** Pilih, ubah filter/status, pastikan jumlah/identitas target sesuai. Pilih dua dari halaman berbeda, ganti filter, lalu coba perubahan nilai dan target saat konfirmasi.

**Id:** scenario:selection-scope

**Verdict:** accept

**Artifact Sha256:** 4ec31c74c02d9096e9d9877441d2b5ee58cd88fc54cc079eb98a07fd2e972a58

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/catalog-390.json

**Evidence:** Pada 390 px dokumen selebar 390 px dan tabel selebar 901 px. Pada desktop tabel 1094 px.

**Challenge:** Daftar ringkas dapat memperlambat perbandingan dua margin non-berdekatan.

**Alternative:** Tabel horizontal dengan kolom identitas tetap terlihat.

**Reason:** Baca dua harga dan margin tanpa kehilangan halaman atau query ketika berpindah mode. Daftar mempertahankan harga utuh dan akses detail, dengan tabel pembanding pada query yang sama.

**Test:** Bandingkan dua produk dalam satu layar atau alur akses yang jelas. Bandingkan harga dan margin dua produk pada 390 dan 768 px. Ukur clipping, pencarian dan perpindahan mode.

**Id:** scenario:comparison

**Verdict:** accept

**Artifact Sha256:** c9f4bf01b3ceaa25210a936140f21123e6895a2de32878590471c198f926c174

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/interaksi.json

**Evidence:** Fokus Tambah masih pada pemicu, Tab berpindah ke Aktif (30), Escape menyisakan dialog.

**Challenge:** Menu sekunder dapat menyembunyikan tindakan yang berulang. Dialog dapat memindahkan fokus ke latar.

**Alternative:** Semua tindakan sebagai tombol langsung dengan satu drawer yang tetap.

**Reason:** Uji Tab, Shift-Tab, Escape dan fokus saat pemicu hilang akibat data berubah. Harga tetap langsung saat muat, menu sempit berlabel, dialog terbuka sesuai tugas dan punya jalur pemulihan fokus.

**Test:** Tab, Shift+Tab, Escape, menu navigation dan focus restoration aktual. Ubah dua harga dengan keyboard, tutup dengan Escape lalu periksa posisi fokus.

**Id:** scenario:keyboard

**Verdict:** accept

**Artifact Sha256:** 94c5fe39db8e63aec4a7ef8f0a0727bc088fdea27d14db4f99695fd798756a1e

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/catalog-390.json

**Evidence:** Pada 390 px dokumen selebar 390 px dan tabel selebar 901 px. Pada desktop tabel 1094 px.

**Challenge:** Daftar ringkas dapat memperlambat perbandingan dua margin non-berdekatan.

**Alternative:** Tabel horizontal dengan kolom identitas tetap terlihat.

**Reason:** Uji rupiah panjang, satuan panjang dan nama sampai batas field tanpa kehilangan identitas atau aksi. Daftar mempertahankan harga utuh dan akses detail, dengan tabel pembanding pada query yang sama.

**Test:** Uji nama panjang dan nilai format IDR tanpa clipping nilai inti. Bandingkan harga dan margin dua produk pada 390 dan 768 px. Ukur clipping, pencarian dan perpindahan mode.

**Id:** scenario:long-content

**Verdict:** accept

**Artifact Sha256:** c9f4bf01b3ceaa25210a936140f21123e6895a2de32878590471c198f926c174

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/cakupan.json

**Evidence:** Pencarian memberi satu hasil dan CSV berisi 30 baris.

**Challenge:** Lingkup tersimpan pada popup bisa kedaluwarsa jika filter bergerak.

**Alternative:** Satu aksi unduh semua dengan label eksplisit.

**Reason:** Unduh subset dan seluruh status. Cocokkan data dan jumlah dengan pemilih cakupan. Dua pilihan nama cakupan dan hitungan memberi kontrol pada tugas snapshot dan berbagi subset.

**Test:** Bandingkan jumlah dan identitas record file dengan cakupan. Ganti status atau pencarian, buka ekspor lagi, periksa hitungan dan isi CSV/XLSX.

**Id:** scenario:export-scope

**Verdict:** accept

**Artifact Sha256:** 4ec31c74c02d9096e9d9877441d2b5ee58cd88fc54cc079eb98a07fd2e972a58

---
**Artifact:** web/app/business-submenus.tsx

**Evidence:** Pemanggilan pricing di 1102, archive/unarchive di 1123, foto memakai actorId/workspaceId di 1743.

**Challenge:** UI bisa memberi kesan semua atribut dapat ditulis atau foto tersedia lintas perangkat.

**Alternative:** Tambahkan editor atribut dan sinkronisasi foto.

**Reason:** Foto kosong mempertahankan keterbacaan. Cek batas perangkat dan fallback. Label tindakan menyatakan operasi yang sudah terhubung. Batas perizinan dan penyimpanan foto terbaca.

**Test:** Missing image dan perangkat berbeda menunjukkan batas storage. Baca detail dengan peran terbatas dan buka katalog dari profil browser kedua setelah memilih foto di lingkungan uji.

**Id:** scenario:photo

**Verdict:** accept

**Artifact Sha256:** 781f96c3d5b1353f8d62b37ebc73a0f4f45e928fa43785c6950e48e5a397a7b0

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/catalog-390.json

**Evidence:** Pada 390 px dokumen selebar 390 px dan tabel selebar 901 px. Pada desktop tabel 1094 px.

**Challenge:** Daftar ringkas dapat memperlambat perbandingan dua margin non-berdekatan.

**Alternative:** Tabel horizontal dengan kolom identitas tetap terlihat.

**Reason:** Status, fokus dan nilai tetap terbaca dengan tema yang sudah didukung. Daftar mempertahankan harga utuh dan akses detail, dengan tabel pembanding pada query yang sama.

**Test:** Browser seluruh tema yang benar-benar tersedia; ukur/read status dan fokus. Bandingkan harga dan margin dua produk pada 390 dan 768 px. Ukur clipping, pencarian dan perpindahan mode.

**Id:** scenario:theme

**Verdict:** accept

**Artifact Sha256:** c9f4bf01b3ceaa25210a936140f21123e6895a2de32878590471c198f926c174

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/catalog-390.json

**Evidence:** Pada 390 px dokumen selebar 390 px dan tabel selebar 901 px. Pada desktop tabel 1094 px.

**Challenge:** Daftar ringkas dapat memperlambat perbandingan dua margin non-berdekatan.

**Alternative:** Tabel horizontal dengan kolom identitas tetap terlihat.

**Reason:** Konsep terpilih mempertahankan relasi nama dan angka. Daftar ringkas menutup kebutuhan akses cepat. Daftar mempertahankan harga utuh dan akses detail, dengan tabel pembanding pada query yang sama.

**Test:** Bandingkan harga dan margin dua produk pada 390 dan 768 px. Ukur clipping, pencarian dan perpindahan mode.

**Id:** concept:K-TABLE

**Verdict:** accept

**Artifact Sha256:** c9f4bf01b3ceaa25210a936140f21123e6895a2de32878590471c198f926c174

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/catalog-390.json

**Evidence:** Pada 390 px dokumen selebar 390 px dan tabel selebar 901 px. Pada desktop tabel 1094 px.

**Challenge:** Daftar ringkas dapat memperlambat perbandingan dua margin non-berdekatan.

**Alternative:** Tabel horizontal dengan kolom identitas tetap terlihat.

**Reason:** Kartu cocok untuk tugas visual. Katalog demo berisi placeholder dan tugas audit membutuhkan angka sejajar. Daftar mempertahankan harga utuh dan akses detail, dengan tabel pembanding pada query yang sama.

**Test:** Bandingkan harga dan margin dua produk pada 390 dan 768 px. Ukur clipping, pencarian dan perpindahan mode.

**Id:** concept:K-CARDS

**Verdict:** accept

**Artifact Sha256:** c9f4bf01b3ceaa25210a936140f21123e6895a2de32878590471c198f926c174

---
**Artifact:** web/app/business-submenus.tsx

**Evidence:** Pemanggilan pricing di 1102, archive/unarchive di 1123, foto memakai actorId/workspaceId di 1743.

**Challenge:** UI bisa memberi kesan semua atribut dapat ditulis atau foto tersedia lintas perangkat.

**Alternative:** Tambahkan editor atribut dan sinkronisasi foto.

**Reason:** Grid editable bisa cepat untuk input berulang. Kontrak presentasi memakai mutasi khusus dengan alasan dan permission. Label tindakan menyatakan operasi yang sudah terhubung. Batas perizinan dan penyimpanan foto terbaca.

**Test:** Baca detail dengan peran terbatas dan buka katalog dari profil browser kedua setelah memilih foto di lingkungan uji.

**Id:** concept:K-SPREADSHEET

**Verdict:** accept

**Artifact Sha256:** 781f96c3d5b1353f8d62b37ebc73a0f4f45e928fa43785c6950e48e5a397a7b0

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/catalog-390.json

**Evidence:** Pada 390 px dokumen selebar 390 px dan tabel selebar 901 px. Pada desktop tabel 1094 px.

**Challenge:** Daftar ringkas dapat memperlambat perbandingan dua margin non-berdekatan.

**Alternative:** Tabel horizontal dengan kolom identitas tetap terlihat.

**Reason:** Mode awal sempit menjadi hipotesis desain yang dapat dibalik. Jangan menetapkan breakpoint tanpa pengukuran. Daftar mempertahankan harga utuh dan akses detail, dengan tabel pembanding pada query yang sama.

**Test:** Task comparison in actual browser and owner feedback. Bandingkan harga dan margin dua produk pada 390 dan 768 px. Ukur clipping, pencarian dan perpindahan mode.

**Id:** ambiguity:1

**Verdict:** accept

**Artifact Sha256:** c9f4bf01b3ceaa25210a936140f21123e6895a2de32878590471c198f926c174

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/impor-angka.json

**Evidence:** Harga kosong, abc dan 18.000 mendapat status Valid pada pratinjau.

**Challenge:** Pembaca dapat mengubah angka berformat lokal atau menunjuk baris yang salah.

**Alternative:** Terima hanya template terstandar dan tolak file secara keseluruhan saat salah.

**Reason:** Kebijakan angka menolak string ambigu dan mempertahankan nol eksplisit dari batas UI. Header dan nilai mentah diperiksa secara eksplisit. Pratinjau mengungkap nilai kirim dan membolehkan subset setelah konfirmasi.

**Test:** Review existing API-facing validation and run parser regression. Masukkan header tertukar, baris kosong di tengah, harga 0, abc dan 18.000. Cocokkan row, pesan dan payload.

**Id:** ambiguity:2

**Verdict:** accept

**Artifact Sha256:** 463b6448e1ed9090c9d6953cdf498ca0f7368ac0ad84bc018e56a89f7c4fb97a

---
**Artifact:** web/app/business-submenus.tsx

**Evidence:** Pada 1904–1915 loop impor mengubah jumlah sukses/gagal tanpa merekam ID baris atau jenis kegagalan.

**Challenge:** Respons hilang setelah penyimpanan dapat mengakibatkan duplikasi saat pengulangan.

**Alternative:** Batalkan retry dari UI dan serahkan semua kegagalan kepada operator.

**Reason:** Rekonsiliasi berbasis identitas. Jika identitas tidak tersedia, status tetap belum terkonfirmasi. Pisahkan penolakan pasti dari hasil belum terkonfirmasi. Hanya penolakan pasti masuk file untuk dicoba lagi.

**Test:** Controlled interrupted save and reload. Simulasikan sukses, penolakan dan putus setelah kirim. Buktikan dua hasil terakhir masuk kategori berbeda.

**Id:** ambiguity:3

**Verdict:** accept

**Artifact Sha256:** 781f96c3d5b1353f8d62b37ebc73a0f4f45e928fa43785c6950e48e5a397a7b0

---
**Artifact:** web/app/business-submenus.tsx

**Evidence:** Pemanggilan pricing di 1102, archive/unarchive di 1123, foto memakai actorId/workspaceId di 1743.

**Challenge:** UI bisa memberi kesan semua atribut dapat ditulis atau foto tersedia lintas perangkat.

**Alternative:** Tambahkan editor atribut dan sinkronisasi foto.

**Reason:** Edit penuh tidak diberi kontrol. Cakupan dapat berkembang melalui keputusan produk terpisah. Label tindakan menyatakan operasi yang sudah terhubung. Batas perizinan dan penyimpanan foto terbaca.

**Test:** Inspect approved API-facing contract before implementation. Baca detail dengan peran terbatas dan buka katalog dari profil browser kedua setelah memilih foto di lingkungan uji.

**Id:** ambiguity:4

**Verdict:** accept

**Artifact Sha256:** 781f96c3d5b1353f8d62b37ebc73a0f4f45e928fa43785c6950e48e5a397a7b0

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/interaksi.json

**Evidence:** Fokus Tambah masih pada pemicu, Tab berpindah ke Aktif (30), Escape menyisakan dialog.

**Challenge:** Menu sekunder dapat menyembunyikan tindakan yang berulang. Dialog dapat memindahkan fokus ke latar.

**Alternative:** Semua tindakan sebagai tombol langsung dengan satu drawer yang tetap.

**Reason:** Header menempatkan Tambah sebagai aksi utama. Pemindahan data berbagi kelompok sekunder. Harga tetap langsung saat muat, menu sempit berlabel, dialog terbuka sesuai tugas dan punya jalur pemulihan fokus.

**Test:** Ubah dua harga dengan keyboard, tutup dengan Escape lalu periksa posisi fokus.

**Id:** blueprint:layout:1

**Verdict:** accept

**Artifact Sha256:** 94c5fe39db8e63aec4a7ef8f0a0727bc088fdea27d14db4f99695fd798756a1e

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/cakupan.json

**Evidence:** Saat Arsip kosong, Bulk Edit (1) dan Batal Pilihan masih terlihat.

**Challenge:** Peralihan filter atau perubahan data dapat menyebabkan target tersembunyi atau selisih usang.

**Alternative:** Cakupan lintas filter dengan penghitung target tersembunyi.

**Reason:** Toolbar tetap dekat hasil. Perubahan cakupan menghapus pilihan dan memberi umpan balik. Pilihan bertahan lintas halaman dalam filter yang sama. Pindah konteks mengosongkan pilihan dan snapshot mengikat konfirmasi.

**Test:** Pilih dua dari halaman berbeda, ganti filter, lalu coba perubahan nilai dan target saat konfirmasi.

**Id:** blueprint:layout:2

**Verdict:** accept

**Artifact Sha256:** 4ec31c74c02d9096e9d9877441d2b5ee58cd88fc54cc079eb98a07fd2e972a58

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/catalog-390.json

**Evidence:** Pada 390 px dokumen selebar 390 px dan tabel selebar 901 px. Pada desktop tabel 1094 px.

**Challenge:** Daftar ringkas dapat memperlambat perbandingan dua margin non-berdekatan.

**Alternative:** Tabel horizontal dengan kolom identitas tetap terlihat.

**Reason:** Harga per satuan tetap utuh. Tata letak daftar dan tabel berangkat dari lebar kontainer. Daftar mempertahankan harga utuh dan akses detail, dengan tabel pembanding pada query yang sama.

**Test:** Bandingkan harga dan margin dua produk pada 390 dan 768 px. Ukur clipping, pencarian dan perpindahan mode.

**Id:** blueprint:layout:3

**Verdict:** accept

**Artifact Sha256:** c9f4bf01b3ceaa25210a936140f21123e6895a2de32878590471c198f926c174

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/cakupan.json

**Evidence:** Aktif (30), delapan baris dan tanpa tombol halaman.

**Challenge:** Pagination masih bisa membuat hasil terakhir tak terjangkau setelah arsip.

**Alternative:** Tampilkan semua baris untuk katalog kecil.

**Reason:** Footer melaporkan rentang hasil yang nyata dan menghindari halaman kosong setelah status berubah. Komponen punya navigasi eksplisit. Reset/clamp menjaga halaman valid saat jumlah berubah.

**Test:** Mulai halaman terakhir, ubah filter dan coba jangkau item ke-9 tanpa pencarian.

**Id:** blueprint:layout:4

**Verdict:** accept

**Artifact Sha256:** 4ec31c74c02d9096e9d9877441d2b5ee58cd88fc54cc079eb98a07fd2e972a58

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/impor-angka.json

**Evidence:** Harga kosong, abc dan 18.000 mendapat status Valid pada pratinjau.

**Challenge:** Pembaca dapat mengubah angka berformat lokal atau menunjuk baris yang salah.

**Alternative:** Terima hanya template terstandar dan tolak file secara keseluruhan saat salah.

**Reason:** Dialog punya area preview dan footer yang dapat dijangkau ketika tabel preview panjang. Header dan nilai mentah diperiksa secara eksplisit. Pratinjau mengungkap nilai kirim dan membolehkan subset setelah konfirmasi.

**Test:** Masukkan header tertukar, baris kosong di tengah, harga 0, abc dan 18.000. Cocokkan row, pesan dan payload.

**Id:** blueprint:layout:5

**Verdict:** accept

**Artifact Sha256:** 463b6448e1ed9090c9d6953cdf498ca0f7368ac0ad84bc018e56a89f7c4fb97a

---
**Artifact:** web/app/business-submenus.tsx

**Evidence:** Filter goods/service diterapkan pada 1090. UI tipe pada sekitar 1310 hanya mengekspos dua tipe spesifik.

**Challenge:** Nilai biaya atau stok yang tidak berlaku dapat terlihat sebagai angka nol.

**Alternative:** Pertahankan urutan awal dan filter nama saja.

**Reason:** Urutan dan filter dilakukan pada seluruh data sebelum memilih halaman. Tambahkan hanya urutan yang bermakna untuk nilai tersedia. Dukungan kategori Kombinasi mengikuti model UI yang ada.

**Test:** 9+ record, hybrid, null/restricted, long name, status change. Urutkan fixture nilai null dan nol dengan peran terbatas dan pilih filter Kombinasi.

**Id:** blueprint:interactions:1

**Verdict:** accept

**Artifact Sha256:** 781f96c3d5b1353f8d62b37ebc73a0f4f45e928fa43785c6950e48e5a397a7b0

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/interaksi.json

**Evidence:** Fokus Tambah masih pada pemicu, Tab berpindah ke Aktif (30), Escape menyisakan dialog.

**Challenge:** Menu sekunder dapat menyembunyikan tindakan yang berulang. Dialog dapat memindahkan fokus ke latar.

**Alternative:** Semua tindakan sebagai tombol langsung dengan satu drawer yang tetap.

**Reason:** Dialog memulihkan fokus serta membedakan pending, error, dan sukses setelah respons. Harga tetap langsung saat muat, menu sempit berlabel, dialog terbuka sesuai tugas dan punya jalur pemulihan fokus.

**Test:** Permission combinations, keyboard, cancel and real persistence. Ubah dua harga dengan keyboard, tutup dengan Escape lalu periksa posisi fokus.

**Id:** blueprint:interactions:2

**Verdict:** accept

**Artifact Sha256:** 94c5fe39db8e63aec4a7ef8f0a0727bc088fdea27d14db4f99695fd798756a1e

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/cakupan.json

**Evidence:** Pencarian memberi satu hasil dan CSV berisi 30 baris.

**Challenge:** Lingkup tersimpan pada popup bisa kedaluwarsa jika filter bergerak.

**Alternative:** Satu aksi unduh semua dengan label eksplisit.

**Reason:** Scope dihitung dari sumber yang sama dengan unduhan. Dua pilihan nama cakupan dan hitungan memberi kontrol pada tugas snapshot dan berbagi subset.

**Test:** CSV/XLSX row count, scope and fields. Ganti status atau pencarian, buka ekspor lagi, periksa hitungan dan isi CSV/XLSX.

**Id:** blueprint:interactions:3

**Verdict:** accept

**Artifact Sha256:** 4ec31c74c02d9096e9d9877441d2b5ee58cd88fc54cc079eb98a07fd2e972a58

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/impor-angka.json

**Evidence:** Harga kosong, abc dan 18.000 mendapat status Valid pada pratinjau.

**Challenge:** Pembaca dapat mengubah angka berformat lokal atau menunjuk baris yang salah.

**Alternative:** Terima hanya template terstandar dan tolak file secara keseluruhan saat salah.

**Reason:** Preview mempertahankan nomor, nilai mentah lengkap dan nilai kirim. Header dan nilai mentah diperiksa secara eksplisit. Pratinjau mengungkap nilai kirim dan membolehkan subset setelah konfirmasi.

**Test:** Parser actual fixtures, blank/abc, zero explicit, blank row, invalid raw fields. Masukkan header tertukar, baris kosong di tengah, harga 0, abc dan 18.000. Cocokkan row, pesan dan payload.

**Id:** blueprint:interactions:4

**Verdict:** accept

**Artifact Sha256:** 463b6448e1ed9090c9d6953cdf498ca0f7368ac0ad84bc018e56a89f7c4fb97a

---
**Artifact:** web/app/business-submenus.tsx

**Evidence:** Pada 1904–1915 loop impor mengubah jumlah sukses/gagal tanpa merekam ID baris atau jenis kegagalan.

**Challenge:** Respons hilang setelah penyimpanan dapat mengakibatkan duplikasi saat pengulangan.

**Alternative:** Batalkan retry dari UI dan serahkan semua kegagalan kepada operator.

**Reason:** Operasi yang belum terkonfirmasi dipisahkan dari lampiran siap unggah ulang. Pisahkan penolakan pasti dari hasil belum terkonfirmasi. Hanya penolakan pasti masuk file untuk dicoba lagi.

**Test:** Controlled partial failure, interruption, failed-only file and reconciliation. Simulasikan sukses, penolakan dan putus setelah kirim. Buktikan dua hasil terakhir masuk kategori berbeda.

**Id:** blueprint:interactions:5

**Verdict:** accept

**Artifact Sha256:** 781f96c3d5b1353f8d62b37ebc73a0f4f45e928fa43785c6950e48e5a397a7b0

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/cakupan.json

**Evidence:** Saat Arsip kosong, Bulk Edit (1) dan Batal Pilihan masih terlihat.

**Challenge:** Peralihan filter atau perubahan data dapat menyebabkan target tersembunyi atau selisih usang.

**Alternative:** Cakupan lintas filter dengan penghitung target tersembunyi.

**Reason:** ID target, snapshot dan diff harga ditampilkan sebelum perubahan. Pilihan bertahan lintas halaman dalam filter yang sama. Pindah konteks mengosongkan pilihan dan snapshot mengikat konfirmasi.

**Test:** Blank price, hidden selection, missing ID, mixed state, partial failure. Pilih dua dari halaman berbeda, ganti filter, lalu coba perubahan nilai dan target saat konfirmasi.

**Id:** blueprint:interactions:6

**Verdict:** accept

**Artifact Sha256:** 4ec31c74c02d9096e9d9877441d2b5ee58cd88fc54cc079eb98a07fd2e972a58

---
**Artifact:** web/app/business-submenus.tsx

**Evidence:** Pemanggilan pricing di 1102, archive/unarchive di 1123, foto memakai actorId/workspaceId di 1743.

**Challenge:** UI bisa memberi kesan semua atribut dapat ditulis atau foto tersedia lintas perangkat.

**Alternative:** Tambahkan editor atribut dan sinkronisasi foto.

**Reason:** Cakupan perangkat disebutkan dan foto kosong punya fallback yang konsisten. Label tindakan menyatakan operasi yang sudah terhubung. Batas perizinan dan penyimpanan foto terbaca.

**Test:** No photo, local change, reload and separate profile. Baca detail dengan peran terbatas dan buka katalog dari profil browser kedua setelah memilih foto di lingkungan uji.

**Id:** blueprint:interactions:7

**Verdict:** accept

**Artifact Sha256:** 781f96c3d5b1353f8d62b37ebc73a0f4f45e928fa43785c6950e48e5a397a7b0

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/cakupan.json

**Evidence:** Aktif (30), delapan baris dan tanpa tombol halaman.

**Challenge:** Pagination masih bisa membuat hasil terakhir tak terjangkau setelah arsip.

**Alternative:** Tampilkan semua baris untuk katalog kecil.

**Reason:** Tabel dan daftar berbagi model serta handler. Reuse lintas studio bersyarat pada semantik yang sama. Komponen punya navigasi eksplisit. Reset/clamp menjaga halaman valid saat jumlah berubah.

**Test:** Reuse only if catalog/inventory/transactions share semantics; test table/list, permissions and data reachability. Mulai halaman terakhir, ubah filter dan coba jangkau item ke-9 tanpa pencarian.

**Id:** blueprint:components:1

**Verdict:** accept

**Artifact Sha256:** 4ec31c74c02d9096e9d9877441d2b5ee58cd88fc54cc079eb98a07fd2e972a58

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/interaksi.json

**Evidence:** Fokus Tambah masih pada pemicu, Tab berpindah ke Aktif (30), Escape menyisakan dialog.

**Challenge:** Menu sekunder dapat menyembunyikan tindakan yang berulang. Dialog dapat memindahkan fokus ke latar.

**Alternative:** Semua tindakan sebagai tombol langsung dengan satu drawer yang tetap.

**Reason:** Primitif dialog dan menu digunakan dengan fokus, izin dan tindakan yang jelas. Harga tetap langsung saat muat, menu sempit berlabel, dialog terbuka sesuai tugas dan punya jalur pemulihan fokus.

**Test:** Keyboard/focus, narrow width, no unsupported action or accidental mutation. Ubah dua harga dengan keyboard, tutup dengan Escape lalu periksa posisi fokus.

**Id:** blueprint:components:2

**Verdict:** accept

**Artifact Sha256:** 94c5fe39db8e63aec4a7ef8f0a0727bc088fdea27d14db4f99695fd798756a1e

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/cakupan.json

**Evidence:** Pencarian memberi satu hasil dan CSV berisi 30 baris.

**Challenge:** Lingkup tersimpan pada popup bisa kedaluwarsa jika filter bergerak.

**Alternative:** Satu aksi unduh semua dengan label eksplisit.

**Reason:** Transfer memakai pembaca format yang ada. Scope eksplisit tidak membutuhkan API baru. Dua pilihan nama cakupan dan hitungan memberi kontrol pada tugas snapshot dan berbagi subset.

**Test:** CSV/XLSX scope and header tests; permission and error handling. Ganti status atau pencarian, buka ekspor lagi, periksa hitungan dan isi CSV/XLSX.

**Id:** blueprint:components:3

**Verdict:** accept

**Artifact Sha256:** 4ec31c74c02d9096e9d9877441d2b5ee58cd88fc54cc079eb98a07fd2e972a58

---
**Artifact:** web/app/business-submenus.tsx

**Evidence:** Pada 1904–1915 loop impor mengubah jumlah sukses/gagal tanpa merekam ID baris atau jenis kegagalan.

**Challenge:** Respons hilang setelah penyimpanan dapat mengakibatkan duplikasi saat pengulangan.

**Alternative:** Batalkan retry dari UI dan serahkan semua kegagalan kepada operator.

**Reason:** Model baris membawa provenance dan outcome khusus sebelum dirender pada UI. Pisahkan penolakan pasti dari hasil belum terkonfirmasi. Hanya penolakan pasti masuk file untuk dicoba lagi.

**Test:** Parser fixtures and controlled operation outcomes; no false success or lost raw data. Simulasikan sukses, penolakan dan putus setelah kirim. Buktikan dua hasil terakhir masuk kategori berbeda.

**Id:** blueprint:components:4

**Verdict:** accept

**Artifact Sha256:** 781f96c3d5b1353f8d62b37ebc73a0f4f45e928fa43785c6950e48e5a397a7b0

---
**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/cakupan.json

**Evidence:** Saat Arsip kosong, Bulk Edit (1) dan Batal Pilihan masih terlihat.

**Challenge:** Peralihan filter atau perubahan data dapat menyebabkan target tersembunyi atau selisih usang.

**Alternative:** Cakupan lintas filter dengan penghitung target tersembunyi.

**Reason:** Controller mengikat pilihan kepada filter serta memeriksa target sebelum konfirmasi. Pilihan bertahan lintas halaman dalam filter yang sama. Pindah konteks mengosongkan pilihan dan snapshot mengikat konfirmasi.

**Test:** State transitions after filters/status, missing targets, per-item diff and partial result. Pilih dua dari halaman berbeda, ganti filter, lalu coba perubahan nilai dan target saat konfirmasi.

**Id:** blueprint:components:5

**Verdict:** accept

**Artifact Sha256:** 4ec31c74c02d9096e9d9877441d2b5ee58cd88fc54cc079eb98a07fd2e972a58

### Reconciliation
---
**Id:** F-10949969f33b

**Severity:** major

**Resolution:** planned

### Decision Ids
- D-CAT-GRID
**Reason:** Potongan harga dan aksi terlihat pada tangkapan ponsel. Tabel sampai 901 px pada viewport 390 px.

**Evidence:** Pada 390 px dokumen selebar 390 px dan tabel selebar 901 px. Pada desktop tabel 1094 px.

**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/catalog-390.json

**Test:** Bandingkan harga dan margin dua produk pada 390 dan 768 px. Ukur clipping, pencarian dan perpindahan mode.

**Artifact Sha256:** c9f4bf01b3ceaa25210a936140f21123e6895a2de32878590471c198f926c174

---
**Id:** F-1ff22e577ae3

**Severity:** minor

**Resolution:** planned

### Decision Ids
- D-CAT-ACTIONS
**Reason:** Kontrol berulang pada baris desktop menekan ruang pembanding. Pertahankan tindakan harga dengan prioritas dan menu sekunder.

**Evidence:** Fokus Tambah masih pada pemicu, Tab berpindah ke Aktif (30), Escape menyisakan dialog.

**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/interaksi.json

**Test:** Ubah dua harga dengan keyboard, tutup dengan Escape lalu periksa posisi fokus.

**Artifact Sha256:** 94c5fe39db8e63aec4a7ef8f0a0727bc088fdea27d14db4f99695fd798756a1e

---
**Id:** F-9baef274573c

**Severity:** major

**Resolution:** planned

### Decision Ids
- D-CAT-CONTRACT
**Reason:** Kontrak frontend memperlihatkan pricing/archive/unarchive dan impor berbaris. Demo membuktikan dialog serta preview; persistensi mutasi masuk tes penerimaan.

**Evidence:** Pemanggilan pricing di 1102, archive/unarchive di 1123, foto memakai actorId/workspaceId di 1743.

**Artifact:** web/app/business-submenus.tsx

**Test:** Baca detail dengan peran terbatas dan buka katalog dari profil browser kedua setelah memilih foto di lingkungan uji.

**Artifact Sha256:** 781f96c3d5b1353f8d62b37ebc73a0f4f45e928fa43785c6950e48e5a397a7b0

---
**Id:** F-f870dbc6e73f

**Severity:** major

**Resolution:** planned

### Decision Ids
- D-CAT-REACH
**Reason:** Delapan dari 30 produk terlihat tanpa navigasi. Tambahkan rentang dan navigasi nyata.

**Evidence:** Aktif (30), delapan baris dan tanpa tombol halaman.

**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/cakupan.json

**Test:** Mulai halaman terakhir, ubah filter dan coba jangkau item ke-9 tanpa pencarian.

**Artifact Sha256:** 4ec31c74c02d9096e9d9877441d2b5ee58cd88fc54cc079eb98a07fd2e972a58

---
**Id:** F-48dbf6718239

**Severity:** critical

**Resolution:** planned

### Decision Ids
- D-CAT-IMPORT-VALIDATE
**Reason:** Preview menerima tiga input bermasalah. Validasi bentuk mendahului konversi.

**Evidence:** Harga kosong, abc dan 18.000 mendapat status Valid pada pratinjau.

**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/impor-angka.json

**Test:** Masukkan header tertukar, baris kosong di tengah, harga 0, abc dan 18.000. Cocokkan row, pesan dan payload.

**Artifact Sha256:** 463b6448e1ed9090c9d6953cdf498ca0f7368ac0ad84bc018e56a89f7c4fb97a

---
**Id:** F-ddb00d8c1397

**Severity:** major

**Resolution:** planned

### Decision Ids
- D-CAT-ACTIONS
**Reason:** Tab fokus ke latar saat dialog masih terbuka. Terapkan lifecycle fokus native pada dialog.

**Evidence:** Fokus Tambah masih pada pemicu, Tab berpindah ke Aktif (30), Escape menyisakan dialog.

**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/interaksi.json

**Test:** Ubah dua harga dengan keyboard, tutup dengan Escape lalu periksa posisi fokus.

**Artifact Sha256:** 94c5fe39db8e63aec4a7ef8f0a0727bc088fdea27d14db4f99695fd798756a1e

---
**Id:** F-71eb000565e8

**Severity:** major

**Resolution:** planned

### Decision Ids
- D-CAT-EXPORT
**Reason:** Satu hasil pencarian menghasilkan 30 baris CSV. Label dan perhitungan harus memakai sumber yang sama.

**Evidence:** Pencarian memberi satu hasil dan CSV berisi 30 baris.

**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/cakupan.json

**Test:** Ganti status atau pencarian, buka ekspor lagi, periksa hitungan dan isi CSV/XLSX.

**Artifact Sha256:** 4ec31c74c02d9096e9d9877441d2b5ee58cd88fc54cc079eb98a07fd2e972a58

---
**Id:** F-6cfe225d686a

**Severity:** major

**Resolution:** planned

### Decision Ids
- D-CAT-BATCH
**Reason:** Tab Arsip kosong masih menampilkan Bulk Edit (1). Ikat pilihan pada konteks filter.

**Evidence:** Saat Arsip kosong, Bulk Edit (1) dan Batal Pilihan masih terlihat.

**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/cakupan.json

**Test:** Pilih dua dari halaman berbeda, ganti filter, lalu coba perubahan nilai dan target saat konfirmasi.

**Artifact Sha256:** 4ec31c74c02d9096e9d9877441d2b5ee58cd88fc54cc079eb98a07fd2e972a58

---
**Id:** F-326d3da5cf5b

**Severity:** major

**Resolution:** planned

### Decision Ids
- D-CAT-IMPORT-VALIDATE
**Reason:** Posisi fisik hilang setelah filtering parser. Simpan posisi sebelum pembersihan.

**Evidence:** Harga kosong, abc dan 18.000 mendapat status Valid pada pratinjau.

**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/impor-angka.json

**Test:** Masukkan header tertukar, baris kosong di tengah, harga 0, abc dan 18.000. Cocokkan row, pesan dan payload.

**Artifact Sha256:** 463b6448e1ed9090c9d6953cdf498ca0f7368ac0ad84bc018e56a89f7c4fb97a

---
**Id:** F-16a886be2c10

**Severity:** major

**Resolution:** planned

### Decision Ids
- D-CAT-IMPORT-RECOVERY
**Reason:** Hasil agregat tidak memulihkan identitas baris. Tandai penolakan pasti dan hasil belum terkonfirmasi.

**Evidence:** Pada 1904–1915 loop impor mengubah jumlah sukses/gagal tanpa merekam ID baris atau jenis kegagalan.

**Artifact:** web/app/business-submenus.tsx

**Test:** Simulasikan sukses, penolakan dan putus setelah kirim. Buktikan dua hasil terakhir masuk kategori berbeda.

**Artifact Sha256:** 781f96c3d5b1353f8d62b37ebc73a0f4f45e928fa43785c6950e48e5a397a7b0

---
**Id:** F-e16d77420d6e

**Severity:** minor

**Resolution:** planned

### Decision Ids
- D-CAT-SORT
**Reason:** Hybrid adalah tipe yang ada. Tambahkan opsi Kombinasi pada filter master.

**Evidence:** Filter goods/service diterapkan pada 1090. UI tipe pada sekitar 1310 hanya mengekspos dua tipe spesifik.

**Artifact:** web/app/business-submenus.tsx

**Test:** Urutkan fixture nilai null dan nol dengan peran terbatas dan pilih filter Kombinasi.

**Artifact Sha256:** 781f96c3d5b1353f8d62b37ebc73a0f4f45e928fa43785c6950e48e5a397a7b0

---
**Id:** F-338d219f7320

**Severity:** major

**Resolution:** planned

### Decision Ids
- D-CAT-BATCH
**Reason:** Harga tiap target dihitung saat eksekusi. Tampilkan hasil formula yang sama dalam snapshot preview.

**Evidence:** Saat Arsip kosong, Bulk Edit (1) dan Batal Pilihan masih terlihat.

**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/cakupan.json

**Test:** Pilih dua dari halaman berbeda, ganti filter, lalu coba perubahan nilai dan target saat konfirmasi.

**Artifact Sha256:** 4ec31c74c02d9096e9d9877441d2b5ee58cd88fc54cc079eb98a07fd2e972a58

---
**Id:** F-8f496afe2aa0

**Severity:** major

**Resolution:** planned

### Decision Ids
- D-CAT-GRID
**Reason:** Temuan historis 1134 px tetap terbuka sebagai tes penerimaan. Bukti terkini 768 dan 390 px menunjukkan kendala ruang sejenis, lebar 1134 belum diuji ulang.

**Evidence:** Pada 390 px dokumen selebar 390 px dan tabel selebar 901 px. Pada desktop tabel 1094 px.

**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/catalog-390.json

**Test:** Bandingkan harga dan margin dua produk pada 390 dan 768 px. Ukur clipping, pencarian dan perpindahan mode.

**Artifact Sha256:** c9f4bf01b3ceaa25210a936140f21123e6895a2de32878590471c198f926c174

---
**Id:** F-98fe1c35370e

**Severity:** minor

**Resolution:** deferred

### Decision Ids
_Not recorded._

**Reason:** Filter stok menipis membutuhkan definisi. Tanpa foto juga memiliki cakupan perangkat karena foto lokal. Keduanya peningkatan kandidat, bukan kebutuhan untuk alur audit yang disepakati.

**Evidence:** Filter goods/service diterapkan pada 1090. UI tipe pada sekitar 1310 hanya mengekspos dua tipe spesifik.

**Artifact:** web/app/business-submenus.tsx

**Test:** Urutkan fixture nilai null dan nol dengan peran terbatas dan pilih filter Kombinasi.

**Artifact Sha256:** 781f96c3d5b1353f8d62b37ebc73a0f4f45e928fa43785c6950e48e5a397a7b0

---
**Id:** F-b678dea5bc6c

**Severity:** minor

**Resolution:** planned

### Decision Ids
- D-CAT-GRID
**Reason:** Catatan reviewer sebelumnya menyebut tindakan terpotong saat kontainer sempit. Kontrak responsif memasukkan pengujian regresi 1134 px.

**Evidence:** Pada 390 px dokumen selebar 390 px dan tabel selebar 901 px. Pada desktop tabel 1094 px.

**Artifact:** docs/design-intelligence/catalog-2a358d8de396/evidence/catalog-390.json

**Test:** Bandingkan harga dan margin dua produk pada 390 dan 768 px. Ukur clipping, pencarian dan perpindahan mode.

**Artifact Sha256:** c9f4bf01b3ceaa25210a936140f21123e6895a2de32878590471c198f926c174

### Counterproposal
**Paradigm:** Tabel semantik penuh dengan kolom identitas tetap dan detail terbuka sesuai tugas

**Benefit:** Perbandingan biaya, harga, margin dan stok tetap sejajar di semua ukuran.

**Drawback:** Pada 390 px operator perlu menggulir untuk mencapai kolom serta tindakan dan kehilangan informasi sekitar.

**Why Not Selected:** Geometri tabel saat ini 901 px di viewport 390 px. Daftar ringkas mengutamakan pembacaan harga serta akses tindakan. Tabel penuh tersedia pada mode Bandingkan dengan filter dan halaman yang sama.

