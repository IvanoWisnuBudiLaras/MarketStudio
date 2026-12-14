# Review kesiapan produksi MarketStudio

11 Desember 2026. **Keputusan rilis: tertahan.** Audit menilai seluruh 98 persyaratan. Matriks memuat status awal, status independen, dan bukti atau kekurangan untuk setiap persyaratan. Sebanyak satu lulus lewat pemeriksaan browser, 20 lewat pengujian terminal, dan 18 lewat kontrak. Sebanyak 51 parsial dan 8 terblokir. Total 39 dari 98 memiliki bukti lulus dalam lingkup pengujian yang dicatat. Ambang 89 dan gate kritis belum terpenuhi. [Matriks penerimaan](02-acceptance.csv)

SHA awal lokal dan remote `409d726`. Pekerjaan awal mencakup 93 file tracked yang berubah dan banyak file baru. Checkpoint tracked `279c3885078c6b44611b76147eb730a9ebafe27c` dan salinan kerja privat memisahkan verifikasi dari data operasional. Pengujian menggunakan fixture lokal. Tidak ada push, deploy, migrasi produksi, atau panggilan provider berbayar.

## Modul

| Modul | Bukti independen | Sisa gate |
| --- | --- | --- |
| Business Studio | Chromium membuat usaha serta produk, mencatat pembelian dan penjualan, membuktikan rollback, replay dan histori, lalu membaca laporan dan workbook. Dua skenario 503 membuktikan laporan gagal secara eksplisit dan dapat dimuat ulang. | Penutupan hari dan koreksi lengkap di seluruh peran belum dibuktikan dari browser target. |
| Spreadsheet Studio | Adapter dan kontrak server melindungi proyeksi resmi. Workbook custom menyimpan lebar kolom dan tinggi baris setelah perbaikan. Chromium menampilkan editor pada desktop dan mobile. | Satu workbook per usaha. CRUD sumber via sel, informasi perhitungan resmi lengkap, serta sel pending berbasis job belum memenuhi brief. Area grid mobile memakai tinggi minimum sendiri, sehingga toolbar dapat mengalir tanpa menyusutkan kanvas. |
| Intelligence Studio | Parser SSE, pembatalan dan fallback diuji dengan fixture. Akses data melalui tool baca terscope. Kuota global harian dan label probe diperbaiki. | Fallback masih dalam satu endpoint, belum ada vision atau mutasi workbook setara brief, dan inferensi provider nyata belum diuji. |
| Creative Studio | Original dan preview foto memiliki kontrak penyimpanan, penghapusan dan izin. PNG/SVG deterministik diuji. | Jalur antrean belum meneruskan foto atau instruksi detail. Layer editor, undo/redo dan kualitas visual poster generatif belum terbukti. |
| Administration | Delapan rute admin terbuka pada desktop terang dan mobile gelap dalam satu shell. Tersedia tes health, izin dan konfigurasi model/kuota. Probe memberi status netral, memeriksa katalog, dan menolak redirect. | Budget biaya global, status model dan inferensi per kemampuan, serta penggunaan operasional di target belum disahkan. |

## Perbaikan dan verifikasi

- **Worker.** Klaim mendapat identitas unik per percobaan. Worker memperbarui lease saat handler tertahan. Recovery dan finalisasi memakai kondisi pemilik dan masa berlaku pada saat menulis. Tes PostgreSQL terisolasi membuktikan dua transisi bersamaan, yaitu renewal/recovery dan cancel/fail. Tes SQLite memeriksa fencing, expiry, dan heartbeat.
- **Kuota.** Dashboard admin menghitung sisa kuota dari total harian setiap operasi lintas workspace. Regresi konsumsi 20 + 10 mengharapkan sisa nol. Uji delapan reservasi poster yang berjalan bersamaan menerima satu dan menolak tujuh. Idempotensi penuh di batas HTTP masih terbuka.
- **Workbook.** Adapter meneruskan dimensi lembar custom dan autosave menangkap perubahan ukuran. Server membatasi indeks dan dimensi, lalu menyimpan metadata yang valid. Tes adapter dan GET/PUT mencakup round-trip serta penolakan payload yang tidak valid.
- **Probe AI.** Respons HTTP, model bawaan yang tercantum dan pemeriksaan inferensi diberi arti terpisah. Pemeriksaan katalog mengambil data terbatas dan menolak redirect. Fixture lokal mencakup 401, 302, katalog tak terverifikasi, model absen dan model tercantum.
- **UI.** Warna aksi utama `#2563EB` mengikuti brief terbaru. Token tautan mode gelap lebih terang untuk kontras. KPI memakai struktur definisi valid. Dialog tambah produk menggunakan dialog modal native, termasuk Escape dan pembatasan fokus. Nama kontrol akun tetap memuat nama usaha/pengguna untuk pembaca layar dan perintah suara. Tes mencari awalan nama yang stabil.
- **Creative.** Browser meneruskan persetujuan saat antre, menampilkan progres yang dilaporkan worker, dan menyimpan produk pada hasil baru. Buat Ulang menjaga produk yang dipilih. Skenario gambar bebas lulus dengan fixture lokal, termasuk penolakan kuota default, regenerasi setelah override fixture, unduh, arsip, pemulihan, dan isolasi.
- **Administrasi.** Hitungan status dan filter lease dipisah dalam satu query SQL. Dengan indeks yang sudah ada, PostgreSQL dapat memakai index-only scan untuk hitungan status. Hitungan status dan batas otorisasi dipertahankan. Lease yang tepat kedaluwarsa tidak dihitung aktif. Label monitoring dan waktu pemeriksaan WIB mengikuti data yang bisa dibuktikan. Dua fixture PostgreSQL juga diperbarui untuk mencakup tabel foto saat mereset data.

