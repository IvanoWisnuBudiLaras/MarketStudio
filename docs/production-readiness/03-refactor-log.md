# Log pekerjaan Jobs (2026-12-10)

## Arsitektur
- Antrean durable berbasis database: `jobs` + `job_schedules` (migration `migrations/postgres/0022_jobs.{up,down}.sql`, RLS dan grant runtime). Bootstrap tabel di `app/db.py` untuk mode SQLite.
- `app/jobs.py` memegang seluruh transaksi antrean: `enqueue_tx` (idempotency per kunci + batas kedalaman), `claim_tx` (write lock `jobs:claim`, lease 60 detik), `heartbeat_tx`, `complete_tx`, `fail_tx` (backoff 5s→300s, maks 3 percobaan default), `recover_expired_tx`, `cancel_tx`, `retry_tx`, `list_jobs_tx`, `get_job_tx`, `register_schedule_tx`, `scheduler_tick_tx` (lease `jobs:scheduler`, idempotency `schedule:{name}:{next_run_at}`).
- Worker standalone `app/worker.py` (`python -m app.worker`): argparse `--concurrency`, `--poll-interval`, `--with-scheduler/--no-scheduler`, `--drain-timeout`; SIGTERM/SIGINT berhenti rapi; menutup service saat keluar.
- Scheduler standalone memakai lease DB sehingga tidak ada dua sederhana memicu jadwal yang sama; bertahan setelah restart.
- Docker: service `worker` terpisah di `docker-compose.yml` dan `docker-compose.prod.yml` (image backend, `command: ["python", "-m", "app.worker"]`, `stop_grace_period: 25s`, `restart: unless-stopped`, `depends_on` postgres healthy). Siklus hidup worker tidak terikat API/serverless.
- Service wrapper tipis di `app/service.py`: `enqueue_job`, `claim_job`, `heartbeat_job`, `complete_job`, `fail_job`, `cancel_job`, `retry_job`, `list_jobs`, `get_job`, `register_schedule`, `scheduler_tick`, `recover_expired_jobs`, `purge_settled_ai_quota`, `run_backup_job`, `list_job_schedules`, `set_job_schedule_enabled`.

## Fitur nyata yang memakai antrean
- Impor katalog massal: `POST /v1/workspaces/{workspace_id}/offerings/import-jobs` (202) → handler `catalog.bulk_import`. Per baris `create_offering` dengan idempotency `job:{job_id}:{index}`; kegagalan per baris dicatat di `failed` tanpa menggagalkan seluruh job; progress tiap ~5%; maks 500 baris (`MAX_BULK_IMPORT_ROWS`). Klien web `web/app/lib/jobs.ts` (`enqueueBulkImport`, `waitForJob`) dipanggil dari `ProdukSubmenuView` di `web/app/business-submenus.tsx`.
- Poster image: `POST /v1/workspaces/{workspace_id}/creative-image-jobs` (202) → handler `creative.poster_image` memanggil `generate_creative_image` (kuota, audit, provenance tetap di jalur domain). Error 4xx selain 429 menjadi `PermanentJobError`; 429/transien di-retry. Klien `enqueuePosterJob` dipakai `web/app/creative-image-studio.tsx` bila produk dipilih; hasil diambil dari `creative-assets`.
- Ulangi impor gagal: `POST /v1/workspaces/{workspace_id}/offerings/import-jobs/{job_id}/retry-failed` (202) → `service.retry_failed_import` memvalidasi hak `products.write`, workspace/kind/status, lalu men-enqueue ulang hanya baris gagal dengan `row_indexes` dan `idempotency_prefix` asli. Kunci idempotensi default `retry:{job_id}:{jumlah}` sehingga klik ganda memutar ulang job yang sama, bukan menggandakan. Handler `catalog.bulk_import` memakai `{prefix}{index_asli}` sebagai kunci per baris. Tombol "Ulangi N Baris Gagal" ada di `web/app/business-submenus.tsx`.

