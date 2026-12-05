# Penyelesaian release MarketStudio

Baseline pekerjaan ini `c6c467a`. SHA kandidat adalah commit terakhir pada branch `IvanoWisnuBudiLaras/implementation-directive`.

- [x] Business Studio. Produk, stok, transaksi, laporan, harga dan benchmark memakai kebijakan workspace. Proyeksi tulis dan replay mengikuti hak baca. Laporan hanya membuka metadata audit bisnis. Profil menentukan relevansi navigasi, sedangkan akses historis mengikuti entitlement dan membership.
- [x] Intelligence Studio. Chat, review dan kedua tool terdaftar melalui evaluator pusat. Tool memerlukan akses chat, izin tool, serta izin data domain. Izin chat diperiksa kembali sebelum putaran provider berikutnya. Gate AI publik tetap berlaku.
- [x] Spreadsheet Studio. Workbook, lembar lama, penulisan dan ekspor diperiksa oleh backend. Proyeksi bisnis memakai kebijakan sumber. XLSX mengemas snapshot yang dikirim pengguna. CSV berjalan pada data yang sudah diterima browser.
- [x] Otorisasi Creative Studio. Draft mandiri memakai izin Creative; draft, replay, ekspor dan aset tersimpan yang berasal dari produk juga memerlukan izin produk. Penyimpanan draft dan aset Creative masih tersedia pada SQLite lokal. Integrasi penyimpanan PostgreSQL belum tersedia.
- [x] Navigasi dan data administratif. Satu layout, akun aktif terverifikasi dengan role Super Admin, pencarian dan filter pengguna, entitlement dengan alasan audit, anggota tenant, health check, dan detail audit izin dengan filter request ID untuk event baru.
- [ ] Kemampuan admin yang belum tersedia. Pengaturan server masih baca saja. Telemetry AI, system dan job yang belum terintegrasi tetap `Not configured`. Severity, job ID dan status belum tersedia sebagai filter sumber telemetry.
- [x] Daftar lembar Univer. Astryx memakai Facade Univer untuk sheet aktif, daftar aktual dan unhide. Adapter CSS lokal menyembunyikan hanya trigger daftar bawaan karena 1.6.2 hanya memiliki toggle untuk seluruh sheet bar. Tab, tambah, menu konteks dan zoom tetap tersedia.
- [ ] Screen reader nyata. Verifikasi eksternal tertunda.
- [ ] Review independen. Lihat [handoff review](release-review-handoff.md).
- [ ] GitHub CI dan production smoke test menunggu kandidat rilis. Migrasi `0016` hanya diuji pada database terisolasi. Worker dan scheduler production tetap ditunda.

- [x] Regresi lokal kandidat. 206 tes Python termasuk PostgreSQL 17 terisolasi, 36 tes frontend, 14 tes Playwright dengan axe, typecheck, production build, dan smoke Docker backend. Semgrep melaporkan dua temuan escape XML yang dijelaskan dalam handoff. GitHub CI tidak berjalan pada push branch ini karena workflow hanya dipicu pada push ke `main` atau pull request.
