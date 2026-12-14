# 05 Handoff

Ringkasan serah-terima agen implementasi ke agen verifikasi kedua. Bahasa laporan Indonesia; bukti perintah tetap apa adanya.

## Identitas pekerjaan
- Repo: `/mnt/windows/dev/web/MarketStudio`, branch `main`.
- Baseline rilis: `c592f68`; kandidat: `7fb0c85`.
- Checkpoint aman perubahan pengguna: `git stash create` = `58d83639f165c7f784dada1ee88a835a6f1473a9` (tidak dipush).
- Kontrak: 98 item acceptance (K/M), target lulus >= 89. Daftar: `02-acceptance.csv`.
- Lingkungan: Python 3.14.8 (`.venv`), Node + `web/node_modules`, Next.js 16.4.6, React 19.3.1, PostgreSQL 17 (docker `marketstudio-postgres`, port host 5433).

## Skor terpisah (jangan digabung)
1. Implementasi kode: 98 item dinilai status di `02-acceptance.csv` (2026-12-11): 41 PASS, 31 PASS_TERMINAL, 8 PASS_CONTRACT, 10 PARTIAL, 8 BLOCKED.
2. PASS_TERMINAL: 29 item punya bukti perintah/tes langsung. PASS_CONTRACT (15) lulus tes kontrak tetapi belum diverifikasi live/visual.
3. PASS final: otoritas agen kedua (termasuk R06). Agen ini TIDAK mengklaim PASS final. Item berstatus PASS/PASS_TERMINAL/PASS_CONTRACT = 80 dari 98; 10 PARTIAL dan 8 BLOCKED menunggu verifikasi kedua (target 89).
4. Verifikasi visual/browser/device TIDAK dilakukan agen ini (model tanpa input gambar).

## Selesai pada sesi lanjutan Jobs
- Enqueue idempotensi tahan race: `INSERT ... ON CONFLICT (workspace_id, kind, idempotency_key) ... DO NOTHING`, lalu baca job yang ada.
- Retry worker poster memakai ulang attempt `failed` (`retry_failed`), sehingga retry 429/transien tidak mati 409; attempt `ready`/`cancelled` tetap 409. Reserve kuota yang gagal menandai attempt `failed`.
- Retry baris impor gagal tanpa duplikasi (`service.retry_failed_import`, kunci `retry:{job_id}:{n}`; klik ganda memutar ulang job sama).
- Progress job = heartbeat lease owner, tersimpan di kolom `jobs`, tampil di health/UI (bukan progress palsu).
- Evaluasi dan dokumentasi arsitektur di `03-refactor-log.md`.

## Bukti perintah (dokumen rinci: 04-evidence.md)
- Suite tanpa PostgreSQL: `Ran 258 tests in 62.835s`, `OK (skipped=33)`, exit 0 (`/tmp/fulltest8.log`).
- Suite dengan PostgreSQL live: `Ran 258 tests in 116.025s`, `OK`, `PG_EXIT=0` tanpa skip (`/tmp/fulltest_pg6.log`).
- Build web: `BUILD_EXIT=0` (`/tmp/build_webpack5.log`); `npx tsc --noEmit -p .` bersih.
- Compose: dev valid; prod valid hanya bila `MARKETSTUDIO_PROXY_SECRET`, `MARKETSTUDIO_ADMIN_TOTP_SECRET`, `POSTGRES_PASSWORD` diisi.
- Benchmark 100 job di 2 vCPU/2 GB proxy: ~79 job/s, 12,6 ms/job, 42,9 MB RSS, 1 koneksi DB (`04b-resource-measurement.md`).

## Item blocked (butuh agen 2 / akses / perangkat)
- I01, I02, I10: kredensial provider AI nyata dan model vision tidak tersedia; AI produksi ditangguhkan Product Owner.
- P03, P04, P06, P07: kualitas poster/vision/provider hanya bisa dinilai dengan provider live + review visual.
- R06: deployment dan smoke test target aktual butuh akses deployment (tidak diizinkan sesi ini).
- U01/U05, P10: review visual/perangkat nyata dan bukti kuota AI live (U03 tetap PARTIAL: error/retry/empty state tidak dapat dipicu deterministik).
- U01/U05: review visual dan perangkat nyata (model tanpa input gambar).