## API
- `GET /v1/workspaces/{workspace_id}/jobs/{job_id}` (scoped workspace, 404 `job_not_found` bila beda workspace).
- Admin: `GET /v1/admin/jobs` (filter status/kind/workspace, limit/offset), `POST /v1/admin/jobs/{job_id}/retry`, `POST /v1/admin/jobs/{job_id}/cancel`, `GET /v1/admin/job-schedules`, `PUT /v1/admin/job-schedules/{name}`. Semua super admin (`_assert_super_admin`).
- Health `get_admin_system_health` kini melaporkan jumlah job per status, `active_leases`, `schedules_enabled`, `scheduler_last_run`, `scheduler_lease_until`, serta `worker_monitoring` `active`/`idle` dari data DB.

## Pengujian
- `tests/test_jobs.py`: 19 test (enqueue/klaim/lease/expiry/backoff/cancel/retry/idempotency/scheduler lease/worker drain/crash recovery/admin endpoints/health/bulk import partial+retry idempotent/poster error mapping/retry-failed import tanpa duplikasi).
- `tests/test_postgres.py`: migration 0022 + tabel `jobs`, `job_schedules` terverifikasi di PostgreSQL 17.
- Full suite PostgreSQL: lihat 04-evidence.md.

## Rollback
- Migration `0022_jobs.down.sql` menghapus `job_schedules` dan `jobs`. Worker dapat dihentikan tanpa memengaruhi API; job yang sedang berjalan dipulihkan `recover_expired_tx` setelah lease habis.

## Evaluasi dan keputusan lanjutan (2026-12-10)
- Pembagian Next.js serverless dan Python: Next.js tetap lapisan edge (allowlist rute proxy, gating runtime lokal/produksi, penyajian UI) dan Python tetap satu-satunya lapisan aturan bisnis. Migrasi CRUD biasa ke Next.js ditolak untuk saat ini karena akan menduplikasi invariant domain (RLS, ledger, capability, kuota) dalam dua bahasa; risiko divergensi lebih besar daripada manfaat latensi yang belum terukur. Justifikasi, alur lama/baru dan batas: dokumen ini + BASELINE.md. Manfaat terukur saat ini: satu implementasi aturan bisnis, suite 255 test.
- Operasi bulk price, archive, restore, dan photo: tetap sinkron karena menyentuh satu atau sedikit baris dalam transaksi pendek; antrean akan menambah latensi tanpa manfaat. Yang mahal dan lama (impor massal hingga 500 baris, generasi poster) memakai job durable.
- Jalur generasi gambar biasa (`/images/generations`) tetap sinkron: tidak ada persistensi aset, hasil sekali pakai, dan timeout provider dibatasi. Poster yang disimpan ke Studio selalu lewat `creative.poster_image`.
- Kuota/cancel/crash/settlement poster: cancel menandai attempt `cancelled` sehingga retry selalu 409 permanen; crash meninggalkan attempt `pending` sehingga retry worker juga 409 permanen dan reservasi kuota dibersihkan job `ai_quota.cleanup` (tidak ada tagihan ganda dari sisi aplikasi). Retry worker hanya memakai ulang attempt `failed`. Provider tidak menyediakan idempotency key, sehingga jaminan bebas tagihan ganda dibatasi oleh desain ini.
- Overhead Base64 dan penyimpanan gambar: PNG disimpan sebagai BYTEA di `creative_image_attempts`; API mengembalikan base64 (sekitar +33% ukuran). Hasil job tidak memuat `preview_data_url`. `GET creative-assets` mengirim `data_url` untuk semua aset siap, sehingga biaya tumbuh linear terhadap jumlah aset; batas ini diterima untuk skala saat ini, jalur peningkatan: filter `asset_id` atau endpoint biner terpisah bila galeri membesar.
- Progres job: hanya lease owner berstatus `running` yang dapat memperbarui (heartbeat), nilainya tersimpan di tabel `jobs` dan dibaca admin/health/klien, sehingga progres mencerminkan pemrosesan aktual.
- Circuit breaker provider AI: `app/resilience.py` (per URL upstream, thread-safe, ambang 5 kegagalan, jeda pemulihan 30 detik, half-open satu percobaan). Dipasang di transport chat (`app/chat_9router.py::_open_upstream_turn`) dan gambar (`app/image_9router.py::generate_9router_image`): 5xx/408/504/timeout/koneksi gagal menambah hitungan, respons sukses menutup kembali; saat terbuka permintaan langsung ditolak 503 `*_provider_unavailable` alih-alih menembak upstream yang mati. 429 dan 4xx dianggap upstream hidup dan tidak membuka breaker. Uji: `tests/test_resilience.py`.

