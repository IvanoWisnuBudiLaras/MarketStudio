# Cutover dan rollback MarketStudio

Baseline aplikasi `9a6626a6a36b7ef358e5cbcb5b0176a1d0a47c1b`. Kandidat deploy menggunakan frontend dan backend dari HEAD PR #119 yang telah lulus CI. Batch ini hanya mengubah konfigurasi Compose dan dokumentasi. AI production tetap dinonaktifkan. Gerbang review keamanan, TOTP production, dan pembaca layar nyata tetap berlaku.

## Preflight production

1. Operator mencatat jendela maintenance dalam UTC dan WIB, penanggung jawab cutover, pemberi keputusan rollback, batas penghentian sementara, RPO dan RTO, serta kontak komunikasi.
2. Cocokkan endpoint/database dengan inventaris production. Isi bukti skema dari profil libpq **read-only** yang sudah diverifikasi sebagai production. Compose development dan fixture PostgreSQL lokal tidak dipakai sebagai bukti.

   ```sh
   psql "service=marketstudio_production_readonly" -X -v ON_ERROR_STOP=1 <<'SQL'
   BEGIN READ ONLY;
   SHOW transaction_read_only;
   SHOW server_version;
   SELECT current_database(), current_user, current_schema();
   SELECT to_regclass('schema_migrations') IS NOT NULL AS ledger_present;
   SELECT version, name, checksum, applied_at
   FROM schema_migrations
   ORDER BY version;
   ROLLBACK;
   SQL
   ```

   Hentikan preflight bila ledger tidak terbaca, target tidak terverifikasi, ada checksum berbeda, atau ada versi yang tidak dikenal. Bandingkan dengan migration status pada artefak backend kandidat. Startup wajib tetap melakukan validasi versi. `MARKETSTUDIO_AUTO_MIGRATE=0` tetap aktif pada Compose production.
3. Buat manifest pasangan rilis. Rekam SHA, deployment ID frontend, digest image backend, konfigurasi proxy/API yang sepadan, dan hasil smoke terhadap skema target. Gunakan artefak immutable, termasuk untuk rollback. Frontend PR branch masih memiliki auto-deploy Vercel nonaktif.

   | Pasangan | Frontend | Backend | Skema dan syarat |
   |---|---|---|---|
   | Kandidat | Build production dari HEAD PR #119 | Image dari HEAD yang sama dengan Compose yang meneruskan TOTP | `0018` current dan checksum cocok. |
   | Rollback aplikasi | Frontend baseline `9a6626a` | Backend baseline `9a6626a`, dengan Compose dan secret operator yang valid | `0018`. Baseline dan kandidat memiliki kode aplikasi serta migration set yang sama. Uji pasangan yang benar-benar akan dipulihkan dan catat ID/digest-nya. |
   | Pemulihan pra-`0018` | Frontend dari pasangan production pra-cutover | Backend dari pasangan production pra-cutover | Pulihkan backup pra-cutover ke target terpisah dengan skema yang didukung backend tersebut. Backend pra-`0018` tidak dapat dipasangkan dengan database yang sudah di `0018`. |

   Status skema aktual serta ID/digest pasangan production diisi operator sebelum persetujuan. Build lokal dan CI membuktikan baseline, bukan identitas artefak production.

## Injeksi dan rotasi TOTP

1. Masukkan `MARKETSTUDIO_ADMIN_TOTP_SECRET` Base32 dari secret store operator melalui environment terlindungi yang digunakan Compose. Compose gagal merender bila key kosong atau absen. Gunakan `docker compose -f docker-compose.prod.yml config --quiet` di lingkungan operator. Jangan mencetak hasil render, menjalankan shell tracing, atau menaruh nilai di Git, perintah CLI, frontend maupun bukti review.
2. Untuk rotasi yang disetujui, tutup akses login admin pada semua entry point dan drain request berjalan. Siapkan secret baru serta enroll authenticator melalui kanal terlindungi. Pasang secret baru di semua replika backend dalam jendela yang sama.
3. Dalam jendela yang sama, operator berwenang menjalankan pencabutan berbasis role dengan koneksi privileged. Verifikasi target dan hitungan kandidat tanpa mengambil token. Template transaksi untuk prosedur operator berikut dijalankan hanya setelah persetujuan.

   ```sql
   BEGIN;
   WITH revoked AS (
     UPDATE sessions AS s
     SET revoked_at = CURRENT_TIMESTAMP
     WHERE s.revoked_at IS NULL
       AND EXISTS (
         SELECT 1 FROM user_security_roles AS r
         WHERE r.user_id = s.actor_id AND r.global_role = 'SUPER_ADMIN'
       )
     RETURNING 1
   )
   SELECT count(*) AS revoked_count FROM revoked;
   COMMIT;
   ```

