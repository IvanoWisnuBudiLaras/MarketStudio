# Penyelesaian release MarketStudio

Baseline tindak lanjut review ini `c592f68`. Suspensi AI production dimulai dari `d2c8245`. SHA kandidat adalah commit terakhir pada branch `IvanoWisnuBudiLaras/implementation-directive`.

- [x] Business Studio. Produk, stok, transaksi, laporan, harga dan benchmark memakai kebijakan workspace. Proyeksi tulis dan replay mengikuti hak baca. Laporan hanya membuka metadata audit bisnis. Profil menentukan relevansi navigasi, sedangkan akses historis mengikuti entitlement dan membership.
- [x] Intelligence Studio. Chat, review dan kedua tool terdaftar melalui evaluator pusat. Tool memerlukan akses chat, izin tool, serta izin data domain. Izin chat diperiksa kembali sebelum putaran provider berikutnya. Gate AI publik tetap berlaku.
- [x] Spreadsheet Studio. Workbook, lembar lama, penulisan dan ekspor diperiksa oleh backend. Proyeksi bisnis memakai kebijakan sumber. XLSX mengemas snapshot yang dikirim pengguna. CSV berjalan pada data yang sudah diterima browser. Persediaan dan keuangan terisi dari laporan. Sinkronkan memperbarui data terhubung dan rumus pada workbook yang sama.
- [x] Otorisasi Creative Studio. Draft mandiri memakai izin Creative; draft, replay, ekspor dan aset tersimpan yang berasal dari produk juga memerlukan izin produk. Penyimpanan draft, PNG dan metadata aset, serta katalog tersedia pada PostgreSQL melalui migrasi `0017`.
- [x] Navigasi dan data administratif. Satu layout, akun aktif terverifikasi dengan role Super Admin, pencarian dan filter pengguna, entitlement dengan alasan audit, anggota tenant, health check, dan detail audit izin dan AI privat dengan filter request ID. Admin production memerlukan TOTP.
- [ ] Worker/job, CPU dan RAM host, serta pemeriksaan ketersediaan provider berkala belum terintegrasi. Pengukuran proses backend dan audit AI tersedia.
- [x] Daftar lembar Univer. Astryx memakai Facade Univer untuk sheet aktif, daftar aktual dan unhide. Adapter CSS lokal menyembunyikan hanya trigger daftar bawaan karena 1.6.2 hanya memiliki toggle untuk seluruh sheet bar. Tab, tambah, menu konteks dan zoom tetap tersedia.
- [ ] Screen reader nyata. Verifikasi eksternal tertunda.
- [ ] Review independen. Lihat [handoff review](release-review-handoff.md).
- [ ] GitHub CI dan production smoke test menunggu kandidat rilis. Migrasi `0016` hanya diuji pada database terisolasi. Worker dan scheduler production tetap ditunda.

- [x] Regresi lokal kandidat. 206 tes Python termasuk PostgreSQL 17 terisolasi, 36 tes frontend, 14 tes Playwright dengan axe, typecheck, production build, dan smoke Docker backend. Semgrep melaporkan dua temuan escape XML yang dijelaskan dalam handoff. Angka tersebut merupakan bukti baseline `c592f68`; verifikasi kandidat follow-up dicatat pada draft PR.

- [x] Konteks chat berada di pesan pengguna. Pengujian HTTP loopback dengan PostgreSQL memverifikasi jalur privat untuk chat dan gambar, consent, isolasi tenant, entitlement, batas permintaan, audit, serta MFA admin.
- [x] Keputusan Product Owner. Gate rilis production menangguhkan chat, gambar, caption, dan AI Business Review di FastAPI dan proxy Next.js. Konfigurasi lama dan setting runtime tidak dapat membuka gate ini. Business, Spreadsheet, dan draft Creative manual tetap tersedia.
- Provider live. **DEFERRED BY PRODUCT OWNER**. Di luar gerbang rilis ini. Prosedur tersimpan di handoff.

## Remediasi review `a87d2d6`