## Capability registry dan fallback chat terbatas

- `app/ai_capabilities.py`: satu registry `capability -> service konfigurasi` (`chat`/`caption`/`review` -> `message`, `poster` -> `generative`) plus `capability_view()` tanpa secret. `vision` ditandai belum didukung.
- Fallback chat dibatasi `MAX_FALLBACK_MODELS = 2` lewat `NINE_ROUTER_CHAT_FALLBACK_MODELS`; hanya 5xx/408/504 dan timeout yang berpindah model. Auth (401/403), 429, dan kegagalan koneksi langsung berhenti supaya permintaan tidak diputar ulang membabi buta.
- `_open_upstream_turn` mengembalikan model yang benar-benar melayani; sesi streaming dan completion melaporkan model itu (bukan model utama) dan tetap memakai breaker per URL. Tool call yang sudah dieksekusi tidak diulang saat fallback.
- Uji: `tests/test_chat_fallback.py` (8 tests, termasuk streaming fallback) dan kuota manual workbook `tests/test_workbook_persistence.py::test_manual_workbook_save_and_export_do_not_consume_ai_quota`.
- Probe koneksi provider tidak lagi hijau palsu: HTTP 401/403 kini `reachable: false` dengan pesan "token/kredensial ditolak"; hanya respons sukses yang hijau. Uji: `tests/test_ai_config.py::test_connection_probe_is_not_green_on_rejected_credentials` dan `test_failed_save_keeps_last_valid_configuration`.
- Rekonsiliasi usage: token provider yang dilaporkan diakumulasi per principal (uji `tests/test_ai_quota.py::test_committed_tokens_accumulate_for_reconciliation`); tidak ada estimasi biaya tanpa harga upstream.
- Workbook manual: simpan dan ekspor XLSX via API tidak mengurangi kuota AI (`tests/test_workbook_persistence.py::test_manual_workbook_save_and_export_do_not_consume_ai_quota`).

## 2026-12-11 XLSX impor + preservasi teks auto-cast
- `POST /v1/workspaces/{id}/worksheet/import` (JSON base64, maks 3 MB): `parse_xlsx_workbook` di `app/workbook.py` memakai zip bounded (jumlah member, ukuran uncompressed, tolak terenkripsi), shared strings, inline string, formula dengan cached value, boolean/angka, unescape `_xHHHH_`, validasi nama sheet, melewati sheet tersembunyi/dicadangkan/duplikat dengan daftar `limitations`, dan batas baris/kolom/sel yang sama dengan ekspor. Ekspor -> impor round-trip diuji.
- UI `Impor .xlsx` di editor worksheet: sheet bernama sama ditimpa, sheet baru dibuat via `insertSheet`; allowlist proxy Next.js ditambah `worksheet/import`.
- `workbook-adapter.ts`: `AUTO_CAST_SENSITIVE_TEXT` memaksa tipe teks untuk nilai berawalan 0/+ , 12+ digit, atau mirip notasi ilmiah agar NID/NIK/telepon/SKU tidak berubah saat disimpan.
- Test: `tests/test_workbook_persistence.py::test_xlsx_import_round_trips_export_and_skips_reserved_sheets`; `web/tests/workbook-adapter.test.mjs`.
- Toolbar worksheet: `Lebar otomatis` menghitung lebar kolom dari isi sel (maks 320 px) dan `Bungkus teks` men-toggle `setWrap`; keduanya memanggil `markDirty` agar autosave berjalan. Tinggi baris mengikuti isi secara default di Univer (no forced height).

