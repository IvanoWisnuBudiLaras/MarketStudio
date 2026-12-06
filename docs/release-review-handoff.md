# Handoff review independen MarketStudio

Gunakan HEAD branch `IvanoWisnuBudiLaras/implementation-directive`. Baseline batch ini `c6c467a`. Lihat [matriks otorisasi](capability-coverage.md) dan [status rilis](release-task-list.md).

- Bandingkan keputusan evaluator pada capability endpoint dengan enforcement transaksi. Periksa izin baca dan tulis, membership, resource terikat, proyeksi produk/transaksi/workbook, replay, dan perbedaan FastAPI dengan server lama.
- Periksa kedua tool AI, termasuk perubahan entitlement saat chat berjalan, penyaringan data domain, validasi Generative UI, dan gate AI publik.
- Periksa data admin yang dikirim ke browser. Daftar anggota hanya mengirim metadata akun dan relasi tenant. Audit menyimpan alasan perubahan izin, tetapi respons detail membatasi field ke perubahan izin dan request ID. Periksa bahwa Super Admin tanpa membership tetap ditolak pada ledger, workbook, dan chat tenant.
- Periksa kontrol Univer dengan keyboard, tema terang dan gelap, workbook yang sama, izin viewer, serta perubahan nama, tambah, hapus, hide dan unhide. Adapter menggantikan trigger daftar bawaan versi 1.6.2 di dalam editor MarketStudio. Verifikasi screen reader nyata masih diperlukan.
- Cocokkan nilai HPP, BEP, harga jual, margin, stok, ledger, dan histori dengan hasil unit/integration tests. Pisahkan bukti integrasi lokal dari stub provider dan produksi.

Batas kandidat awal mencakup admin settings baca saja dan telemetry yang belum tersedia. Follow-up penyimpanan Creative dijelaskan di bawah. Semgrep menandai dua impor escape XML di `app/creative.py` dan `app/v3.py`. Kedua lokasi membentuk keluaran dan tidak mem-parse input XML. Tidak ada aturan scan yang dinonaktifkan. Status review independen, CI pada kandidat rilis, dan production smoke test masih tertunda.

## Suspensi AI production

Keputusan Product Owner pada baseline `d2c8245` menangguhkan chat, gambar, caption, dan AI Business Review. Gate rilis FastAPI dan proxy Next.js menolak jalur AI, termasuk daftar model dan konfigurasi review. Capability AI efektif bernilai false. Intelligence dan Creative menampilkan status belum tersedia. Panel keamanan admin menampilkan status suspensi. Integrasi 9Router, consent, entitlement, dan pengujian lokal tetap tersedia. Perubahan ini tidak memerlukan migrasi.

Regresi PostgreSQL 17 mencakup akun allowlisted dengan consent, HTTPS proxy dan konfigurasi AI lama aktif. Keempat operasi ditolak dan provider sintetis menerima nol request. Pada workspace yang sama, laporan harian, workbook, dan simpan draft manual berhasil. Jalur AI aktif diuji menggunakan patch gate di dalam tes terisolasi.

## Follow-up review terhadap c592f68

Migrasi `0017` menambah penyimpanan draft, aset dan versinya pada PostgreSQL. Aset berlisensi bawaan dikemas di image backend. PNG percobaan Creative disimpan sebagai `BYTEA`. Endpoint generasi gambar 9Router tetap mengembalikan gambar ephemeris sesuai kontrak existing. Rilis lama dapat dipasang kembali dengan mempertahankan tabel baru. Migrasi turun menolak penghapusan jika penyimpanan Creative berisi data.

Setelah Product Owner menyetujui pengaktifan kembali, ubah gate rilis FastAPI dan proxy Next.js bersama. Jalur privat tetap memerlukan `MARKETSTUDIO_PRIVATE_AI=1`, allowlist `MARKETSTUDIO_PRIVATE_AI_USERS`, mode registrasi `closed`, PostgreSQL, HTTPS melalui proxy dengan secret, entitlement, dan `X-MarketStudio-AI-Consent: 1` sebelum operasi generasi. Konfigurasi model dan kredensial tetap di server. Mode publik eksplisit tetap memblokir AI. Rate limit PostgreSQL membatasi per akun dan seluruh instalasi.