## Browser dan visual

Chromium memeriksa 1440, 1280, 768 dan 375 px dalam mode terang dan gelap. Permukaan publik memakai mode terang sesuai sistem desain. Ringkasan, produk, dialog, pembelian, penjualan, stok, laporan, HPP/BEP, Intelligence, Worksheet dan pengaturan ditinjau pada 1440 dan 375 px. Sampel tidak menunjukkan overflow dokumen. Kanvas workbook setinggi 344 px pada lebar 320, 375 dan 768 px, tanpa overflow dokumen. Axe pada Ringkasan desktop terang dan mobile gelap melaporkan nol pelanggaran setelah perbaikan. Escape menutup dialog pada kedua ukuran. Pengguna masih perlu uji perangkat fisik untuk keyboard virtual, safe area, pembaca layar, dan evaluasi penuh WCAG 2.2 AA.

- [Landing desktop](evidence/desktop-landing.png) · [Ringkasan desktop pada loading awal](evidence/desktop-business.png)
- [Ringkasan laptop gelap](evidence/laptop-dark-business.png) · [Ringkasan tablet](evidence/tablet-business.png)
- [Ringkasan mobile gelap](evidence/mobile-dark-business.png) · [Dialog produk mobile](evidence/mobile-dark-product-dialog.png) · [Spreadsheet mobile gelap](evidence/mobile-dark-worksheet.png)
- [Monitoring admin desktop](evidence/desktop-admin-system.png) · [Pengaturan admin mobile](evidence/mobile-admin-settings.png)
- [Log UI workspace](evidence/browser-checks.txt) · [Log delapan halaman admin](evidence/admin-checks.txt) · [Ukuran kanvas workbook](evidence/worksheet-mobile.txt)

Lima skenario Playwright lulus di fixture, meliputi schema-only business journey, dua skenario pemulihan laporan, AI publik nonaktif, dan perjalanan Creative dengan provider stub. Uji ulang bersamaan dengan browser visual pernah gagal setelah konteks Chromium tertutup. Pengulangan serial lulus. Build Next.js dan pemeriksaan TypeScript lulus. Sebanyak 50 tes Node lulus setelah perbaikan dimensi workbook. Suite penuh menghasilkan 293 tes lulus pada PostgreSQL 17. Run SQLite menjalankan 293 tes dengan 35 skip khusus PostgreSQL. Suite terarah SQLite menjalankan 65 tes dengan satu skip khusus PostgreSQL, dan 24 tes worker/admin lulus setelah perubahan query.

## Menjalankan ulang verifikasi lokal

Jalankan suite PostgreSQL hanya pada database pengujian yang boleh direset. Siapkan URL itu di `MARKETSTUDIO_TEST_POSTGRES_URL` melalui environment pengujian. Hapus variabel tersebut saat menjalankan mode SQLite. Pengujian browser membuat fixture terpisah dan memerlukan Chromium Playwright.

```sh
.venv/bin/python -m unittest discover -s tests -q
cd web
npm run build
node --test tests/*.test.mjs
npx playwright test e2e/business.spec.ts e2e/public-ai-off.spec.ts e2e/creative-image.spec.ts --workers=1
```

Kedua konfigurasi Compose lulus `config -q` dengan nilai placeholder lokal. Hasil ini memverifikasi konfigurasi, tanpa menjalankan layanan produksi.

## Database, keamanan, dan pemulihan

