# Audit dan rancangan katalog Produk & Jasa

FDIE V4 `2a358d8de396`, revisi 5. Audit baseline selesai dan rancangan lulus strict review. Implementasi menunggu persetujuan Product Owner.

## Temuan utama

| Temuan | Dampak | Bukti |
| --- | --- | --- |
| Pratinjau impor meloloskan harga kosong, `abc`, dan `18.000` | Pemilik bisa memasukkan harga berbeda dari maksudnya | [Hasil pratinjau](evidence/impor-angka.json) |
| Daftar awal hanya menampilkan 8 dari 30 produk aktif tanpa kontrol halaman | Pemilik perlu mengetahui nama untuk mencari produk di luar daftar awal | [Pengukuran daftar](evidence/cakupan.json) |
| Pencarian menyisakan satu produk, ekspor tetap memuat 30 baris | Pengguna sulit memperkirakan data yang akan dibagikan | [Pengukuran ekspor](evidence/cakupan.json) |
| Pilihan dari tab Aktif masih muncul di tab Arsip yang kosong | Pilihan massal bisa menyasar produk di luar layar | [Arsip dengan pilihan aktif](evidence/arsip-pilihan.png) |
| Fokus tertinggal di belakang dialog Tambah dan Impor | Pengguna keyboard dapat berpindah ke kontrol halaman saat dialog terbuka | [Rekam fokus](evidence/interaksi.json) |
| Tabel selebar 901 px pada layar 390 px | Harga per satuan terpotong dan aksi berada di luar bidang awal | [390 px](evidence/catalog-390.png), [768 px](evidence/catalog-768.png), [1440 px](evidence/desktop.png) |

## Rancangan terpilih

Gunakan tabel untuk membandingkan harga, biaya satuan, margin, dan stok. Di ruang sempit, tampilkan daftar yang menjaga nama dan harga per satuan terbaca. Aksi tetap tersedia melalui menu berlabel. Mode **Bandingkan** mempertahankan filter dan halaman saat beralih ke tabel. **Tambah produk/jasa** membuka formulir saat dibutuhkan.

| Ruang | Urutan dari atas | Isi utama |
| --- | --- | --- |
| Kontainer lebar | Produk & Jasa, Tambah, Impor, Ekspor. Lalu Aktif/Arsip, pencarian, filter tipe, dan urutan. | Tabel dengan nama sebagai akses detail, kolom angka sejajar, tindakan harga langsung, dan rentang hasil di bawah. |
| Kontainer sempit | Judul dan Tambah. Pencarian selebar kontainer. Aktif/Arsip, filter, urutan, Bandingkan, dan tindakan file dengan label. | Daftar dengan nama, harga per satuan, dan menu tindakan. Biaya, margin dan stok tersedia melalui Detail atau Bandingkan. |
| Pratinjau impor | File dan lembar, hitungan siap impor dan perlu perbaikan. | Nomor fisik, nilai sumber, nilai yang akan dikirim, dan alasan kesalahan. Hasil akhir menampilkan status tiap baris. |
| Konfirmasi massal | Cakupan pilihan dan tindakan. | Nama target, harga lama dan baru bila relevan, serta konfirmasi. Perubahan filter/status menghapus pilihan. |

Batas lebar mengikuti ukuran kontainer dan label yang diukur. Ritme awal desktop 40–44 px per baris. Tema dan token mengikuti MarketStudio. Status memakai kata, angka memakai digit tabular, dan tanda fokus terlihat segera.

Dua keputusan desain yang masih perlu uji tugas adalah penggunaan daftar sebagai tampilan awal pada ponsel dan penempatan **Ubah harga** dalam menu saat ruang sempit. Gunakan dua tugas untuk menilainya. Temukan harga satu produk, lalu bandingkan margin dua produk. Ukur apakah pengguna memilih record yang tepat, bisa membaca satuannya dan menemukan tindakan tanpa kehilangan konteks.

## Dokumen FDIE

1. [Perilaku dan alur pengguna](01-USER-BEHAVIOR.md)
2. [Riset referensi](02-REFERENCE-RESEARCH.md)
3. [Pola komponen dan kemampuan frontend](03-COMPONENT-INTELLIGENCE.md)
4. [Matriks skenario](04-SCENARIO-MATRIX.md)
5. [Temuan dan akar masalah](05-ROOT-CAUSE-ANALYSIS.md)
6. [Alternatif paradigma](06-DESIGN-EXPLORATION.md)
7. [Blueprint visual](07-VISUAL-BLUEPRINT.md)
8. [Blueprint interaksi](08-INTERACTION-BLUEPRINT.md)
9. [Arsitektur komponen adaptif](09-COMPONENT-ARCHITECTURE.md)
10. [Catatan keputusan dan asumsi](10-DESIGN-DECISIONS.md)
11. [Strict review](11-STRICT-REVIEW.md)
12. [Bukti verifikasi dan keterbatasan](12-VERIFICATION.md)
13. [Blueprint terstruktur](blueprint.json)

Audit memakai satu workspace demo sintetis dengan akses pemilik usaha di Chromium pada 390, 768, dan 1440 px. Pratinjau dan unduhan CSV diperiksa tanpa perubahan produk. Persistensi mutasi, XLSX, seluruh tema dan izin, perangkat fisik, serta tugas bersama pengguna masih perlu bukti. Temuan historis di 1134 px tetap masuk kriteria regresi.
