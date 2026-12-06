# Cutover dan rollback MarketStudio

Kandidat manajemen demo privat memakai skema `0019`. Kandidat deploy menggunakan frontend dan backend dari HEAD PR #119 yang telah lulus CI. AI production tetap dinonaktifkan. Gerbang review keamanan, TOTP production, dan pembaca layar nyata tetap berlaku.

Lihat [manifest final dan jalur transfer SQLite](release-deployment-manifest.md) sebelum cutover.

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
   | Kandidat | Build production dari HEAD PR #119 | Image dari HEAD yang sama dengan Compose yang meneruskan TOTP dan autentikasi proxy | `0019` current dan checksum cocok. |
   | Rollback aplikasi | Frontend dari pasangan rollback yang teruji | Backend dengan kontrol demo privat dan secret operator yang valid | Gunakan skema `0019` bila backend rollback memverifikasi migration set tersebut. |
   | Pemulihan sebelum demo privat | Frontend dari pasangan production pra-cutover | Backend dari pasangan production pra-cutover | Pulihkan backup pra-cutover ke target terpisah dengan skema yang didukung backend tersebut. |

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
2. Jalankan dry-run migrasi melalui role migrator pada hasil restore: status awal, migrasi sampai `0019`, status akhir dan verifikasi checksum. Terapkan ulang grant runtime yang disetujui bila diperlukan. Koneksi aplikasi memakai role efektif terpisah dari role migrator. Verifikasi bahwa role bukan owner atau anggota migrator, tanpa SUPERUSER, BYPASSRLS, CREATEDB atau CREATEROLE, tanpa DDL/TRUNCATE pada tabel aplikasi, tanpa penulisan ledger migrasi atau role admin, dan tanpa DELETE pada runtime settings. Uji via runtime nyata bahwa health, login, laporan, workbook dan aset dapat dibaca. Simpan hasil dry-run dan durasinya.
3. Pada awal jendela yang disetujui, tampilkan maintenance pada ingress dan tahan write dari frontend, API langsung, integrasi, serta akses internal yang dapat menulis. Drain request berjalan dan pastikan tidak ada transaksi bisnis aktif sebelum mengambil backup final. Jika `0018` sudah berlaku, maintenance setting aplikasi dapat dipakai sebagai lapisan tambahan. Pada skema lama, gunakan ingress dan isolasi akses internal.
4. Tetap tahan tulisan pengguna selama backup final, migrasi, cutover, dan smoke awal. Batasi smoke ke jalur operator. Gunakan pemeriksaan baca dan uji penolakan sebelum membuka transaksi. Verifikasi health, versi pasangan, role runtime, sesi admin MFA, laporan, workbook dan Creative manual. Hentikan cutover jika ada mismatch skema, masalah MFA, privilege berlebih, atau smoke kritis gagal.
5. Buka transaksi hanya setelah operator menyetujui smoke, mencatat waktu UTC pembukaan kembali, dan mengonfirmasi pasangan rollback serta titik pemulihan. Awasi error dan integritas transaksi selama jendela observasi.

## Cutover akun demo privat

1. Pastikan inventaris enam akun demo lama dan sumber datanya disetujui. Provisioning membuat slot demo khusus dengan alias baru dan tidak mengadopsi akun atau workspace lama. Jika alias bertabrakan dengan akun existing, hentikan provisioning dan rekonsiliasi inventaris bersama Product Owner. Untuk kandidat ini, dataset awal terdiri dari toko sembako, kedai kopi, studio desain, bengkel sepeda, laundry, dan toko tanaman.
   Kandidat tahunan memakai 12 bulan kalender WIB sampai hari akun dibuat, termasuk bulan berjalan. Jika CLI mengembalikan `demo_legacy_history`, pertahankan dataset lama dan hentikan cutover demo. Migrasi `0019` tetap sama. Perlu keputusan operator tentang slot lama karena transaksi tahunannya tidak boleh disisipkan ke belakang histori stok yang telah ada. Reproduksi fixture dilakukan pada database terisolasi baru.