PG17 terisolasi menguji artefak migrasi 0001–0025, idempotensi, checksum, rollback dan penerapan ulang. Uji integrasi melakukan `pg_dump` dan restore ke database terisolasi serta memeriksa role runtime NOBYPASSRLS. Rehearsal memakai fixture, tanpa salinan data pelanggan. Dalam Compose produksi, API dan worker masih berbagi role runtime. Kebijakan RLS Jobs memberi role tersebut akses lintas workspace. Otorisasi tenant pada endpoint masih bergantung pada kode aplikasi. Gate pemisahan hak per layanan dan verifikasi target tetap terbuka. Jangan menjalankan migrasi turun pada database target tanpa rehearsal dan analisis data yang akan hilang.

Audit dependensi web menemukan empat advisory npm moderat dalam rantai ekspor XLSX. Tidak ada advisory tinggi atau kritis pada hasil tersebut. Perbaikan dependensi perlu verifikasi ekspor XLSX. Advisory berasal dari minimatch di rantai ekspor. [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) · [GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4) Pemeriksaan redirect probe tidak menggantikan kontrol egress runtime. pip-audit tidak menemukan advisory pada venv lokal. TOTP target, kebijakan egress dan pemeriksaan rahasia operasional masih terbuka.

## Performa

| Pengukuran | Sebelum | Sesudah |
| --- | ---: | ---: |
| Historis admin 20 koneksi, p50 / p95 / throughput | 46,2 / 62,3 ms / 435,4 rps | 51,1 / 91,1 ms / 364,4 rps |
| Historis health 50 koneksi, p95 / throughput | 273,8 ms / 577,9 rps | 277,3 ms / 587,0 rps |
| PostgreSQL lokal, fase SQL, 100.000 job sintetis dengan 10% running | 38,63 dan 30,75 ms | 16,51 dan 17,62 ms |
| HTTP lokal admin, 20 koneksi, p50 | 168,2–168,9 ms | 114,4–120,4 ms |
| HTTP lokal admin, 20 koneksi, p95 | 200,8–205,2 ms | 136,8–175,3 ms |
| HTTP lokal admin, 20 koneksi, throughput | 119,6–121,9 rps | 158,7–176,1 rps |

Angka historis memakai pembatas 2 vCPU/2 GiB. Status HTTP dilaporkan tanpa error, dengan p95 admin memburuk 46,2%. Kode awal hanya memanggil SELECT 1. Setelah telemetri ditambahkan, hitungan gabungan memindai tabel Jobs. Pada PostgreSQL 17 terisolasi dengan batas 2 vCPU/2 GiB, rencana pre-fix membaca 100.000 baris. Query baru memakai index-only scan hitungan status dan bitmap scan untuk status running setelah VACUUM ANALYZE. Urutan pengukuran lama–baru–baru–lama. Pengukuran HTTP terautentikasi memakai dataset yang sama untuk kedua versi, masing-masing 10 detik, dalam urutan lama–baru–baru–lama. FastAPI dan PostgreSQL memakai dua CPU yang sama. Batas ruang alamat API 1,5 GiB, batas container DB 512 MiB, dan klien berjalan di host. Keempat run memeriksa jumlah lease aktif dan menghasilkan nol error. Beban paralel worker, variasi volume job, pemakaian CPU/RAM lintas layanan, dan ukuran bundle per alur masih perlu diukur. [Bukti HTTP](evidence/admin-benchmark.jsonl)

## Gate rilis dan deployment

1. **Recovery poster.** Pada fixture worker, posisikan job pada kondisi attempt pending setelah reservasi atau ready sebelum finalisasi, lalu jalankan recovery. Jalur replay saat ini mengembalikan 409 dan dapat meninggalkan reservasi atau hasil. Rekonsiliasi status attempt, output, kuota, dan job sebelum menjadwalkan ulang. Verifikasi kegagalan di tiap batas commit dengan provider yang menyokong idempotensi.
2. **Provider dan biaya.** Pertahankan penguncian AI produksi. Siapkan dua endpoint/provider yang disetujui dan fixture privat. Uji DNS, autentikasi, katalog, capability dan inferensi dari runtime target. Buktikan streaming, retry tanpa duplikasi, isolasi pengguna, biaya lintas provider, persetujuan, foto asli dan penilaian visual poster.
3. **Target dan pemulihan.** Verifikasi kandidat SHA di CI, role dan egress target, sumber rahasia, backup yang dapat dipulihkan, kompatibilitas migrasi/rollback, dan pengukuran gabungan. Lanjutkan deployment hanya setelah gate kritis lulus. Bukti produksi dan akses target belum diverifikasi.

**Status deployment: tidak dijalankan.** Tidak ada perubahan pada data, proses, atau konfigurasi produksi.
