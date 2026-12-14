# Checkpoint penyelesaian produk

Baseline Product Owner adalah 40 PASS, 50 PARTIAL, dan 8 BLOCKED dari 98 kriteria. Checkpoint ini menambahkan bukti untuk alur di bawah. Target 89/98 dan release gate produksi masih terbuka.

- **Spreadsheet S13–S15.** Grid katalog membuat produk dan jasa lewat worker impor, membaca katalog server, mengisi harga jual dari dropdown, serta memakai perintah domain yang sama dengan Business Studio untuk harga dan arsip. Tab resmi tetap terlindungi. Progres berasal dari jumlah baris yang diproses worker. Koreksi memakai indeks baris asal agar baris sukses tidak diproses ulang.
- **Pemulihan impor.** Tab browser menyimpan pengiriman aktif per akun dan workspace. Setelah respons hilang, pengiriman diteruskan dengan kunci yang sama. Backend menolak kunci yang dipakai untuk payload lain. Jika job terminal gagal sebagian, periksa job sebelum mengirim ulang. Pekerjaan yang belum pasti tidak dikirim sebagai batch baru. Job terminal dapat diperiksa ulang setelah percobaan ulang admin dengan ID yang sama. Pengguna juga bisa memuat ulang katalog dan mengakhiri impor dengan draf kosong. Pemulihan dari perangkat lain belum tercakup.
- **Creative P09/P10.** Draft dapat direvisi pada judul, headline, dan caption. V3 dan proxy mengunduh SVG atau PNG yang diikat ke versi, revisi, format, dan SHA-256 pratinjau. Ukuran ekspor saat ini 640 × 800. Antrean gambar memakai gaya sintetis yang dipilih. Foto katalog, instruksi bebas, dan teks promosi tidak diteruskan oleh jalur sintetis tersebut.
- **Kuota.** Pembersihan retensi mempertahankan agregat historis dengan reservasi terbuka. Pemulihan job memakai hubungan dispatch dan reservasi yang ada. Untuk data historis tanpa kaitan dispatch, verifikasi bukti hasil per reservasi sebelum menyelesaikan melalui layanan kuota dalam transaksi. Jangan menebak status provider berdasarkan umur reservasi. Pengujian memakai fixture. Data produksi tidak diubah.

## Bukti

- Chromium dengan Next.js, FastAPI, dan worker terpisah. Impor parsial, koreksi, pengisian harga, ubah harga, arsip, respons POST terputus, reload, penggunaan ulang job, dan lebar layar 390 px diuji. Untuk Creative, Chromium menyimpan serta merevisi draft dan mengunduh kedua format.
- Suite SQLite menjalankan 301 tes dengan 265 lulus dan 36 dilewati. Tes transport membandingkan bytes ekspor dengan bytes pratinjau serta menolak versi lama dan akses lintas workspace. PostgreSQL 17 menjalankan 38 tes dengan batas gabungan 2 vCPU dan 2 GB.
- Build produksi Next.js lulus pada checkpoint integrasi. Perubahan pemulihan terakhir lulus TypeScript dan Chromium.
- Review independen menemukan risiko duplikasi setelah respons hilang, replay kunci dengan payload berbeda, dan tab harga kosong yang hilang saat paste. Kasus-kasus tersebut diuji setelah perbaikan.
- Uji chat live mengirim satu pesan sintetis. Provider menolak kredensial dan API mengembalikan `503 chat_provider_unauthorized`. Vision, pengeditan foto, pelepasan background, kualitas poster foto asli, dan hasil streaming live masih terbuka.

Tidak ada migrasi baru. Untuk rollback, balik perubahan feature dan route pada batch ini. Job dan catatan domain yang telah terbentuk tetap menjadi data aplikasi. Deployment tidak dilakukan.
