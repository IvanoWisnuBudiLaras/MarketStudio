# MANUAL DEVELOPMENT HANDOFF · MARKETSTUDIO

## Serah terima final ke Product Owner · 2 Desember 2026

**Kode aplikasi terverifikasi:** `e8cfb013db4b48e2456e99164f5e73bb8692da80` (`main`, merge PR #97). Commit dokumentasi handoff hanya mengubah berkas ini. Gunakan bagian ini sebagai status terkini. Bagian V3 dan instruksi lama di bawah disimpan sebagai riwayat.

### Perubahan yang ditutup

| PR | Head yang direview Nexus | Commit merge | Issue |
| --- | --- | --- | --- |
| [#93](https://github.com/IvanoWisnuBudiLaras/MarketStudio/pull/93) · biaya langsung aktual jasa | `abca233fa4c3793208d5577600dd245b9df69503` | `24b45faaec18ec2e45672ef49ee54623e1c1f815` | #92 ditutup |
| [#95](https://github.com/IvanoWisnuBudiLaras/MarketStudio/pull/95) · status laporan harian | `bfb964c992afdcff391ed8c88f8adc2c2aa70a42` | `19b08a1a441da6fac480f33e7925fdda8d02c3ee` | #94 ditutup |
| [#97](https://github.com/IvanoWisnuBudiLaras/MarketStudio/pull/97) · lebar layout Persediaan dan Keuangan | `1994338545d18f4761bffc61dc83bd86c0c356d7` | `e8cfb013db4b48e2456e99164f5e73bb8692da80` | #96 ditutup |

Ketiga job wajib lulus pada head masing-masing PR. PR #95 masuk `main` sebelum #97. Base baru #97 memiliki tree yang sama dengan base yang direview Nexus.

### Status Studio dan prioritas

| Studio | Berfungsi pada checkpoint | Sisa pekerjaan dan tingkat verifikasi |
| --- | --- | --- |
| Business | Enam submenu dari UI tanpa seed bisnis. Onboarding barang/jasa/hybrid, katalog, pembelian, penjualan, stok FEFO untuk profil yang mengaktifkan kedaluwarsa, HPP weighted average, biaya aktual jasa opsional, kas serta laporan. | Alur inti diuji langsung di Docker PostgreSQL. Retur #37, HPP produksi #35 dan waste #34 masih terbuka. Biaya jasa yang belum dicatat tetap `open`; estimasi katalog tidak otomatis dipakai. |
| Intelligence | AI Business Review menggunakan snapshot laporan workspace. Kode provider opt-in, provenance dan benchmark pasar tersedia. | #14 dan #78 terbuka. Provider live, cakupan benchmark dan finalisasi UI belum disertifikasi pada handoff ini. |
| Spreadsheet | Spike Univer berupa satu worksheet editable dengan persistensi nilai/rumus dan referensi angka bisnis yang hanya dibaca. | Adopsi pada workflow bisnis lengkap dan finalisasi UI #78 masih terbuka. Worksheet tidak digunakan untuk memutasi ledger. |
| Creative | Baseline draft poster dan ekspor serta jalur caption/preview tersedia di kode. | Tahap kedua. Caption #16 dan gambar AI #47 terbuka, provider live belum diverifikasi pada handoff ini. |
| Commerce | Baseline katalog dan publikasi/unpublish snapshot publik tersedia di kode. | Tahap kedua. Validasi draft kanal #17 serta persyaratan integrasi kanal #28 masih terbuka. |
| Social | Baseline alur draft tersedia; integrasi kanal belum disertifikasi. | Tahap kedua. Validasi draft #18 dan transisi publikasi #45 terbuka. Tidak ada klaim bahwa posting live telah diverifikasi. |

Prioritas PO adalah Business, Intelligence, lalu Spreadsheet. Creative, Commerce, dan Social masuk tahap kedua.

### Menjalankan preview V3

Jalankan dari `/mnt/windows/dev/web/MarketStudio`. Layanan preview mengikat loopback. Frontend di `http://127.0.0.1:8765`, backend di `http://127.0.0.1:8101/health`, dan PostgreSQL lokal di port 5433. Compose ini untuk pengembangan. Gunakan environment privat yang sudah tersedia. Untuk lingkungan baru, konfigurasi kredensial sendiri dan instal dependency frontend dahulu.

```sh
docker compose up -d postgres
docker compose build backend
docker compose stop frontend
docker compose run --rm --no-deps frontend npm ci
docker compose run --rm --no-deps frontend npm run build
docker compose up -d --no-deps --force-recreate backend frontend
curl -fsS http://127.0.0.1:8101/health
curl -fsS -o /dev/null http://127.0.0.1:8765/
```

`npm ci` dapat dilewati saat lockfile dan instalasi lokal sudah cocok. Backend memakai migrasi otomatis saat startup. Pertahankan volume PostgreSQL `marketstudio_marketstudio-pg-data` dan volume backend `marketstudio_marketstudio-v3-data`. Jangan gunakan `down -v`, reset basis data, atau mengganti path preview secara diam-diam. Jika fiturnya perlu uji tulis, jalankan pada stack dan tenant uji terisolasi.

### Bukti uji dan batas handoff

- [CI merge aplikasi e8cfb01](https://github.com/IvanoWisnuBudiLaras/MarketStudio/actions/runs/46866886040). Browser preview sesudah build memuat halaman login pada 390/1440px, status tamu 401, tanpa page error atau overflow. Backend mengonfirmasi PostgreSQL dan volume lama dipertahankan.
- Uji tulis browser pada Docker PostgreSQL terisolasi dengan tree identik. Hybrid 390px dari registrasi sampai enam submenu, omzet Rp529.000, HPP Rp174.000, laba kotor Rp355.000, arus kas bersih Rp409.000, stok 8 kg/Rp96.000 dan urutan FEFO sesuai. Kas tidak digunakan sebagai saldo penutupan.
- Regresi laporan 503 pada pergantian tanggal, retry tanpa reload, nol valid, dan pemulihan baris Mutasi Stok/Jejak Audit lulus. Uji terpisah membuktikan idempotensi setelah respons hilang, penolakan stok kurang, dua tab bersamaan, akses lintas workspace, dan persistensi setelah restart PostgreSQL.
- Artefak lokal `/mnt/windows/dev/workspace/MarketStudio/final-handoff-2026-12-02/` berisi log, screenshot dan `worktrees.txt`. Data bisnis pengguna di preview tidak dipakai untuk uji tulis.
- Utang teknis yang diketahui: FastAPI V3 mensyaratkan mode lokal development/test hingga autentikasi produksi siap. Integrasi Supabase #54 dan smoke publik #43 masih terbuka. GitHub Actions menampilkan peringatan action lama berbasis Node 20. Checkout preview otomatis lama di `~/.local/share/marketstudio-preview/repo` memiliki riwayat divergen dan container `marketstudio-preview` berhenti. Checkout itu disimpan sebagai riwayat, sedangkan port 8765 dilayani Compose dari root repo Windows di atas.
- [Issue terbuka pada saat handoff](https://github.com/IvanoWisnuBudiLaras/MarketStudio/issues?q=is%3Aissue%20state%3Aopen) meliputi #1, #14, #16, #17, #18, #24, #28, #34, #35, #37, #43, #45, #47, #54, dan #78.

### WIP lokal dan penghentian loop

- `worktrees.txt` mencatat semua worktree, SHA, status Git dan stash. WIP lama disimpan untuk PO. Perubahan tracked ada pada `intelligence-spreadsheet-78` (HTML legacy), `anchovy` dan `gramma` (autentikasi/gaya/aset). Stash lama `stash@{0}` di `8429fa7` tetap ada. File lokal di root `.pi/`, aset branding lokal, `docs/planning/`, dan `web/public/images/` dibiarkan sesuai inventaris. `sandworm` dan `snakehead` memiliki state lokal `.pi/`.
- Automasi Orca **Refresh preview Docker MarketStudio setelah merge** dan **Review otomatis PR MarketStudio** dinonaktifkan dengan konfigurasi dan riwayat dipertahankan. Pengembangan berikutnya dijalankan manual oleh PO dengan Codex dan Antigravity.
- Satu worker lama pada `ctx_972656dab3ce` terkonfirmasi berhenti. Dua tugas lama yang berstatus blocked diparkir melalui pembatalan task Orca. Worktree, WIP dan riwayat dipertahankan. Stack uji baru 8769/8770 dihentikan setelah verifikasi dengan volume tetap ada. Stack Docker 8765 tetap berjalan.
- Integrasi Supabase dan pekerjaan AI Business Review yang masih tercatat di Orca ditransfer ke backlog manual PO. Layanan preview dan checkout lama lain tetap dicatat dalam inventaris, tanpa perubahan data atau konfigurasi.
- Tidak ada issue atau fitur baru pada handoff. PR #95 dan #97 sudah selesai. Jangan reaktifkan loop Atlas, Forge atau Nexus tanpa keputusan PO.

---

**Document Version:** 1.1.0 (bagian historis V3 P0–P1, Issue #81)
**Authority:** Product Owner Directive (Section 28)  
**Primary Target:** Human Developer Onboarding & Continuous Development  
**Language:** Bahasa Indonesia dengan English technical terminology  

---

## V3 P0–P1 · Pencatatan dari skema kosong

`web/app/page.tsx` menyediakan Business Studio. Browser mengakses `web/app/api/[...route]/route.ts` melalui origin yang sama. Route handler meneruskan endpoint yang diizinkan ke FastAPI di loopback. `app/v3.py` menerbitkan OpenAPI dan meneruskan operasi ke `BaselineService`, adapter SQLite, dan skema existing.

Jalankan dari root repo dengan Python 3.11+, uv, dan Node 22+. Siapkan direktori lokal baru dan berkas identitas privat mode 0600. Isi JSON dengan pemetaan ID principal ke kode akses unik hasil generator acak, minimal 24 karakter. Hanya berkas konfigurasi lokal ini yang menyimpan kode akses. Gunakan nama berkas SQLite baru untuk perjalanan clean-state.

```sh
uv sync --locked --extra v3
npm --prefix web ci
NEXT_TELEMETRY_DISABLED=1 npm --prefix web run build
MARKETSTUDIO_ENV=development MARKETSTUDIO_V3_SQLITE=/path/private/business.sqlite3 \
  MARKETSTUDIO_V3_IDENTITIES=/path/private/identities.json \
  uv run --locked --extra v3 uvicorn app.v3:app --host 127.0.0.1 --port 8101
```

Di terminal kedua, jalankan `MARKETSTUDIO_ENV=development MARKETSTUDIO_V3_API_PORT=8101 npm --prefix web start -- --hostname 127.0.0.1 --port 3101`. Buka `http://127.0.0.1:3101`, masuk memakai identitas privat, buat profil usaha, lalu tambah produk dan catat transaksi. API menjalankan inisialisasi skema saat startup. OpenAPI tersedia di `http://127.0.0.1:8101/openapi.json`. Simpan path SQLite agar data tetap tersedia setelah restart.

Komponen `Panel` menggunakan Astryx Card 0.7.17 (MIT) dan stylesheet distribusinya, dengan token MarketStudio di `web/app/style.css`. Tambahkan halaman melalui App Router dan perluas allowlist proxy bersamaan dengan endpoint FastAPI. Gunakan envelope error existing serta `Idempotency-Key` pada write.

Perintah verifikasi:

```sh
npm --prefix web run typecheck
uv run --locked --extra v3 python -W error::ResourceWarning -m unittest discover -s tests
cd web
npx playwright install chromium
npx playwright test
```

Playwright membuat SQLite sementara, file identitas acak privat, dan port loopback sendiri. Dataset bisnis berasal dari form UI. Skenario menguji nilai laporan, kegagalan atomik, submit ganda, respons sukses yang hilang, restart API, relogin dan batas akses tenant. Screenshot tersimpan pada `web/test-results/`. Untuk Chromium lokal, atur `MARKETSTUDIO_TEST_CHROMIUM=/path/to/chromium`.

Rollback lokal memakai commit `2966d968852b1079e688e3596a51bea21b6f944b` di checkout terpisah dan perintah baseline di bawah. Simpan file SQLite V3 sebagai artefak, dan biarkan Docker preview baseline berjalan dengan penyimpanan aslinya. Batch ini menggunakan skema existing. Mode produksi gagal tertutup sampai Supabase Auth tersedia. Integrasi Supabase/PG17 dan rilis menunggu environment terisolasi atau izin deploy.

### V3 P2 · Navigasi Business Studio dan lembar kerja (#85)

- Business Studio tersedia di `/`. Editor lembar kerja tersedia di `/worksheet` pada lebar viewport minimal 1024 piksel. Tautan langsung pada layar yang lebih sempit menampilkan batas editor dan tautan kembali.
- Pilihan ruang kerja mengikuti sesi tab dan identitas. Kedua rute memvalidasi pilihan terhadap daftar workspace dari API. Saat berpindah ruang kerja, simpan edit lembar kerja terlebih dahulu. Referensi omzet worksheet memakai tanggal hari ini menurut zona waktu workspace.
- Alur lokal memakai perintah V3 di atas. Jalankan `npm run build && npm run typecheck && npx playwright test` dari `web/` setelah menyiapkan runtime dan browser uji. Screenshot tersimpan di `web/test-results/` dan diunggah oleh job CI V3. Rollback shell secara lokal dapat memakai base PR #84 `bc72fd962db64ea8631fcd35588bfa568085cbef` dengan database V3 yang sama.

### V3 P3 · AI Business Review via 9Router (Refs #14)

- Menghubungkan jalur AI Business Review read-only pada Business Studio V3 via adapter OpenAI-compatible 9Router lokal (`http://127.0.0.1:20128/v1/chat/completions`) yang opt-in via env server-only `MARKETSTUDIO_9ROUTER_URL` dan `MARKETSTUDIO_9ROUTER_MODEL` (default model: `ag/gemini-3.8-flash`).
- Origin privat terkendali (loopback only) untuk mencegah SSRF, validasi angka ketat terhadap snapshot finansial, pelabelan provenance transparan (AI Terhubung vs Fallback Deterministik Lokal vs Simulasi Stub Test), anti-enumeration 404 bagi non-anggota, dan zero ledger mutation.
- Status D08/V3: Next.js App Router + FastAPI modular monolith transport + SQLite lokal (siap PostgreSQL/Supabase), D21 baseline dan rollback dipertahankan.
- Perintah verifikasi:
  ```sh
  python3 scripts/check_repository.py
  python3 -W error::ResourceWarning -m unittest discover -s tests
  uv run --locked --extra v3 python -m unittest discover -s tests -p test_v3_transport.py
  cd web && npm run build && npm run typecheck && npx playwright test
  ```

## 1. Cara Menjalankan Aplikasi

MarketStudio dirancang sebagai runnable baseline modular monolith tanpa dependensi eksternal wajib untuk eksekusi lokal standar.

### 1.1 Menjalankan Server Pengembangan Lokal (SQLite)
```sh
# Menggunakan environment default (SQLite file di data/marketstudio.sqlite3)
python3 -m app.server --port 8000

# Atau menggunakan perintah instan python
python3 -c 'from app.server import create_server; create_server(port=8000, db_path="data/marketstudio.sqlite3", backend="sqlite").serve_forever()'
```
Buka browser pada: `http://127.0.0.1:8000/`

### 1.2 Menjalankan dengan PostgreSQL 17 Lokal (Opsional)
```sh
export MARKETSTUDIO_DATABASE_URL="postgresql://marketstudio:marketstudio@127.0.0.1:5432/marketstudio"
python3 -m app.server --port 8000 --backend postgres
```

---

## 2. Current Architecture

MarketStudio mengadopsi pola **Modular Monolith** dengan batasan domain yang jelas dan terisolasi:

```
┌─────────────────────────────────────────────────────────────┐
│                 Shared Application Shell                    │
│   (Collapsible Navy Sidebar 240px/64px + Topbar 60px)       │
├─────────────┬─────────────┬─────────────┬───────────────────┤
│  Business   │Intelligence │ Spreadsheet │ Creative / Comm.  │
│   Studio    │   Studio    │   Studio    │   / Social        │
├─────────────┴─────────────┴─────────────┴───────────────────┤
│            Service Layer & Domain Invariants                │
│   (Financial Ledger, Costing WA, Role Auth, Idempotency)    │
├─────────────────────────────────────────────────────────────┤
│         Database Adapter (SQLite / PostgreSQL 17)           │
└─────────────────────────────────────────────────────────────┘
```

- **Domain Boundaries:**
  - `app/domain.py`: Entitas murni domain, aturan bisnis finansial, validasi nominal, penentuan status HPP, otorisasi peran (Owner/Operator/Viewer), dan isolasi tenant.
  - `app/service.py`: Service layer orchestrator (`BaselineService`), manajemen sesi, transaksi atomik, audit log, dan mutasi persediaan.
  - `app/db.py`: Abstraksi dual-engine database (SQLite untuk pengujian cepat/lokal, PostgreSQL 17 dengan RLS dan connection pool).
  - `app/catalog.py`: Manajemen katalog publik dan snapshot penawaran.
  - `app/creative.py`, `app/ai_copy.py`, `app/ai_image.py`, `app/ai_review.py`: Layanan modul Creative dan Intelligence dengan pola fallback deterministik aman.
  - `app/server.py`: Standard library HTTP server (`ThreadingHTTPServer`) melayani REST API `/v1/` dan SPA `/`.

---

## 3. Frontend Entry Points

- **Single Page Application:** `app/web/index.html`
  - Seluruh antarmuka web berada pada satu file HTML terpadu (`app/web/index.html`) bebas dependensi bundle eksternal yang rumit (zero npm build step needed for core app).
  - Menggunakan CSS semantic variables, native SVG symbols, dan Vanilla JavaScript berbasis DOM manipulation tanpa `innerHTML` (anti-XSS).
- **Branding Assets:**
  - `/brand/lockup.png` -> `assets/branding/marketstudio-lockup.png` (Logo kucing resmi + wordmark)
  - `/brand/mark.png` -> `assets/branding/marketstudio-mark.png` (Logo kucing resmi kotak rounded)
  - `/brand/logo.png` -> `assets/branding/logo-reference.png` (Aset referensi utama)

---

## 4. Backend Entry Points

- **CLI Server Runner:** `app/server.py` (`python3 -m app.server`)
- **Library Server Factory:** `app.server.create_server(port, db_path, backend)`
- **Core Domain Service:** `app.service.BaselineService`
- **Database Initializer & Migrations:** `app.migrations.run_migrations(conn)` dan `app.db.init_db()`
- **Backup & Restore Tool:** `scripts/backup_restore.py`
- **Health Check & Smoke Tool:** `scripts/smoke_check.py`

---

## 5. Database Setup

### 5.1 SQLite (Default)
Database SQLite dibuat dan dimigrasi secara otomatis saat server dimulai jika file belum ada.
- Default path: `data/marketstudio.sqlite3`
- Migrasi: Dijalankan otomatis melalui `app/migrations.py`.

### 5.2 PostgreSQL 17
1. Buat database dan role:
   ```sql
   CREATE USER marketstudio WITH PASSWORD 'marketstudio';
   CREATE DATABASE marketstudio OWNER marketstudio;
   ```
2. Jalankan migrasi:
   ```sh
   export MARKETSTUDIO_DATABASE_URL="postgresql://marketstudio:marketstudio@127.0.0.1:5432/marketstudio"
   python3 -c "from app.db import init_db; init_db()"
   ```

---

## 6. Environment Variables (Tanpa Secret)

Konfigurasi dibaca melalui environment variables dengan nilai default aman:

| Variable | Default | Deskripsi |
|---|---|---|
| `PORT` | `8000` | Port listen HTTP server |
| `MARKETSTUDIO_BACKEND` | `sqlite` | Backend database: `sqlite` atau `postgres` |
| `MARKETSTUDIO_DB_PATH` | `data/marketstudio.sqlite3` | Path file SQLite lokal |
| `MARKETSTUDIO_DATABASE_URL` | None | Connection string PostgreSQL (DSN) |
| `AI_PROVIDER` | `mock` / `stub` | Provider AI: `stub`, `openai`, `gemini` |
| `AI_API_KEY` | None | API key provider (jangan di-commit ke git) |
| `AI_TIMEOUT_SECONDS` | `10` | Timeout pemanggilan outbound model AI |

---

## 7. Existing API Contracts

Semua API di bawah prefix `/v1/workspaces/{workspace_id}/`:

- **Sesi & Autentikasi:**
  - `POST /v1/sessions`: Pembuatan sesi aktor (`actor_id`, `passcode`)
- **Workspace:**
  - `GET /v1/workspaces`: Daftar workspace anggota
  - `POST /v1/workspaces`: Buat workspace baru
  - `POST /v1/workspaces/demo`: Buat atau reset workspace demo Warung Bakso & Sembako (idempoten)
- **Katalog & Offering:**
  - `GET /v1/workspaces/{ws_id}/offerings`: Ambil daftar barang/jasa/hybrid
  - `POST /v1/workspaces/{ws_id}/offerings`: Tambah offering baru
  - `POST /v1/workspaces/{ws_id}/offerings/{id}/archive`: Arsipkan offering
  - `POST /v1/workspaces/{ws_id}/offerings/{id}/pricing`: Rekam keputusan harga jual
- **Operasional Transaksi:**
  - `POST /v1/workspaces/{ws_id}/purchases`: Catat pembelian stok (idempotency key aman)
  - `POST /v1/workspaces/{ws_id}/sales`: Catat transaksi penjualan multi-item (idempotency key aman)
- **Laporan & Review:**
  - `GET /v1/workspaces/{ws_id}/reports/daily?date=YYYY-MM-DD`: Laporan kas, HPP, laba kotor, dan stok akhir
  - `GET /v1/workspaces/{ws_id}/reports/daily/ai-review`: Jalankan AI Business Review analitikal
- **Simulasi & Benchmark:**
  - `POST /v1/workspaces/{ws_id}/simulations`: Hitung simulasi margin dan break-even
  - `GET /v1/workspaces/{ws_id}/price-benchmarks/snapshots`: Ambil data benchmark pasar Bapanas/sintetis
- **Creative & Katalog Publik:**
  - `POST /v1/workspaces/{ws_id}/creative-drafts/sample`: Buat contoh draft poster
  - `POST /v1/workspaces/{ws_id}/creative-drafts/{id}/export`: Ekspor aset poster SVG/PNG
  - `GET /katalog/{public_slug}`: Halaman katalog publik mandiri

---

## 8. AI Provider Configuration

Sistem AI di MarketStudio mengusung prinsip **AI As Accelerative Engine, Not Authority**:
- Modul AI tidak pernah mengubah ledger keuangan atau database secara mandiri tanpa konfirmasi user.
- Menggunakan pola fallback deterministik: bila provider timeout, kuota habis, atau unconfigured, sistem menyajikan interpretasi berbasis fakta data lokal tanpa error fatal.
- Outbound payload minimizer: data sensitif pelanggan tidak dikirimkan ke provider AI luar.

---

## 9. Component Architecture & Design System

- **Shared Application Shell:**
  - Sidebar collapsible: Lebar normal `240px`, lebar ringkas icon rail `64px` (toggle via `#sidebarCollapseBtn`).
  - Warna Sidebar: Enterprise Navy `#142B52`, Border `#1E3A66`.
  - Navigasi 6 studio: Business, Intelligence, Spreadsheet, Creative, Commerce, Social + Profil & Pengaturan.
  - Topbar: Tinggi `60px` (`56–64px`), memuat judul konteks, status workspace, dan tombol aksi utama.
- **Hierarki Business Studio Overview:**
  1. Header + Date Picker laporan
  2. Hero Greeting Banner + Tombol langsung AI Business Review
  3. 4 KPI Utama Grid (Arus kas bersih, Laba kotor, Omzet, Nilai persediaan)
  4. Ringkasan Arus Kas Masuk/Keluar + Catatan edukasi laba vs kas
  5. Ringkasan Persediaan & Peringatan Stok Kritis
  6. Pusat Rekomendasi & AI Review Spotlight
  7. Daftar Transaksi Terbaru
  8. Rincian Laporan & Jejak Audit (Disclosure)

---

## 10. Design Tokens

| Token | Nilai | Penggunaan |
|---|---|---|
| `--accent` | `#2563EB` | Primary action button, active nav badge, link focus |
| `--accent-hover`| `#1D4ED8` | Hover state tombol utama |
| `--brand-navy` | `#142B52` | Sidebar latar belakang, heading level 1 & 2 |
| `--canvas` | `#F7F8FA` | Latar belakang kanvas aplikasi |
| `--surface` | `#FFFFFF` | Latar belakang kartu, topbar, modal dialog |
| `--surface-elevated`| `#EFF6FF` | Hero banner, kartu terpilih, callout info |
| `--border` | `#E2E6EC` | Garis pembatas kartu, tabel, dan form input |
| `--text` | `#172033` | Warna teks utama body |
| `--muted` | `#526077` | Warna teks sekunder / keterangan |

---

## 11. Cara Menambah Halaman Baru

1. **Tambahkan Navigasi:**
   Buka `app/web/index.html`, tambahkan elemen link di `<nav>` sidebar:
   ```html
   <a href="#studio-baru" class="nav-link" data-route="studio-baru" title="Studio Baru">
     <span class="nav-link-main">
       <svg class="ui-icon"><use href="#icon-baru"/></svg>
       <span class="nav-link-text">
         <span>Studio Baru</span>
         <span class="nav-link-sub">Keterangan Singkat</span>
       </span>
     </span>
   </a>
   ```
2. **Tambahkan View Container:**
   Di dalam `<main id="main-content">`, tambahkan:
   ```html
   <section id="view-studio-baru" class="view-section hidden" aria-label="Studio Baru">
     <!-- Konten Studio Baru -->
   </section>
   ```
3. **Daftarkan Route di JavaScript:**
   Di dalam blok `<script>` `app/web/index.html`:
   - Tambahkan key pada `SCREEN_TITLES`:
     ```javascript
     const SCREEN_TITLES = {
       ...
       "studio-baru": "Studio Baru"
     };
     ```
   - Tambahkan pemetaan pada `applyRoute`:
     ```javascript
     const studioNames = {
       ...
       "studio-baru": "Studio Baru"
     };
     ```

---

## 12. Cara Menambah Fitur Backend Baru

1. **Domain Layer:** Definisikan tipe dan fungsi murni di `app/domain.py`.
2. **Database Layer:** Tambahkan query SQL di `app/service.py` dan jika ada tabel baru buat file migrasi di `migrations/` dan `app/migrations.py`.
3. **HTTP Server Handler:** Tambahkan routing regex dan handler method di `app/server.py`.
4. **Unit Test:** Buat test case di `tests/test_<fitur>.py` memastikan isolasi tenant dan invariansi state.

---

## 13. Cara Menjalankan Tests

```sh
# Menjalankan seluruh test suite unit & integrasi (123+ test cases)
python3 -W error::ResourceWarning -m unittest discover -s tests -v

# Menjalankan pemeriksaan format repository, token, dan skema dokumen
python3 scripts/check_repository.py

# Menjalankan verifikasi alur core Playwright (contoh 1440px desktop)
node scripts/check_core_workflows.cjs http://127.0.0.1:8000 1440 /tmp/evidence

# Menjalankan penangkapan bukti visual lengkap P1–P2
python3 -c '
import subprocess
for w in [1440, 1280, 768, 390]:
    subprocess.run(["node", "scripts/capture_p1_p2_evidence.cjs", "http://127.0.0.1:8000", str(w), "docs/design-system/evidence/p1-p2"])
'
```

---

## 14. Deployment Instructions

### 14.1 Docker Container
1. Build image:
   ```sh
   docker build -t marketstudio:latest .
   ```
2. Jalankan container:
   ```sh
   docker run -d --name marketstudio -p 8000:8000 -v marketstudio_data:/app/data marketstudio:latest
   ```

### 14.2 Production Server (Tencent Lighthouse / VPS Linux)
- Spesifikasi target: 2 vCPU, 2 GB RAM, Arch Linux / Ubuntu 24.04.
- Reverse Proxy: Nginx atau Caddy mengarahkan traffic HTTPS port 443 ke `127.0.0.1:8000`.
- Service Manager: Systemd unit `marketstudio.service`.

---

## 15. Known Limitations

1. **Live External Marketplaces:** Integrasi API langsung ke TikTok Shop / Shopee / Tokopedia masih berstatus Roadmap menunggu perizinan resmi API developer keys.
2. **Spreadsheet Engine:** Integrasi library Univer direncanakan untuk tahap P3; saat ini modul Analisis & Harga menggunakan simulator berbasis formula deterministik.
3. **AI Provider Outbound:** Pemanggilan Gemini Neon / OpenAI live memerlukan API key resmi pada environment production; default lokal menggunakan stub/fallback cerdas berbasis data riil.

---

## 16. Remaining Prioritized Tasks

Mengikuti Product Alignment Matrix:
- **P3 — Intelligence & Spreadsheet:** Finalisasi laporan AI Review, benchmark harga pasar Bapanas terintegrasi, simulasi margin/diskon.
- **P4 — Creative, Commerce & Social:** Penyempurnaan kanvas poster, katalog publik terbagi (shareable link), composer konten media sosial.
- **P5 — Cross-Studio Polish:** Pengalaman terpadu siklus bisnis UMKM (Catat -> Analisis -> Rencana Harga -> Buat Materi -> Bagikan -> Evaluasi).
- **P6 — Competition & Final Handoff:** Gladi bersih demonstrasi Techcomfest 2027 dan audit kepatuhan final.

---

## 17. Fixture Dev/Test & Skenario Bisnis Realistis (Issue #80)

MarketStudio menerapkan kebijakan pemisahan tegas antara antarmuka produk nyata dan fixture pengujian. Seluruh badge, nomor tiket, pill status, dan banner demo telah dibersihkan dari shell navigasi utama. Pengguna akhir melihat empty state yang bersih dan membimbing pengisian data usaha nyata mereka sendiri.

Untuk kebutuhan pengujian otomatis, evaluasi independen bot Nexus, dan preview terisolasi, MarketStudio menyediakan fixture kasus realistis:

### Skenario Toko Bahan Pangan (`toko_bahan_pangan_v1`)
- **Tipe Usaha:** `goods_retail` (Retail Bahan Pokok)
- **Komoditas Utama:** Beras Medium (Satuan `kg`, metode valuasi `WA` / Weighted Average)
- **Asal-usul Data & Asumsi:**
  * Kulakan / Pembelian: 10 kg beras dengan total biaya Rp120.000 (biaya per unit Rp12.000/kg). Kas keluar Rp120.000.
  * Penjualan: 2 kg beras dengan harga satuan Rp14.500/kg (total penjualan Rp29.000). Kas masuk Rp29.000.
  * **Hasil Finansial Terverifikasi:**
    - Omzet penjualan: **Rp29.000**
    - HPP (Cost of Goods Sold): **Rp24.000** (2 kg × Rp12.000/kg)
    - Laba kotor: **Rp5.000** (Rp29.000 − Rp24.000)
    - Arus kas bersih: **−Rp91.000** (+Rp29.000 penerimaan − Rp120.000 pengeluaran)
    - Sisa persediaan: **8 kg** dengan nilai aset persediaan **Rp96.000** (8 kg × Rp12.000/kg)
  * **Komparasi Benchmark Bapanas:**
    - Sumber: Badan Pangan Nasional (Bapanas) — Publikasi Resmi Tabel Harga Pangan Tingkat Konsumen Periode Maret 2026.
    - Harga acuan nasional: Rp13.378/kg.
    - Selisih harga: Rp1.122/kg lebih tinggi dari benchmark (+8.39%).
  * **Simulasi Harga & Invariansi Kontrak:**
    - Simulasi diskon 10% dari Rp14.500 menjadi Rp13.050/kg menghasilkan margin Rp1.050 (8.05%).
    - Invariansi: Operasi simulasi terbukti menghasilkan zero ledger mutation (tanpa perubahan saldo kas, stok, transaksi penjualan, atau audit trail).
  * **Kebijakan Isolasi:**
    - Fixture demo hanya dimuat secara opt-in melalui API `/v1/workspaces/demo` atau layar Profil & Pengaturan.
    - Workspace pengguna yang sudah ada tetap aman dan tidak pernah dimutasi atau di-overwrite oleh fixture pengujian.

---

## 18. Current Commit & Checkpoint

- **Branch Aktif:** `IvanoWisnuBudiLaras/v3-ai-review-14`
- **Worktree:** `/mnt/windows/dev/workspace/MarketStudio/v3-ai-review-14`
- **Tujuan Merge:** `origin/main` (Refs #14)
- **Base Commit:** `8040ae9 Merge pull request #88 from IvanoWisnuBudiLaras/IvanoWisnuBudiLaras/clean-ui-80`
- **Pekerjaan Terkini:** V3 AI Business Review via opt-in 9Router adapter (OpenAI-compatible `127.0.0.1:20128`), FastAPI transport `/reports/daily/ai-review`, Next.js proxy allowlist, UI AIReviewPanel dengan provenance badges, strict snapshot citation validation, zero ledger mutation, security hardening output validation (XSS and payload length caps), dan 404 anti-enumeration.
- **Blocker:** Nihil. Semua contract tests, transport parity, dan e2e Playwright lulus. Live smoke live aplikasi akan divalidasi oleh Atlas secara terisolasi.
- **Next Executable Step:** Buka Draft PR Refs #14, jalankan review independen bot Nexus pada exact HEAD SHA.
