# Demo sembako terisolasi

Demo memakai cluster PostgreSQL, database, role, proses FastAPI, dan secret proxy yang berbeda dari runtime produksi. Database bernama `marketstudio_demo`; role runtime bernama `marketstudio_demo_runtime` tanpa `SUPERUSER` dan `BYPASSRLS`. Akun demo dibuat dengan CLI interaktif, tanpa menyimpan kata sandi dalam argumen atau log.

Jalankan migrasi pada cluster demo, buat akun dan workspace demo, lalu jalankan `scripts.seed_sembako_demo` secara eksplisit dengan `MARKETSTUDIO_DEMO_SEED=1` dan `MARKETSTUDIO_DEMO_OFFLINE=1`. Service demo harus berhenti selama seed. Script menolak DSN non-loopback, database atau role berbeda, parameter koneksi tambahan, dan identitas efektif yang tidak cocok; kunci advisory menolak seed bersamaan. Jika seed terputus, jalankan kembali dengan konfigurasi yang sama. Jangan menghapus atau mereset database untuk retry.

Service demo hanya boleh dibuka setelah marker `demo.sembako_seed_completed` ada. `MARKETSTUDIO_ISOLATED_DEMO=1` membuat FastAPI memverifikasi marker, identitas database, role, mode produksi, registrasi tertutup, dan proxy secret saat startup. Vercel preview branch demo memakai prefix upstream `/marketstudio-demo` dan secret proxy demo; mode ini tidak diaktifkan pada deployment produksi. Pastikan rute Caddy lain tetap berfungsi serta AI publik tetap tertutup.

Seed membuat 30 produk, 30 pembelian, dan 31 penjualan contoh melalui operasi domain. Angka keuangan merupakan data sintetis, bukan transaksi usaha sebenarnya. Akun demo memiliki role owner sehingga pengguna dapat menambah produk dan mencatat transaksi. Jangan menggabungkan data demo ke database produksi.