Log Center menampilkan operasi, hasil, request ID, klasifikasi, latensi, model, dan token chat bila dilaporkan provider. Pola teks menghasilkan sinyal dugaan, termasuk saat frasa dikutip untuk tujuan sah. Prompt, isi jawaban, dan kredensial tidak disimpan. Retensi event AI adalah 30 hari dan pembersihan berjalan pada pencatatan berikutnya. Worker dan pemeriksaan provider berkala tetap `Not configured`.

Super Admin production memerlukan secret Base32 unik pada `MARKETSTUDIO_ADMIN_TOTP_SECRET`. Simpan secret melalui konfigurasi server yang terlindungi dan daftarkan authenticator melalui operator tepercaya sebelum cutover. Password dan TOTP harus valid untuk membuat sesi administratif. Kode hanya bisa dipakai sekali dan bukti MFA berlaku delapan jam. Sesi lama wajib login ulang. Cabut sesi administratif saat merotasi secret. Jangan menyalin secret atau kode ke PR dan log.

Persediaan menampilkan stok akhir dan nilai stok dari laporan pada tanggal workspace. Keuangan menampilkan arus kas bersih harian kumulatif sejak awal hari, tanpa menyatakannya sebagai saldo rekening. Sinkronkan menulis ulang proyeksi server ke lembar terhubung tanpa mengubah lembar kustom, revisi, atau instance Univer.

## Remediasi review `a87d2d6`

| ID | Severity | Status | Sumber, akar masalah, dan bukti |
|---|---|---|---|
| A1-RATE | P1 | FIXED | `app/service.py`. Tes login SQLite mereproduksi hitungan 4 dan blokir kosong setelah penolakan kelima. Keputusan kini disimpan sebelum error dikembalikan. Regresi mencakup restart, expiry, pemulihan, throttling SMTP, dan konkurensi global PostgreSQL 17. |
| A1-TOKEN | P1 | FIXED | `app/service.py`. Delapan permintaan verifikasi paralel pada PostgreSQL 17 mereproduksi konsumsi ganda. Row lock kini mengurutkan verifikasi dan reset; login mengunci baris akun saat menerbitkan sesi. Uji PostgreSQL memeriksa satu sukses per token dan pencabutan sesi. |
| B1-SAVE | P1 | FIXED | `web/app/worksheet/editor.tsx`. Debounce yang berakhir saat PUT aktif tidak memicu antrean. Playwright menahan PUT pertama, melewatkan debounce setelah edit kedua, lalu memeriksa kedua edit di database dan status tersimpan setelah PUT kedua. |
| B2-SYNC | P1 | FIXED | `app/workbook.py`, `web/app/worksheet/editor.tsx`. Pembacaan satu snapshot, stage dan rollback linked cells, serta perubahan permission setelah refresh. Playwright memeriksa perubahan role dan identitas canvas. Playwright menolak proyeksi yang kehilangan satu sheet sambil mempertahankan nilai dan workbook. Injeksi setelah mutasi sheet kedua memeriksa rollback sel dan jumlah baris, perhitungan ulang formula, mode baca-saja tetap berlaku, dan edit kustom bertahan pada canvas yang sama. |
| B3-XLSX | P1 | FIXED | `app/v3.py`, `app/workbook.py`. Rumus XLSX dibatasi pada kalkulasi lokal dan sheet name, tipe sel, serta data XML divalidasi. Tes membaca seluruh XML paket. LibreOffice headless membuka workbook uji dan menghasilkan nilai rumus 5 sementara teks `=3+4` tetap literal. Univer 1.6.2 menyediakan IMAGE dan HYPERLINK; preset menonaktifkan keduanya di editor. Playwright menguji IMAGE menghasilkan error rumus tanpa request gambar. |
| C1-PRIVATE | P1 | FIXED | `app/v3.py`, `web/app/studio.tsx`. Capability backend dan persetujuan UI mengontrol jalur privat. Browser HTTPS, Next, FastAPI mode production dan PostgreSQL terisolasi menguji consent, SSE, gambar dan logout dengan provider loopback sintetis. Bukti historis sebelum suspensi production. Provider live ditunda oleh Product Owner. |
| C2-ARTIFACT | P2 | FIXED | `web/app/intelligence/storage.ts`. Request IndexedDB sukses sebelum commit dan kegagalan sebelumnya disembunyikan. Tes browser menyimulasikan quota, abort, dua akun, dua workspace, dan pembatalan transaksi saat identitas berganti. |
| D1-COSTING | P1 | FIXED | `app/workbook.py`. HPP, BEP, pemisahan estimasi dari aktual dan ketidaktersediaan biaya diuji dengan nilai rupiah independen. |
| E1-SETTINGS | P1 | FIXED | `migrations/postgres/0018_runtime_settings.up.sql`, `app/v3.py`. PUT memerlukan MFA dan alasan; regresi PostgreSQL menguji larangan akses biasa, konfirmasi, audit, maintenance efektif dan pencabutan capability secara langsung. |
| F1-DOCKER | P2 | FIXED | `docker/Dockerfile.backend`. Clean build dan smoke mode production terisolasi memeriksa UID non-root, role NOBYPASSRLS, konektivitas PostgreSQL, login, workbook dan aset Creative. |
| B3-XML | P2 | FALSE POSITIVE | `app/v3.py`, `app/workbook.py`. `xml.sax.saxutils.escape` melakukan encoding XML keluaran. |

