# Batch berdasarkan acceptance

Rekap [98 kriteria](02-acceptance.csv) menjadi 44 PASS-class, 49 PARTIAL, dan 5 BLOCKED. Target 89/98 masih terbuka. Klasifikasi awal 52 kriteria ada di [checkpoint sebelumnya](09-remaining-core.md).

| Batch lokal | Bukti selesai | Batas tersisa |
|---|---|---|
| Transaksi dan laporan | S13 memperoleh perintah pembalikan dan bukti domain, API, serta UI. | Penjualan stok lama tanpa alokasi, pembelian dengan ketergantungan, dan CRUD sumber lain menjaga S13 tetap PARTIAL. |
| Impor dan referensi Spreadsheet | S17 dan S14 lulus dengan worker, 100 baris, hasil per baris, serta dua workspace. | Penguncian lintas tab aktif S18 masih perlu bukti. |
| Sumber angka resmi | S08 lulus dengan proyeksi server, adapter, dan klik sel di Chromium. | Cakupan AutoFit dan reorder tetap pada S05 dan S02. |
| Intelligence dan Creative | I08, P07, dan P08 bisa dikerjakan lokal melalui penegakan replay dan uji komposisi atau layer. | Belum ada promosi pada batch ini. I09 dan media live tetap memerlukan kredensial yang berlaku untuk bukti lengkap. |

Kriteria yang memerlukan CI SHA, perangkat fisik, provider live, atau runtime produksi tetap terbuka. Tidak ada deployment.

## Pembalikan transaksi

Perintah pembalikan membatasi aksi ke pemilik usaha dengan akses transaksi dan keuangan. Mutasi stok juga memerlukan izin persediaan. Stok, batch FEFO, kas, riwayat dan kunci idempotensi disimpan atomik. Laporan harian dan rentang memperhitungkan penjualan pembalik pada tanggal koreksi. Jumlah transaksi asli tetap menggambarkan jumlah pencatatan historis. Laporan PostgreSQL memakai satu snapshot agar komit yang bersamaan tidak membelah pandangan kas dan stok.

Penjualan baru menyimpan kuantitas per batch pada audit pencatatan. Penjualan stok lama tanpa jejak tersebut ditolak. Pembelian dengan mutasi stok berikutnya atau batch yang telah dipakai juga ditolak agar nilai persediaan tidak direkayasa. Pengganti transaksi dapat dicatat melalui perintah pencatatan yang sudah ada. Migrasi 0029 menolak rollback skema jika ada pembalikan. Untuk rollback aplikasi, pertahankan tabel dan data pembalikan.

Regresi SQLite menguji kegagalan mutasi kas setelah pemrosesan stok, retry, konflik payload, akses lintas tenant, dan laporan harian/rentang. Regresi PostgreSQL menguji dua permintaan paralel dengan kunci sama, pemulihan dua batch asal, kas dan HPP. Review independen memicu penggunaan satu snapshot laporan dan perbaikan label pembalikan pada ledger.

## Catatan historis 9Router lokal

Langkah berikut opsional jika pengembang memilih 9Router lokal. Release gate memakai konektivitas, autentikasi, dan inferensi provider yang disetujui dari runtime target.

Docker Compose saat diperiksa memakai bridge `br-69e8eb42a450`, subnet `172.18.0.0/16`, dan gateway `172.18.0.1`. Alias host sebelumnya menunjuk `172.17.0.1`. Kedua alamat mengalami timeout dari container. Router mendengar pada TCP 20128, dan probe host sebelumnya memperoleh 401. Sudo noninteraktif membutuhkan otorisasi administrator, sehingga penyebab firewall belum terkonfirmasi.

Administrator perlu memeriksa paket SYN pada bridge dan aturan INPUT firewall host untuk koneksi ke TCP 20128. Bila aturan host menolak, izinkan hanya trafik dari bridge dan subnet MarketStudio ke alamat gateway bridge pada port tersebut. Tetapkan alias `host.docker.internal` ke gateway bridge aktual melalui override Compose lokal, lalu buat ulang hanya container backend jika diperlukan. Verifikasi alur TCP dari container terlebih dahulu. Uji inference baru setelah Bearer key valid tersedia. Tidak ada perubahan pada firewall, jaringan, atau kredensial host pada batch ini.

## Checkpoint AI tanpa ketergantungan gateway

Compose tidak menetapkan URL, model, atau alias host 9Router. Admin menyimpan konfigurasi pesan, gambar, model per capability, dan provider cadangan chat. Migrasi 0030 menambah slot cadangan. Fixture HTTP lokal mencakup OpenAI-compatible, Gemini native, dan Anthropic native. Gemini mempertahankan tanda tangan tool call saat putaran berikutnya. Tes transport memeriksa izin eksplisit dan isolasi workspace saat foto katalog dikirim untuk vision.

Fallback lintas provider berlaku untuk chat. Vision foto mengirim data hanya ke provider yang dikonfigurasi dan disetujui. Fallback gambar, pilihan provider vision terpisah, dan header autentikasi kustom belum tersedia. Status produksi tetap dibekukan. Validasi live memerlukan endpoint, kredensial, dan model yang disetujui dari runtime target. Rekap tetap 44 PASS-class, 49 PARTIAL, dan 5 BLOCKED.

Verifikasi checkpoint mencakup 72 tes terfokus, suite lokal 309 tes (271 lulus, 38 dilewati), 40 tes PostgreSQL 17 pada checkpoint migrasi, TypeScript, dan `git diff --check`. Seluruh verifikasi provider menggunakan fixture lokal.

### Rotasi kredensial provider

Simpan kunci Fernet di pengelola rahasia dalam `MARKETSTUDIO_AI_CONFIG_KEYS` pada API dan worker. Untuk memperbarui kredensial plaintext, isi kunci lalu simpan ulang setiap konfigurasi Admin dengan alasan dan konfirmasi. Simpan tanpa mengisi ulang kolom API key bila endpoint dan jenis provider tetap sama. Untuk rotasi, masukkan kunci baru di urutan pertama dan pertahankan kunci lama di urutan berikutnya sampai semua konfigurasi berhasil disimpan ulang dan diuji. Pertahankan kunci yang sesuai untuk restore backup. Provider dengan kredensial yang gagal dibuka tetap dinonaktifkan. Verifikasi cutover produksi masih terbuka.

### Rekonsiliasi reservasi historis

Gunakan `python -m app.admin_cli reconcile-ai-quota --admin-id … --reservation-id … --outcome committed|refunded --evidence-sha256 …` untuk pemeriksaan tanpa perubahan. Berikan bukti provider yang sudah diverifikasi per reservasi dan token yang dilaporkan jika ada. Tambahkan `--apply` hanya setelah operator menyetujui hasil tersebut. Perintah menolak reservasi baru dan reservasi yang masih terkait dispatch, serta mencatat hash bukti tanpa menyimpan isinya. Uji memakai fixture. Rekonsiliasi produksi memerlukan bukti dari operator.