- [x] A1. Rate limit persisten, throttling email reset, konsumsi token atomik.
- [x] A2. Audit RBAC/PBAC lintas transport. Matriks dan regresi mencakup pencabutan izin, proyeksi, replay, akses Super Admin tanpa membership, dan ekspor FastAPI.
- [x] B1. Autosave CAS mengantrekan perubahan saat request aktif. Playwright menahan respons hingga debounce kedua lewat.
- [x] B2. Sinkronisasi snapshot sumber, izin editor langsung, pemulihan proyeksi saat gagal, dan pemberitahuan truncation. Playwright menginjeksikan gagal setelah mutasi sheet kedua dan memeriksa formula, jumlah baris, izin, serta edit lokal.
- [x] B3. Batasi formula eksternal dan validasi paket XLSX. Verifikasi browser, parser XML, dan matriks aksesibilitas final masih perlu dilengkapi.
- [x] C1. AI privat melalui consent UI, pemilihan model sesuai entitlement workspace, preferensi sebagai pesan pengguna, dan penyimpanan artefak setelah commit IndexedDB. Putaran provider berikutnya ditolak setelah `private_ai` dimatikan. Jalur ini tetap tersedia untuk regresi terisolasi. Verifikasi provider live ditunda oleh Product Owner.
- [x] D1. HPP/BEP terhubung ke data otoritatif. Tes menghitung contoh HPP Rp12.000/unit dan BEP 4 unit dengan omzet Rp58.000.
- [x] D2. Creative menambah pilihan brief, produk, platform, gaya, aspek, tone caption, hashtag, edit, pencarian, serta arsip/pemulihan draft dengan alasan. Riwayat gambar generatif tetap browser-local.
- [x] E1. Runtime settings allowlist dan audit perubahan dengan MFA. Log Center memuat status dan severity AI, sinyal dugaan, latensi, model, token yang dilaporkan provider, dan perubahan sistem. Telemetri worker tetap `Not configured`.
- [x] F1. Docker backend memakai base digest, uv lock, UID 10001, dan health check. Smoke terisolasi memakai role PostgreSQL NOBYPASSRLS untuk login, workbook, dan aset Creative.
- [ ] G1. Verifikasi final, CI SHA kandidat, handoff, dan prosedur deployment.
- [ ] E2. TOTP production dan screen reader. PENDING EXTERNAL VERIFICATION.
- [ ] E3. Security review, backup dan verifikasi restore, dry-run migrasi, serta pemeriksaan hak role runtime sebelum rilis.


## Registrasi publik dan demo

- [x] Label DATA SIMULASI pada workspace dengan metadata `is_demo`. Regresi browser memeriksa perpindahan ke workspace biasa.
- [x] Browser dengan PostgreSQL 17 dan SMTP loopback menguji registrasi, verifikasi email, onboarding, katalog dan stok awal kosong, penolakan admin, reset password, serta isolasi tenant. SMTP loopback adalah fixture.
- [ ] Production memakai PostgreSQL 17, registrasi `open`, mode publik, SMTP produksi, cookie aman, rate limit dan TOTP. Verifikasi operator dan pengiriman email nyata masih diperlukan.
- [ ] Inventaris enam akun demo existing, akses aman bagi reviewer, dan login browser seluruh akun. Enam akun sintetis terisolasi berhasil login melalui service dan ditolak saat akses tenant lain atau admin. Ini bukan verifikasi akun demo production.
- [ ] Acceptance browser production atau staging setara mencakup seluruh alur registrasi, transaksi, rekonsiliasi, workbook, Creative manual, reset, isolasi, TOTP admin, serta keenam akun demo.

## Manajemen akun demo privat