- Impor kini tidak langsung menimpa: setelah file di-parse, UI menampilkan pilihan `Ganti isi lembar`, `Gabungkan`, atau `Buat lembar baru` (plus Batal) beserta daftar nama lembar yang bentrok; ringkasan setelah penerapan menampilkan jumlah lembar dan alasan data/lembar dilewati dari `limitations` server.
- Parser XLSX mempertahankan identifier panjang sebagai teks: nilai numerik berawalan nol atau 16+ digit tidak dikonversi ke float (`tests/test_workbook_persistence.py::test_xlsx_import_keeps_long_identifiers_as_text`).
- Batas 320 px adalah batas aksi `Lebar otomatis` saja; resize manual kolom oleh pengguna di Univer tidak dibatasi.
- Verifikasi: `.venv/bin/python -m unittest tests.test_workbook_persistence` -> 15 tests OK (skipped=1); `node --test web/tests/workbook-adapter.test.mjs` -> 6 pass; `npx tsc --noEmit` -> exit 0. Verifikasi visual/browser belum dilakukan.

## Review independen 2026-12-11

Fencing worker, saldo kuota lintas workspace, persistensi dimensi workbook, probe provider, aksesibilitas, dan query ringkasan admin masing-masing diperbarui berdasarkan temuan. [Perubahan, bukti, dan batas verifikasi](06-independent-review.md#perbaikan-dan-verifikasi)

## Remediasi integritas dan Spreadsheet

- **Poster dan kuota.** Migrasi 0026 mengikat setiap dispatch job baru ke reservasi. Simpan hasil, penyelesaian kuota, dan status job dalam satu transaksi. Recovery dan pembatalan mengunci baris job, menutup attempt, dan mengembalikan reservasi tepat sekali. Penolakan 429 tersedia untuk retry. Saat provider mungkin sudah menerima permintaan, tandai hasil tidak pasti dan blokir replay job tersebut. Provider saat ini tidak punya mekanisme idempotensi atau pemeriksaan status yang membuktikan hasil pasca-crash. Reservasi lama tanpa relasi dispatch tidak direkonsiliasi berdasarkan tebakan. Migrasi turun menolak berjalan selama dispatch belum diselesaikan.
- **Spreadsheet.** Migrasi 0027 mempertahankan data lama sebagai workbook default dan memakai kunci gabungan usaha/workbook. Revisi CAS dipisah per workbook. Template menampilkan proyeksi resmi baca-saja, Kustom menyimpan lembar independen. Tambah, ubah nama, dan duplikasi tersedia untuk pemilik. Duplikasi membawa data custom dalam revisi sendiri dan membangun ulang proyeksi Template dari sumber resmi. Preferensi browser memulihkan workbook dan lembar aktif per akun dan usaha. Pilihan workbook dinonaktifkan saat perubahan belum tersimpan. AutoFit baris memakai Univer, sedangkan lebar dan wrap mengikuti batas data workbook. Migrasi turun menolak berjalan jika ada workbook tambahan atau nama workbook default berubah.
- **Fallback chat.** Provider sekunder memiliki endpoint, model, serta rahasia runtime sendiri. Persetujuan eksplisit diperlukan. Fallback lintas provider hanya tersedia sebelum respons putaran pertama dan sesi tetap memakai provider yang melayani putaran tersebut. Dua endpoint fixture memeriksa JSON, SSE, kredensial terpisah, dan penolakan autentikasi. AI produksi tetap dinonaktifkan.
- **Bukti.** Fault injection lokal mencakup reservasi, provider, finalisasi, dan setelah commit. PostgreSQL 17 menjalankan 296 tes pada checkpoint akhir. Enam perjalanan Playwright lulus, termasuk tambah, rename, duplikasi, AutoFit dan ganti workbook, serta autosave dan pemulihan lembar aktif. Tes Node 50 lulus dan build Next.js berhasil. [Spreadsheet 390 px](evidence/remediation-worksheet-390.png) · [Spreadsheet 1440 px](evidence/remediation-worksheet-1440.png)
- **Kinerja gabungan.** API dan worker berbagi batas memori 1,5 GiB dalam satu cgroup, PostgreSQL mendapat 512 MiB. Ketiganya memakai dua CPU yang sama. Pada 20 koneksi dan 100.000 job historis, API admin melayani 138,7 respons/detik dengan p95 187,1 ms dan nol error. Worker menuntaskan 80 impor saat sampel. API/worker mencapai puncak memori sekitar 94,7 MiB dan PostgreSQL tercatat 78,84 MiB pada snapshot. [Data pengukuran](evidence/remediation-combined.json)
