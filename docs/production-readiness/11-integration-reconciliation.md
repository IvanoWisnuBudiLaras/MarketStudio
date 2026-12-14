# Rekonsiliasi Integrasi MarketStudio (2026-12-14)

- **Worktree:** `/tmp/marketstudio-integration-20261214`
- **Branch:** `codex/integrate-creative-20261214`
- **Checkpoint Integrasi:** `2f85289` (mengamankan perubahan fungsional & Creative UX di atas `e272ba9`, `2e2d7b4`, `976c856`, `07e1b80`)

## 1. Rekonsiliasi `02-acceptance.csv` (98 Kriteria)

- **Temuan backup:** Seluruh salinan `docs/production-readiness/02-acceptance.csv` di Git (`3e34cf45`) dan worktree hanya berisi **55 baris** (`A01`–`P06`) karena terpotong pada sesi sebelumnya (`.projectmem/issues/0059` & `0076`).
- **Rekonstruksi jujur tanpa mengarang requirement/PASS:**
  - 55 baris asli (`A01`–`P06`) dipertahankan verbatim, hanya menambah bukti teruji terbaru pada `C05`, `Q04`, dan `W03`.
  - 40 baris pasca-`P06` yang terdokumentasi eksplisit di `05-handoff.md`, `07-functional-completion.md`, `09-remaining-core.md`, dan `evidence/creative-ux-handoff-20261213.md` (`P07`–`P10`, `S01`–`S18`, `U01`–`U07`, `F01`–`F05`, `R01`–`R06`) direkonsiliasi dengan penanda `[rekonstruksi dari dokumen readiness; CSV asli pasca-P06 hilang dari backup]`.
  - **Tally Terenumerasi (95 / 98, 3 ID tidak ditemukan di backup tanpa mengarang):**
    - `PASS_TERMINAL`: **32**
    - `PASS_CONTRACT`: **18**
    - `PASS`: **2**
    - **Total PASS-class:** **52**
    - `PARTIAL`: **37**
    - `BLOCKED`: **5**
    - `UNVERIFIED_MISSING_BASELINE`: **1** (`S01`)
    - Hilang dari backup (tidak dikarang): **3**

## 2. Fungsionalitas Terverifikasi

1. **Reservasi & Penyelesaian Token Global Atomik (`app/quota.py`, `app/service.py`, `app/v3.py`, `tests/test_ai_quota.py`)**
   - `reserve_tx` dan `settle_tx` memperoleh lock `ai_quota:__global__:<day>:tokens` sebelum lock per-principal (`ai_quota:<principal>:<day>:<operation>`) sehingga batas `MARKETSTUDIO_AI_GLOBAL_DAILY_TOKEN_LIMIT` ditegakkan atomik lintas request konkuren.
   - Pembatalan/gagal (`refunded`) mengosongkan token tereservasi (`tokens = 0`), sedangkan `committed` memindahkan token aktual ke `ai_daily_usage.tokens`.
   - `test_concurrent_global_token_reservation_and_atomic_settlement` (8 thread konkuren terhadap limit `2500`, estimasi `1000` token/request) meluluskan tepat 2 reservasi dan menolak 6 dengan `429 ai_global_token_budget_exceeded`, lalu memulihkan sisa `2100` token setelah 1 commit (`400`) + 1 refund.
2. **Investigasi Muse `poster_outcome_unknown` Tanpa Mengulang Generasi Berbayar (`app/service.py`, `tests/test_jobs.py`)**
   - Inspeksi fixture `/tmp/ms-muse-live-c7hzos73/fixture.sqlite` mengonfirmasi job `creative.poster_image` gagal dengan `poster_outcome_unknown`, tabel `poster_dispatches` kosong pasca-eksekusi, `creative_image_attempts` berstatus `cancelled`, dan kuota tetap tertahan sampai rekonsiliasi historis.
   - `known_rejection` pada `generate_creative_image` kini mencakup error pre-billing (`image_provider_unavailable`, `image_provider_unconfigured`, `image_provider_unauthorized`) agar tidak memicu `poster_outcome_unknown`, sementara error pasca-dispatch (`image_provider_timeout`, `image_output_invalid`, `image_provider_failed`) tetap non-retryable (`poster_outcome_unknown`) untuk mencegah penagihan ganda.
   - Ditambahkan event audit aman `creative_image.failed` (`error_code`, `known_rejection`, `offering_id`, tanpa secret/URL) untuk diagnosa tanpa panggilan ulang ke provider.
3. **Verifikasi DNS Deadline & Batas Resource Unduhan Gambar (`tests/test_egress.py`, `tests/test_image_9router.py`)**
   - Seluruh uji `test_stalled_resolution_does_not_hold_caller_past_deadline`, `test_slow_chunks_stop_at_deadline`, `test_expired_deadline_does_not_connect_after_resolution`, dan `test_rebinding_answer_is_rejected_at_connect` lulus.
4. **Hasil Suite Terarah Pasca-Perubahan**
   - `.venv/bin/python -m unittest tests/test_ai_quota.py tests/test_egress.py tests/test_image_9router.py tests/test_ai_image.py tests/test_jobs.py tests/test_poster_export.py -v` → **78/78 OK**
   - `cd web && npx tsc --noEmit` → **0 errors**
   - `cd web && node --test tests/*.test.mjs` → **52/52 pass**

## 3. Blocker Tersisa
- Provider AI live terkonfigurasi & terverifikasi (`P02`–`P04`, `P06`, `I01`–`I05`, `I09`, `Q06`).
- Pengujian perangkat iOS/Android fisik untuk keyboard virtual & notch (`U05`).
- Akses deployment, TOTP production, dan smoke test target (`R01`–`R06`).
- Pemulihan 3 ID acceptance yang hilang dari backup CSV asli pasca-`P06`.