| Status | Acceptance criteria | Bukti |
|---|---|---|
| Lulus lokal | Enam akun dengan enam workspace berlabel DATA SIMULASI. Provisioning idempoten dan memakai layanan domain. | PostgreSQL 17.12 terisolasi. Pengulangan dan pemulihan setelah interupsi tidak menambah transaksi. Integrasi mencocokkan omzet, harga pokok penjualan (HPP), laba kotor, arus kas dan persediaan per jenis usaha. |
| Lulus lokal | Reviewer mendaftar sendiri, memverifikasi email dan menyelesaikan onboarding. Workspace awal kosong. | Regresi API mode production PostgreSQL dan pengujian browser SMTP loopback. Akun reviewer biasa dan Super Admin tanpa membership ditolak pada tenant yang bukan miliknya. |
| Lulus lokal | Satu Super Admin, TOTP dan perlindungan replay. | Tes singleton, tes login production, dan browser Chromium. Fixture memakai secret sintetis. |
| Lulus lokal | Super Admin menugaskan reviewer, mengakhiri akses, mengaktifkan dan menonaktifkan akun, serta mencabut satu atau semua sesi. | Regresi PostgreSQL dengan role runtime NOBYPASSRLS dan browser HTTPS untuk keenam akun. |
| Lulus lokal | Product Owner dapat menyampaikan kode sekali pakai. Penerimaan menetapkan password dan penugasan ulang membatalkan akses lama. | Integrasi API menguji replay, expiry sesi dan penyimpanan digest. Browser menguji halaman penerimaan dan login demo. |
| Lulus lokal | Daftar sesi memakai ID opak. IP tersamar, alamat lengkap tercatat di audit tanpa menyalin IP, dan metadata koneksi dibersihkan setelah 30 hari. | Tes PostgreSQL menua-kan data dan memeriksa purge saat startup serta worker terjadwal. Browser meniru overwrite header Vercel dan FastAPI menolak request tanpa secret proxy. |
| Lulus lokal | Pemberitahuan privasi terlihat sebelum login, pendaftaran, dan penerimaan akses demo. | Build Next.js dan pengujian browser terhadap tautan di halaman penerimaan. |
| Ditahan sampai cutover | Validasi jalur ingress Vercel yang sebenarnya, SMTP production, inventaris akun lama, backup/restore target, migrasi dan provisioning production. | [Runbook operator](release-operator-runbook.md). |
| Baseline terverifikasi | Review statis independen dan CI 3/3 pada `548cff2`. | [PR #119](https://github.com/IvanoWisnuBudiLaras/MarketStudio/pull/119). |

Perintah verifikasi kandidat lokal memakai environment fixture loopback yang terpisah dari konfigurasi production.

- Backend dan backup/restore PostgreSQL 17. `MARKETSTUDIO_TEST_POSTGRES_URL=… .venv/bin/python -m unittest discover -s tests -v`.
- Frontend. Dari `web/`, jalankan `npm run build`, `npm run typecheck`, dan `node --test tests/*.test.mjs`.
- Browser. Dari `web/`, jalankan `npx playwright test` dengan dua DSN PostgreSQL fixture berbeda untuk registrasi dan akun demo. Variabel CI dan nama database tercantum dalam [workflow](../.github/workflows/ci.yml).
- Pemeriksaan repo. `.venv/bin/python scripts/check_repository.py` dan `git diff --check`.

## Dataset tahunan dan release freeze

- [x] Enam workspace mencakup barang, jasa dan gabungan. Masing-masing memiliki transaksi dalam 12 bulan kalender WIB termasuk bulan berjalan. Jumlah, biaya, diskon dan restok bervariasi. Jasa memakai biaya langsung aktual tanpa mutasi stok.
- [x] Rekap 12 Bulan menyimpan snapshot laporan sumber dengan formula laba kotor, arus kas dan total. Simulasi Titik Impas menghitung break-even point (BEP) per produk/jasa dari harga, HPP estimasi dan asumsi biaya tetap yang diberi label.
- [x] Enam foto unggulan sintetis tersedia di Creative, satu per workspace. Tiap workspace punya dua draft manual, termasuk satu draft terkait produk atau jasa unggulan. [Aset dan provenance](../assets/creative/private-demo/README.md).
- [x] Proses yang terputus sebelum workbook disimpan dapat diteruskan tanpa duplikasi. CLI menahan histori demo 31 hari yang sudah ada untuk rekonsiliasi operator.
- [x] Dry-run PostgreSQL 17, backup/restore dataset, SMTP SSL loopback, TOTP, ingress fixture, axe, keyboard dan build image dilakukan pada lingkungan terisolasi. [Bukti dan gerbang eksternal](release-operator-runbook.md#bukti-kandidat-dataset-tahunan).
- [ ] Setujui cutover dan selesaikan validasi lingkungan aktual. Pengembangan fitur berhenti pada kandidat ini. AI production tetap nonaktif.
