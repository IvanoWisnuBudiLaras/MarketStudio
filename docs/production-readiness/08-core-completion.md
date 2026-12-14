# Checkpoint fitur inti — 12 Desember 2026

Rekap [98 kriteria](02-acceptance.csv) mencatat 41 PASS-class, 52 PARTIAL, dan 5 BLOCKED. PASS-class mencakup status PASS, PASS_TERMINAL, dan PASS_CONTRACT. Status kontrak dibatasi bukti fixture. Target 89/98 dan release gate produksi masih terbuka.

## Creative Studio

- Draft mengambil foto asli dari katalog server, menormalkan orientasi dan ukuran, membuang metadata, lalu menyimpan snapshot PNG terkait produk dan workspace. JPEG, PNG, dan WebP statis didukung. Sumber katalog tetap tersimpan terpisah.
- Mode Otomatis memakai brief latar studio. Mode Detail memakai pilihan efek embun, bercak air, tekstur, pencahayaan, kilauan, dan bayangan. Hanya efek latar yang diteruskan setelah persetujuan. Worker dan kuota satu poster per pengguna per hari tetap digunakan. Foto dan teks dibuat sebagai layer terpisah dari hasil provider.
- Posisi dan skala foto, layer latar, judul, headline, caption, harga atau diskon, dan ajakan dapat disimpan sebagai revisi. Ekspor SVG dan PNG tetap terikat format, revisi, dan hash pratinjau melalui layanan sebelumnya.
- Alternatif foto yang berubah mengikuti katalog ditolak agar revisi tetap dapat dibuka saat foto katalog berubah atau dihapus. Snapshot DB dipilih agar backup membawa foto draft. Pembingkaian latar mengikuti rasio sumber. Mutu visual model live, vision, instruksi bebas, pelepasan background, kanvas bebas, dan undo/redo masih terbuka.

## AI dan data

- Probe pada image backend Docker memakai Bearer pada `/v1/chat/completions` dan model `ag/gemini-4-hydrogen-low`. Jalur bridge ke `host.docker.internal:20128` timeout. Probe dengan jaringan host ke loopback dari image yang sama mencapai 9Router dan menerima HTTP 401. Perlu akses bridge yang berfungsi dan Bearer key 9Router yang berlaku untuk model tersebut. Tidak ada kredensial pada hasil probe.
- Provider cadangan yang salah konfigurasi tidak menghalangi provider utama yang sehat. 401/429 tetap menghentikan percobaan. Fixture dua provider memverifikasi penggunaan kredensial terpisah dan streaming dari provider cadangan.
- Intelligence memuat lembar kustom, menampilkan agregat angka literal, membuat rumus terbatas, dan menambah kolom setelah konfirmasi pengguna. Simpan memakai guard revisi dan izin Spreadsheet yang sudah ada. Pembuatan usulan tindakan oleh model masih terbuka.
- Grid mencatat pembelian stok dan penjualan tunai melalui endpoint Business Studio. Pengiriman yang belum pasti menggunakan kembali kunci idempotensi dalam sesi tab. Lembar resmi adalah hasil domain. Domain belum menyediakan perintah koreksi atau pembatalan untuk transaksi yang diminta, sehingga pengeditan langsung atas transaksi tercatat tidak tersedia. Angka resmi tetap terlindungi.

## Verifikasi dan rollback

- Suite terfokus menjalankan 72 tes, 71 lulus dan satu dilewati. TypeScript lulus.
- PostgreSQL 17 pada lingkungan terisolasi menjalankan 39 tes. Migrasi 0028 dan guard rollback diuji. Untuk rollback aplikasi, pertahankan kolom snapshot. Rollback skema memerlukan migrasi atau ekspor snapshot yang masih dirujuk draft dan penghentian jalur tulis. Migrasi menolak penghapusan kolom ketika snapshot masih ada.
- Chromium menguji snapshot JPEG, revisi posisi/skala dan harga, pratinjau; ringkasan angka, rumus dan kolom; pembelian 2 unit Rp6.000 dan penjualan 1 unit Rp19.000. Domain menghasilkan omzet Rp19.000, HPP Rp3.000, dan arus kas bersih Rp13.000.
- Review independen menemukan celah asosiasi foto-caption, pemulihan setelah penolakan antrean, geometri latar, dan rollback foto. Pemeriksaan asosiasi, penolakan sebelum enqueue, crop latar, serta kunci dan guard rollback diterapkan.
- Pengujian visual memakai gambar sintetis yang diunggah sebagai JPEG asli katalog. Provider generasi visual diganti stub pada tes. Deployment produksi belum dilakukan.
