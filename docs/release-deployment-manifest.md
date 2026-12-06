# Manifest persiapan cutover MarketStudio

Status **HOLD** sampai Product Owner menyetujui cutover dan operator memverifikasi target production. Kandidat aplikasi `f8d41fb0be7048930850b901663ba80a143a4644`, PR #119. AI production tetap nonaktif. [CI aplikasi 3/3](https://github.com/IvanoWisnuBudiLaras/MarketStudio/actions/runs/47634941397) · [Runbook operator](release-operator-runbook.md)

## Inventaris dan pasangan artefak

| Komponen | Bukti preflight | Bukti target yang masih diperlukan |
|---|---|---|
| Frontend Next.js | Build dan typecheck lokal lulus. Endpoint publik Vercel mengembalikan HTTP 200 untuk halaman depan dan HTTP 401 untuk permintaan sesi tanpa autentikasi. Auto-deploy branch PR dinonaktifkan. | Deployment ID yang aktif, SHA frontend, project/domain production, upstream HTTPS yang disetujui, dan deployment ID rollback. |
| Backend FastAPI | Image dibangun dari `git archive f8d41fb` tanpa file environment, dengan label revisi. Digest manifest lokal `sha256:a073b55c9643f6f9b9f7088cb63882dd4704a0c6bb76dc5c4da195594a1ffc04`. | Identitas host/unit atau container aktif dan image digest di registry rilis, termasuk pasangan rollback. |
| Database | Container lokal memakai PostgreSQL 17.12 pada mode development dengan ledger lokal `0007`. File SQLite lama masih ada di volume lokal. Koneksi backend di balik endpoint Vercel belum teridentifikasi. | Backend efektif, path SQLite atau nama database PostgreSQL, versi, ledger dan role melalui akses operator read-only. Jangan memakai database development sebagai bukti production. |
| PostgreSQL target | PostgreSQL 17 terisolasi lulus migration `0001…0019` dengan role migrator pemilik skema dan runtime NOBYPASSRLS. Startup production-mode pada fixture lulus dengan auto-migrate mati. | Target PostgreSQL privat, inventaris role, validasi checksum dan izin migrasi. Runtime hanya menerima DSN runtime. Simpan DSN migrator di sesi operator. |
| SMTP dan autentikasi | Validator mode production, TLS dan autentikasi relay lulus. Relay menerima dua email sungguhan untuk inbox yang disetujui PO. Verifikasi dan reset menyelesaikan transaksi fixture dan reset mencabut sesi lama. | Konfirmasi kedua pesan terlihat di inbox/spam. Ulangi smoke melalui backend target setelah izin. Jangan simpan alamat tujuan, token, atau isi email di log rilis. |
| TOTP, ingress dan aksesibilitas | Backend fixture menolak permintaan langsung tanpa secret proxy, menuntut TOTP, menolak replay TOTP, dan menutup AI. Uji browser kandidat mencakup proxy fixture, keyboard, dan axe. | Enroll TOTP di authenticator operator dan uji pada target. Cocokkan domain → Vercel → upstream TLS → backend dan buktikan IP egress pada deployment aktual. Uji pembaca layar nyata. |

## Jalur transfer bila sumber production adalah SQLite

1. Dengan akses read-only, identifikasi file efektif dari konfigurasi dan proses aktif. Periksa path/mount dan ukuran. Catat skema serta jumlah akun, tenant, dan transaksi secara agregat. Jangan menebak berdasarkan file SQLite yang ditemukan di host lain.
2. Untuk latihan dan kemudian di jendela cutover yang sudah disetujui, bekukan jalur tulis dan ambil backup konsisten melalui SQLite Backup API. Simpan berkas serta SHA-256 di storage operator dengan akses terbatas. Jalankan `PRAGMA integrity_check` dan `PRAGMA foreign_key_check` pada snapshot. Pertahankan file database lama dan pasangan aplikasi lama.
3. Jalankan migration hingga `0019` pada PostgreSQL 17 **terisolasi** dengan role migrator terpisah. Buat target kosong bernama `marketstudio_sqlite_transfer_test` atau `marketstudio_sqlite_fixture_test`. Isi `MARKETSTUDIO_TRANSFER_DATABASE_URL` lewat environment operator terproteksi untuk port loopback. Jalankan dari source checkout yang memuat alat preflight.

   ```bash
   python -m scripts.rehearse_sqlite_transfer \
     --source '<backup-sqlite-standalone>' \
     --sha256 '<sha256-terverifikasi>' \
     --confirm-target marketstudio_sqlite_transfer_test
   ```

