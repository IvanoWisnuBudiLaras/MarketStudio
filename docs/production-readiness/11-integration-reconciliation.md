# Rekonsiliasi Integrasi MarketStudio (2026-12-14)

- **Worktree:** `/tmp/marketstudio-integration-20261214`
- **Branch:** `codex/integrate-creative-20261214`
- **Checkpoint Integrasi:** `2f85289` (mengamankan perubahan fungsional & Creative UX di atas `e272ba9`, `2e2d7b4`, `976c856`, `07e1b80`)

## 1. Rekonsiliasi `02-acceptance.csv` (98 Kriteria)

- **Baseline permanen tersimpan:** Salinan asli 98 kriteria (`MarketStudio_Acceptance_Checklist_2.csv`) disimpan utuh di `docs/production-readiness/02-acceptance-baseline-98.csv` (`98` ID unik `A01`–`R07`), dan dilindungi dari truncation oleh `tests/test_acceptance_matrix.py`.
- **Rekonsiliasi penuh 98 / 98 terhadap definisi asli:**
  - Seluruh 98 baris di `docs/production-readiness/02-acceptance.csv` kini mencocokkan ID, Gate (`K`/`M`), dan Kriteria verbatim dari `02-acceptance-baseline-98.csv` tanpa tag rekonstruksi dan tanpa mengarang status `PASS`.
  - **Tally Aktual (98 / 98):**
    - `PASS_TERMINAL`: **33**
    - `PASS_CONTRACT`: **19**
    - `PASS`: **2**
    - **Total PASS-class:** **54 / 98**
    - `PARTIAL`: **39**
    - `BLOCKED`: **5**
- **Dokumentasi Creative Studio permanen:** `docs/products/creative-studio/ACCEPTANCE_CRITERIA.md` kini menyimpan tabel kanonik `P01`–`P10` dan seluruh kontrak UX/implementasi terbaru (`P07`, `P08`, `P09`, `P10`, `U01`/`U03`/`U07`).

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