## Sprint implementasi final (2026-12-11)
- P01 PASS: foto produk server-backed (`offering_photos`, migrasi 0025; original dan preview terpisah; otorisasi workspace; E2E `web/e2e-p01-photo.mjs` unggah/simpan/reload/hapus).
- F01 PASS: before/after setara di 2 vCPU/2 GiB (`/v1/admin/system` 20 conn: p95 62,3 -> 91,1 ms, 435 -> 364 rps; `/health` 50 conn: p95 273,8 -> 277,3 ms, 578 -> 587 rps; 0 error semua run).
- U02/U06/U07 PASS (DOM internal scan, reduced-motion + 12 tab stop unik, unduhan export UI nyata); S16 PASS (Univer drawing image); P08 PASS (undo/redo + drag/resize); F02 PASS (write 325 rps p95 69,5 ms, RSS ~61 MB).
- A02 PASS per keputusan D22; C06/C07/C08/Q04/I04 PASS; R04/D08/R03 PASS; 8 halaman admin diaudit tanpa temuan.
- Suite backend final `SUITE:0`, `npx tsc --noEmit` `TSC:0`, `npm run build` `BUILD:0`.
## Checklist untuk agen verifikasi kedua
1. Jalankan ulang suite tanpa dan dengan `MARKETSTUDIO_TEST_POSTGRES_URL`; cocokkan jumlah dan exit code.
2. Buka `02-acceptance.csv`; untuk tiap PASS_TERMINAL/PASS_CONTRACT cocokkan bukti yang dikutip; turunkan status bila bukti tidak cukup.
3. Periksa item PARTIAL untuk memutuskan naik/tetap/turun; R06 keputusan agen 2.
4. Review visual UI (browser, desktop/tablet/mobile) dan Creative Studio bila model mendukung gambar.
5. Periksa diff Git: 82 file termodifikasi, 73 untracked; jangan reset. Bandingkan dengan checkpoint bila perlu.
6. Uji migrasi naik/turun 0020-0025 pada salinan DB; lihat `03-refactor-log.md`.

## Migrasi dan rollback
- Migrasi baru: `0020`-`0025` (`0020_ai_provider_configs`, `0021_ai_quota`, `0022_jobs`, `0023` indeks query, `0024_ai_capability_models`, `0025_offering_photos`; masing-masing `.up.sql`/`.down.sql`, RLS + runtime grants).
- Rollback: jalankan `.down.sql` berurutan 0022, 0021, 0020; worker dihentikan lebih dulu. Job berjalan dipulihkan `recover_expired_tx` setelah lease habis.
- Tidak ada deploy produksi, merge, atau push dalam sesi ini.

## Limitasi yang harus disebut di laporan akhir
- Tidak ada verifikasi visual, provider live, backup/restore produksi, deployment, atau CI target.
- Skor akhir hanya dapat ditetapkan setelah verifikasi kedua.

## Keputusan independen 2026-12-11

Status dan bukti awal di atas bersifat historis. Matriks menyimpan penilaian independen untuk seluruh 98 persyaratan dan menyimpan status awal dalam kolom tersendiri. Release gate belum lulus dan deployment tidak dijalankan. [Matriks](02-acceptance.csv) · [Laporan dan tindak lanjut](06-independent-review.md)

## Checkpoint remediasi

Matriks kini mencatat 40 dari 98 kriteria dengan bukti lulus, 50 parsial, dan 8 terblokir. Kolom `remediation_category` mengelompokkan 51 kriteria yang parsial saat remediasi dimulai. S03 lulus melalui perjalanan browser dan bukti isolasi API. Gate produksi tetap tertahan, terutama untuk CRUD grid dan penguncian operasi massal, pemulihan reservasi historis tanpa korelasi, serta kemampuan Creative/AI yang memerlukan implementasi dan verifikasi provider. [Perubahan dan bukti](03-refactor-log.md#remediasi-integritas-dan-spreadsheet)