4. Cocokkan jumlah baris, kepemilikan dan akses tenant, password hash dan status verifikasi, perizinan, keputusan harga, audit, laporan stok/kas/HPP, workbook, dan Creative. Alat transfer memverifikasi isi per baris dalam satu transaksi dan menolak target berisi data atau skema yang tak dipetakan. Untuk sumber lama yang belum memiliki tabel entitlement, grant dasar non-AI ditambahkan sesuai baseline. Jika tabel entitlement tersedia, pertahankan keputusan asli. Sesi lama tidak dibawa sehingga pengguna login ulang. Workspace tanpa owner yang terhubung ke akun tetap disimpan dan memerlukan keputusan PO sebelum dibuka.
5. Setelah PO menyetujui hasil transfer sumber aktual, buat arsip PostgreSQL dari hasil rekonsiliasi. Verifikasi restore ke database terpisah, pasang ulang grant runtime, dan cocokkan jumlah serta saldo. Arsip hasil latihan di workstation dan data sintetis dilarang menjadi sumber restore production.
6. Jika sumber production sudah PostgreSQL, gunakan backup/restore native dan dry-run migrasi dari versi aktual. Lewati transfer SQLite. Jika target memiliki data existing, jangan impor di atasnya. Keputusan penggabungan data wajib dari Product Owner.

## Bukti workstation

- Backup SQLite lokal dibuat melalui SQLite Backup API dari koneksi read-only. SHA-256, integrity check dan foreign key check lulus. Simpanan privat berada di storage lokal operator. Transfer menyalin 1 akun, 2 workspace, 2 membership, 1 catatan verifikasi dan 1 catatan pajak. Satu workspace tidak memiliki owner aktif yang terhubung ke akun terdaftar. Akses workspace itu tidak diberikan secara otomatis.
- Fixture sintetis terpisah lulus login dengan kata sandi lama, explicit deny, isolasi tenant, formula workbook dan draft Creative. Omzet Rp49.500, HPP Rp27.000, laba kotor Rp22.500, arus kas bersih −Rp76.500 dan stok akhir 8,25 kg cocok. Injeksi nilai boolean invalid membatalkan seluruh transfer. Target yang sudah berisi data ditolak.
- Enam slot demo tahunan diprovisikan dua kali di PostgreSQL 17 terisolasi. Tetap 6 slot dan 510 penjualan. Untuk production, siapkan artefak dengan enam PNG, arsip yang lolos restore, role migrator, dan prosedur provisioning pada [runbook operator](release-operator-runbook.md#cutover-akun-demo-privat).

## Manifest rollback

- **Sebelum menulis pada target baru.** Tahan trafik tulis. Simpan snapshot dan hash SQLite atau arsip PostgreSQL pra-cutover beserta konfigurasi secret store, image backend dan deployment ID frontend sebelumnya. Jika smoke kritis gagal, alihkan pasangan frontend/backend lama ke database sebelumnya setelah persetujuan operator. Verifikasi login, akses tenant, dan laporan sebelum membuka write.
- **Setelah target baru menerima tulisan.** Bekukan write dan catat titik cutover. Ambil backup terbaru, inventarisasi transaksi baru serta perubahan katalog, stok, kas, akun dan sesi. Utamakan pasangan aplikasi kompatibel dengan skema `0019`. Jika harus memulihkan SQLite lama atau skema lama, siapkan rekonsiliasi dan persetujuan RPO/RTO terlebih dahulu. Pulihkan ke target terpisah. Pertahankan database lama dan database baru.
- **Sebelum pembukaan.** Operator mengisi dan menandatangani inventaris produksi, referensi backup serta hasil restore, artefak deploy/rollback, RPO/RTO, UTC/WIB jendela maintenance, penanggung jawab, dan kondisi penghentian. Merge, deployment, migrasi, dan provisioning production menunggu persetujuan Product Owner.