2. Setelah Product Owner memberi izin cutover, jalankan migration `0019` dan `python -m app.migrations grant-runtime` melalui operator migrator. Validasi akses runtime atas kolom penugasan dan pastikan runtime tidak punya INSERT, DELETE atau izin mengubah binding workspace pada `private_demo_accounts`. Gunakan `MARKETSTUDIO_REGISTRATION_MODE=open` dengan SMTP TLS dan uji pengiriman verifikasi serta reset sungguhan.
3. Siapkan backup final custom format dengan izin file privat dan checksum yang telah dicocokkan melalui restore drill. Jalankan dari source checkout release yang sama dengan `DIRECT_DATABASE_URL` di environment terlindungi role migrator. Gunakan alamat internal yang dilihat PostgreSQL dari preflight `SELECT host(inet_server_addr()), inet_server_port(), current_database()`. Opsi approval hanya dipakai setelah Product Owner menyetujui cutover.

   ```bash
   python -m scripts.provision_private_demos --approved-cutover \
     --confirm-target '<server-ip>:<port>/<database>' \
     --backup '<arsip-final.dump>' --backup-sha256 '<sha256-terverifikasi>'
   ```

4. Verifikasi enam slot lengkap dan workspace bertanda DATA SIMULASI. Slot baru dapat ditugaskan setelah transaksi, foto, draft dan workbook selesai. Cocokkan 12 bulan penjualan, HPP, kas dan persediaan dengan ledger. Arsip database berisi metadata foto dan draft. Pastikan pasangan image rilis membawa enam PNG dengan hash dari metadata aset. Lakukan penugasan di Pengguna dan Hak Akses. Product Owner membagikan URL `/terima-demo`, alias email, dan kode sekali pakai lewat kanal privat. Kode berlaku maksimal satu jam dan dibatasi expiry penugasan. Penerbitan ulang membatalkan kode, kata sandi, dan sesi sebelumnya.
5. Cocokkan deployment Vercel production, domain, HTTPS upstream, dan secret proxy pada kedua sisi. Backend bind loopback dan jalur upstream publik menolak request tanpa autentikasi proxy. Konfirmasikan origin sebenarnya di inventaris deployment, termasuk bahwa tidak ada ingress publik lain yang memasang header internal. Dari koneksi uji yang disetujui, login akun demo sintetis dan cocokkan IP egress yang diketahui dengan IP yang diaudit. Ulangi dengan mengirim header IP klien buatan untuk memastikan platform memakai IP egress yang sama. Tinjau hasil dan request ID melalui kanal operator tanpa menyalin alamat atau kredensial ke PR. Vercel mendokumentasikan normalisasi `x-vercel-forwarded-for`. [Vercel Request Headers](https://vercel.com/docs/headers/request-headers#x-vercel-forwarded-for)
6. Sebelum rollback ke aplikasi tanpa kontrol demo, tutup ingress serta hentikan akses demo dalam jendela maintenance. Nonaktifkan seluruh slot, cabut seluruh sesi, lalu verifikasi penolakan login bersama operator. Migrasi turun `0019` sengaja menolak ketika slot demo masih ada. Jika perlu memakai skema lama, ikuti pemulihan ke database terpisah dari backup yang disetujui.

## Keputusan rollback

| Keadaan | Tindakan operator |
|---|---|
| Sebelum transaksi dibuka kembali | Pertahankan maintenance pada ingress. Coba pasangan rollback yang lulus pada schema terkini. Bila harus kembali ke skema lama dan tidak ada tulisan bisnis sejak backup, pulihkan arsip final ke target terpisah, validasi checksum, status migrasi, grant dan smoke, lalu alihkan koneksi dengan persetujuan operator. |
| Setelah transaksi dibuka kembali | Tutup lagi write dan drain request. Ambil snapshot terbaru sebelum perubahan. Utamakan rollback aplikasi yang telah diuji kompatibel dengan `0019` tanpa memutar balik database. Jika perlu restore backup lama, inventaris dan rekonsiliasi transaksi sejak titik backup, termasuk stok, kas dan idempotency. Product Owner harus menyetujui rencana preservasi data dan RPO sebelum pengalihan. |

Jaga validasi versi dan konfigurasi suspensi production pada setiap pasangan. Migrasi turun destruktif dan pemulihan langsung ke database aktif berada di luar prosedur ini.

## Bukti drill terisolasi

Compose menolak secret absen atau kosong. Secret sintetis hanya diteruskan ke backend. Mode production publik, port loopback dan auto-migrate nonaktif tetap berlaku. Backend Compose terisolasi membaca secret sintetis, berjalan sebagai UID 10001, dan lulus health check. Sepuluh regresi auth/admin lulus. Query ledger menghasilkan `transaction_read_only=on` pada PostgreSQL 17 terisolasi. Template rotasi mencabut dua sesi admin, mempertahankan sesi member, dan mencabut nol sesi pada pengulangan.

## Bukti kandidat dataset tahunan

| Gerbang | Rehearsal terisolasi | Bukti yang masih diperlukan di target |
|---|---|---|
| PostgreSQL 17 dan migration | Snapshot skema `0018` dari baseline `3c02ca8` berhasil dibackup, direstore ke database baru lalu dimigrasikan ke `0019`. Akun dan workspace kosong tetap ada. Ledger current. Role runtime NOBYPASSRLS dapat memperbarui penugasan dan ditolak saat membuat slot atau mengubah binding workspace. | Profil libpq production read-only, checksum ledger aktual, identitas/role instance serta persetujuan migrasi. |
| Backup dataset | SHA-256 arsip custom diverifikasi. Restore database terpisah mempertahankan 6 slot, 50 produk/jasa, 480 pembelian, 510 penjualan, 1.177 mutasi stok, 990 mutasi kas, 6 workbook, 6 aset dan 12 draft. Omzet Rp227.370.820 dan HPP aktual Rp94.919.086 cocok sebelum dan sesudah restore. Enam PNG cocok dengan hash DB. | Backup target aktual dan restore drill dengan pasangan artefak rilis serta keputusan titik pemulihan. |
| SMTP | Chromium menyelesaikan registrasi, verifikasi dan reset melalui SMTP SSL loopback dengan validasi CA fixture. | Sender, relay TLS dan pengiriman nyata ke kotak surat operator. |
| TOTP | Browser menguji challenge TOTP dan akses Super Admin. Regresi PostgreSQL menguji penolakan replay. Compose menolak konfigurasi TOTP kosong. | Secret operator, enrollment authenticator dan smoke rotasi pada lingkungan yang disetujui. |
| Trusted ingress | Backend production menolak jalur langsung tanpa autentikasi proxy. Fixture HTTPS meniru overwrite header Vercel dan membuktikan mapping Next → FastAPI, masking, pembukaan alamat dan pencabutan sesi. Compose mewajibkan secret proxy. | Identitas deployment, jalur TLS aktual dan bukti alamat egress dari koneksi uji yang disetujui. [Vercel Request Headers](https://vercel.com/docs/headers/request-headers#x-vercel-forwarded-for) |
| Aksesibilitas | Chromium menguji keyboard di form undangan dan workbook. axe menjalankan aturan WCAG 2/2.1 A/AA pada form undangan dan panel demo. | Uji pembaca layar nyata, terutama pengumuman status sesi, fokus setelah membuka detail serta navigasi Univer. |
| Deployment | Build Next.js dan image backend lokal berhasil. Image mode production berjalan sebagai UID 10001 dengan PostgreSQL 17, role runtime terpisah dan enam foto tersedia. | ID deployment frontend, digest image pada registry rilis, jendela dan izin cutover, serta smoke sesudah persetujuan. |