4. Sebelum akses dibuka, pastikan token admin lama ditolak, secret lama tidak dapat membuat sesi, dan login dengan kode baru berhasil. Uji replay dan logout dengan akun operator. `/v1/admin/system` harus menunjukkan `admin_mfa=configured`. Catat waktu UTC, hasil dan request ID, tanpa kode, token, secret atau QR. Rotasi secret saja tidak membatalkan sesi.

## Backup, drill, dan maintenance window

1. Sebelum jendela production, buat backup custom format yang disetujui serta SHA-256. Restore ke database kosong pada lingkungan terisolasi. Siapkan role yang dirujuk policy. Gunakan `pg_restore --exit-on-error --single-transaction --no-owner --no-privileges` dengan DSN **target drill** dan exit `0`. Lakukan verifikasi baris, ledger, total laporan, workbook dan aset. Arsip dan log tetap di kanal operator.
2. Jalankan dry-run migrasi melalui role migrator pada hasil restore: status awal, migrasi sampai `0018`, status akhir dan verifikasi checksum. Terapkan ulang grant runtime yang disetujui bila diperlukan. Koneksi aplikasi memakai role efektif terpisah dari role migrator. Verifikasi bahwa role bukan owner atau anggota migrator, tanpa SUPERUSER, BYPASSRLS, CREATEDB atau CREATEROLE, tanpa DDL/TRUNCATE pada tabel aplikasi, tanpa penulisan ledger migrasi atau role admin, dan tanpa DELETE pada runtime settings. Uji via runtime nyata bahwa health, login, laporan, workbook dan aset dapat dibaca. Simpan hasil dry-run dan durasinya.
3. Pada awal jendela yang disetujui, tampilkan maintenance pada ingress dan tahan write dari frontend, API langsung, integrasi, serta akses internal yang dapat menulis. Drain request berjalan dan pastikan tidak ada transaksi bisnis aktif sebelum mengambil backup final. Jika `0018` sudah berlaku, maintenance setting aplikasi dapat dipakai sebagai lapisan tambahan. Pada skema lama, gunakan ingress dan isolasi akses internal.
4. Tetap tahan tulisan pengguna selama backup final, migrasi, cutover, dan smoke awal. Batasi smoke ke jalur operator. Gunakan pemeriksaan baca dan uji penolakan sebelum membuka transaksi. Verifikasi health, versi pasangan, role runtime, sesi admin MFA, laporan, workbook dan Creative manual. Hentikan cutover jika ada mismatch skema, masalah MFA, privilege berlebih, atau smoke kritis gagal.
5. Buka transaksi hanya setelah operator menyetujui smoke, mencatat waktu UTC pembukaan kembali, dan mengonfirmasi pasangan rollback serta titik pemulihan. Awasi error dan integritas transaksi selama jendela observasi.

## Keputusan rollback

| Keadaan | Tindakan operator |
|---|---|
| Sebelum transaksi dibuka kembali | Pertahankan maintenance pada ingress. Coba pasangan rollback yang lulus pada schema terkini. Bila harus kembali ke skema lama dan tidak ada tulisan bisnis sejak backup, pulihkan arsip final ke target terpisah, validasi checksum, status migrasi, grant dan smoke, lalu alihkan koneksi dengan persetujuan operator. |
| Setelah transaksi dibuka kembali | Tutup lagi write dan drain request. Ambil snapshot terbaru sebelum perubahan. Utamakan rollback aplikasi yang kompatibel dengan `0018` tanpa memutar balik database. Jika perlu restore backup lama, inventaris dan rekonsiliasi transaksi sejak titik backup, termasuk stok, kas dan idempotency. Product Owner harus menyetujui rencana preservasi data dan RPO sebelum pengalihan. |

Jaga validasi versi dan konfigurasi suspensi production pada setiap pasangan. Migrasi turun destruktif dan pemulihan langsung ke database aktif berada di luar prosedur ini.

## Bukti drill terisolasi

Compose menolak secret absen atau kosong. Secret sintetis hanya diteruskan ke backend. Mode production publik, port loopback dan auto-migrate nonaktif tetap berlaku. Backend Compose terisolasi membaca secret sintetis, berjalan sebagai UID 10001, dan lulus health check. Sepuluh regresi auth/admin lulus. Query ledger menghasilkan `transaction_read_only=on` pada PostgreSQL 17 terisolasi. Template rotasi mencabut dua sesi admin, mempertahankan sesi member, dan mencabut nol sesi pada pengulangan.
