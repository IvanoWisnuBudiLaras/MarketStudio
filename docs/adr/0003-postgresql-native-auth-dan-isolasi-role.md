# ADR-0003: PostgreSQL 17 Native, First-Party Auth SMTP, dan Isolasi Role

- **Status:** Diterima (perubahan D22 oleh Product Owner)
- **Tanggal:** 2026-12-04
- **Konteks:** Target produksi backend, autentikasi, migrasi, dan operasional MarketStudio V3

## Konteks

Pada revisi awal D22, target produksi diarahkan ke Supabase PostgreSQL dan Supabase Auth (GoTrue). Pada 2026-12-04, Product Owner mengganti target produksi ke **PostgreSQL 17 native tanpa Supabase**. Perubahan ini menuntut:
1. Autentikasi produksi tetap first-party (memanfaatkan baseline `app/mailer.py` + tabel `users`, `tax_identities`, `sessions`, `email_verification_tokens`, `password_reset_tokens`, `auth_rate_limits` dari `689aa589` & migrasi `0005`), dengan fail-closed terhadap dev bypass dan kredensial SMTP yang belum terkonfigurasi.
2. PostgreSQL native hanya bind ke `127.0.0.1` / jaringan privat tanpa eksposur publik.
3. Audit migrasi `0001..0006` yang sebelumnya mengasumsikan role Supabase (`service_role`, `anon`, `authenticated`) dan mengaktifkan RLS default-deny tanpa policy eksplisit untuk role runtime native non-superuser (`NOBYPASSRLS`).

## Keputusan

1. **First-Party Auth Produksi + SMTP (`app/mailer.py`, `app/service.py`, `app/v3.py`)**
   - Menghapus klien dan ketergantungan `SupabaseAuthClient` (`app/supabase_auth.py`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`).
   - Memakai ulang komponen first-party auth dari `689aa589`: delivery token verifikasi email & reset password melalui SMTP TLS (`STARTTLS`/`SSL`), cookie `ms_session` `HttpOnly` + `Secure` + `SameSite=Lax`, verifikasi CSRF origin/scheme, penolakan dev principal/bypass di produksi, serta pemblokiran AI pada mode publik (`MARKETSTUDIO_PUBLIC_MODE=1`).
   - Proxy Vercel Next.js (`web/app/api/[...route]/route.ts`) mewajibkan upstream `https://` pada runtime non-lokal dan menyertakan `x-marketstudio-proxy-secret` bila dikonfigurasi.

2. **Bind Lokal/Privat & Kebijakan SSL (`app/db.py`, `app/v3.py`, `docker-compose.prod.yml`)**
   - `docker-compose.prod.yml` menjalankan `postgres:17-alpine` terikat hanya pada `127.0.0.1:${MARKETSTUDIO_PG_PORT:-5432}:5432`.
   - `production_settings()` tetap fail-closed menolak `sslmode=disable` untuk host publik, tetapi mengizinkan koneksi lokal/privat (`127.0.0.1`, `localhost`, `::1`, RFC1918/RFC4193, atau service name internal Docker) tanpa SSL paksa.

3. **Pemisahan Role Migrator vs Runtime & Audit Migrasi (`migrations/postgres/0007_*`, `app/migrations.py`)**
   - File migrasi `0001..0006` **tidak diubah** demi menjaga integritas checksum SHA-256 pada database yang sudah termigrasi.
   - Migrasi `0007_native_pg_runtime_privileges` menambahkan hak DML least-privilege dan policy RLS eksplisit untuk role `marketstudio_runtime` (tanpa memerlukan `SUPERUSER` atau `BYPASSRLS`), serta menambal grant `pricing_decisions` yang terlewat di `0004`.
   - `python3 -m app.migrations grant-runtime --role <nama_role>` disediakan apabila operator memakai nama role runtime kustom.

4. **Backup dan Rollback (`scripts/backup_restore.py`, `app/migrations.py`)**
   - Backup/restore memakai `pg_dump --format=c` dan `pg_restore --clean --if-exists --no-owner --no-privileges` dengan verifikasi SHA-256. Setelah restore oleh migrator, jalankan `grant-runtime` bila memakai role runtime terpisah.
   - Rollback skema memakai `python3 -m app.migrations down --steps N` atau `--to <versi>`.

## Konsekuensi & Kebutuhan Operasional

- **Kebutuhan produksi wajib:** Kredensial relay SMTP (`MARKETSTUDIO_SMTP_HOST`, `MARKETSTUDIO_SMTP_PORT`, `MARKETSTUDIO_SMTP_SECURITY`, `MARKETSTUDIO_SMTP_USER`, `MARKETSTUDIO_SMTP_PASSWORD`, `MARKETSTUDIO_SMTP_FROM`), `DATABASE_URL` untuk role runtime, `DIRECT_DATABASE_URL` untuk role migrator, `MARKETSTUDIO_ALLOWED_ORIGINS` (`https://...`), dan `MARKETSTUDIO_PROXY_SECRET`.
- Tanpa konfigurasi SMTP yang valid, mode `MARKETSTUDIO_ENV=production` akan **fail-closed** saat startup (`RuntimeError`).