## Gerbang operator dan reviewer

Gunakan [runbook cutover dan rollback](release-operator-runbook.md) untuk secret TOTP, schema gate, maintenance window, backup, dan keputusan pemulihan setelah produksi menerima tulisan.

- Provider live (**DEFERRED BY PRODUCT OWNER**, di luar gerbang rilis ini). Setelah suspensi dicabut dan pengujian disetujui, di lingkungan terisolasi dengan konfigurasi 9Router dan akun yang disetujui, uji chat, stream, batas waktu, pembatalan, dua read-only tools, gambar, caption dan review. Gunakan data sintetis. Cocokkan request ID dengan audit. Pastikan jalur tanpa consent, tanpa entitlement, dan mode publik menolak sebelum provider dipanggil. Matikan `private_ai` setelah hasil tool siap pada chat uji. Catat error `ai_public_disabled` dan pastikan provider hanya menerima putaran pertama.
- TOTP production (PENDING EXTERNAL VERIFICATION). Provision akun dan enroll secret unik melalui operator. Uji kredensial sah, kode salah, replay, kedaluwarsa, pencabutan sesi dan rotasi secret dengan sesi lama dicabut. Jangan salin secret/kode ke log.
- Screen reader (PENDING EXTERNAL VERIFICATION). Dengan pembaca layar nyata, uji semua kontrol Univer dan Astryx dalam tema terang/gelap, khususnya nama kontrol, status, pergantian sheet, fokus kembali, dan aksi sheet dengan akses read-only.
- Backup dan pemulihan. Sebelum perubahan production, buat backup PostgreSQL dengan mekanisme existing, verifikasi restore ke database terisolasi, dan lakukan dry-run migrasi hingga `0018`. Verifikasi runtime role NOBYPASSRLS, tanpa DDL dan tanpa DELETE pada `runtime_settings`. Pertahankan snapshot rilis frontend dan backend yang kompatibel.
- Rollback. Pulihkan image/rilis backend dan rilis Vercel yang sepasang. Sebelum rollback ke versi tanpa gate suspensi, pastikan `MARKETSTUDIO_PRIVATE_AI` dinonaktifkan pada konfigurasi kedua layanan. Pertahankan perubahan skema aditif bila rollback aplikasi cukup. Jangan jalankan migrasi turun yang membuang data konfigurasi atau arsip. Volume Docker development yang lama mungkin menyimpan `/data/identities.json` milik root. Siapkan akses UID/GID 10001 dengan mode 0600 pada file sebelum memakai image baru. Production compose memakai PostgreSQL dan tidak memasang volume tersebut.
- Smoke production setelah persetujuan. Periksa health, API proxy, login/logout, navigasi empat Studio, laporan dan workbook, aset Creative, serta penolakan chat, gambar, caption dan AI Business Review melalui proxy dan API langsung, termasuk akun yang sebelumnya diizinkan. Database, production smoke dan deploy berada di luar verifikasi lokal.

