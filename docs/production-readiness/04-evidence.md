# Bukti terminal (2026-12-10)

Semua bukti adalah keluaran terminal nyata, bukan asumsi. Skor PASS final adalah wewenang agen verifikasi 2.

## Test suite
| Perintah | Hasil | Log |
|---|---|---|
| `.venv/bin/python -m unittest discover -s tests -q` | `Ran 258 tests in 62.835s`, `OK (skipped=33)`, exit 0 | /tmp/fulltest8.log |
| `MARKETSTUDIO_TEST_POSTGRES_URL=... .venv/bin/python -m unittest discover -s tests -q` | `Ran 258 tests in 116.025s`, `OK`, `PG_EXIT=0` (tanpa skip) | /tmp/fulltest_pg6.log |
| `docker compose -f docker-compose.yml config -q` | `COMPOSE_DEV_OK` | terminal |
| `docker compose -f docker-compose.prod.yml config -q` (env secret dipasok) | `COMPOSE_PROD_OK` | terminal |
| `.venv/bin/python -m unittest tests.test_jobs -q` | `Ran 19 tests`, `OK` | terminal |
| `.venv/bin/python -m unittest tests.test_ai_image -q` | `Ran 6 tests`, `OK` | terminal |
| `.venv/bin/python -m unittest tests.test_resilience tests.test_chat_9router tests.test_image_9router -q` | `Ran 18 tests`, `OK` | terminal |
| `npx tsc --noEmit -p .` (web) | tanpa error | terminal |
| `npx next build --webpack` | `✓ Compiled successfully in 3.4min`, `BUILD_EXIT=0` | /tmp/build_webpack5.log |

33 skip tanpa URL PG berasal dari satu gerbang tunggal `MARKETSTUDIO_TEST_POSTGRES_URL` untuk test integrasi PostgreSQL 17. Dengan URL nyata, seluruh 258 test lulus.

## PostgreSQL
- PostgreSQL 17 via docker `marketstudio-postgres`, host port 5433.
- Migration `0021_ai_quota` dan `0022_jobs` diterapkan pada database bersih dan lolos pemeriksaan tabel yang diharapkan (`tests/test_postgres.py`).

## Jobs
- `tests/test_jobs.py` (20 test): enqueue/klaim/lease/expiry/backoff/cancel/retry/idempotency, lease scheduler mencegah double-fire, worker multi-thread drain dan stop rapi, crash recovery me-requeue job running setelah lease habis, admin endpoints, ringkasan health, impor massal partial-success + retry idempoten, poster 4xx → permanent / 429 → retry, ulangi impor gagal hanya baris gagal tanpa duplikasi baris sukses (klik ganda memutar ulang job yang sama).
- Queue berjalan di proses worker terpisah (`python -m app.worker`), tidak terikat siklus API/serverless (W01).

## Belum dapat dibuktikan agen ini
- Pengujian provider AI nyata (kredensial dan Model ID belum tersedia; aktivasi AI production ditangguhkan Product Owner).
- Verifikasi visual/UI, screen reader, TOTP production, smoke test production, backup/restore production, deployment.

## Pengujian independen 2026-12-11

Bukti browser, pembangunan aplikasi, pengujian terarah, dan verifikasi PostgreSQL terkini dicatat bersama batas cakupannya. [Laporan independen](06-independent-review.md)