Regresi browser riwayat chat. `71aed0a` mereproduksi kegagalan akses saat pindah workspace pada satu dari tiga ulangan paralel. Respons capability yang gagal sebelumnya diubah menjadi izin kosong. Kandidat kini mencoba ulang kegagalan sementara satu kali dan menampilkan error pemuatan bila tetap gagal. Logout juga boleh dicoba ulang satu kali karena pencabutan sesi idempoten. Playwright menginjeksikan HTTP 502 pada kedua jalur. Tiga ulangan lulus dengan regresi tersebut. Akar gangguan koneksi pada run lama tetap belum terverifikasi.

Pada release freeze dari `7fb0c85`, Playwright juga menemukan perintah resize biasa ditolak setelah izin tulis dicabut. Sinkronisasi sekarang memakai mutasi internal untuk mengubah ukuran proyeksi dan mengembalikan ukuran awal saat rollback.

Tes provider loopback mereproduksi putaran kedua setelah setting `private_ai` dimatikan saat tool baca selesai, pada stream dan respons biasa. Chat kini membaca setting runtime bersama capability sebelum membuka putaran baru. Tes memastikan masing-masing jalur hanya mengirim satu request.


## Registrasi publik

Product Owner mensyaratkan `MARKETSTUDIO_REGISTRATION_MODE=open`, PostgreSQL 17 dan SMTP production, termasuk verifikasi email serta reset password. Mode publik dan suspensi AI tetap berlaku. Uji browser dengan SMTP loopback dan PostgreSQL terisolasi mencakup registrasi, verifikasi, onboarding, daftar produk dan stok awal kosong, penolakan console admin, reset dan isolasi tenant. Pengiriman SMTP production belum diverifikasi.

Workspace dengan `is_demo` menampilkan DATA SIMULASI. Enam akun fixture terisolasi berhasil login pada service, memiliki data sintetis, dan ditolak saat akses tenant lain atau console admin. Lokasi keenam akun demo yang harus dipertahankan dan mekanisme aman untuk kredensial reviewer belum terverifikasi. Pengujian enam akun melalui browser masih pending. Jangan menganggap fixture sebagai akun production.

Regresi Business pada run lokal pertama menerima HTTP 502 saat simulasi retry penjualan. Workbook lulus pada run yang sama. Kedua tes Business lulus saat dijalankan terpisah. Penyebab HTTP 502 belum diketahui dan perlu ditinjau bersama bukti CI, bukan diklasifikasikan selesai hanya berdasarkan rerun.

## Manajemen akun demo privat

Migrasi aditif `0019` menambah binding enam slot ke akun dan workspace. CLI provisioning memakai layanan pembuatan profil, produk, pembelian dan penjualan. Akun produk tetap dimulai dari database tanpa transaksi. Slot dapat ditugaskan setelah seeding selesai. CLI membuat alias baru dan berhenti saat ada konflik dengan akun existing.

Panel Pengguna dan Hak Akses dan API memerlukan Super Admin dengan sesi TOTP yang masih berlaku. Undangan memiliki digest di database, berlaku sekali, dan disampaikan oleh Product Owner melalui kanal privat. Penugasan ulang, pencabutan dan penonaktifan mengakhiri kredensial dan sesi terkait. IP berasal dari header platform Vercel yang dipetakan oleh proxy autentik melalui HTTPS. IP disamarkan di daftar sesi dan pembukaan alamat lengkap dicatat. Pembersihan metadata berjalan saat startup serta setiap menit dan diuji pada PostgreSQL 17.

Bukti lokal mencakup enam akun melalui Chromium dan API mode production dengan PostgreSQL 17 terisolasi, SMTP loopback untuk registrasi reviewer, serta browser yang memakai emulasi ingress Vercel. Verifikasi deployment dan akun production tetap menunggu persetujuan cutover. [Checklist dan kriteria penerimaan](release-task-list.md)
