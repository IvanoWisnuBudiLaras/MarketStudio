# Penyelesaian release MarketStudio

Baseline tindak lanjut review ini `c592f68`. SHA kandidat adalah commit terakhir pada branch `IvanoWisnuBudiLaras/implementation-directive`.

- [x] Business Studio. Produk, stok, transaksi, laporan, harga dan benchmark memakai kebijakan workspace. Proyeksi tulis dan replay mengikuti hak baca. Laporan hanya membuka metadata audit bisnis. Profil menentukan relevansi navigasi, sedangkan akses historis mengikuti entitlement dan membership.
- [x] Intelligence Studio. Chat, review dan kedua tool terdaftar melalui evaluator pusat. Tool memerlukan akses chat, izin tool, serta izin data domain. Izin chat diperiksa kembali sebelum putaran provider berikutnya. Gate AI publik tetap berlaku.
- [x] Spreadsheet Studio. Workbook, lembar lama, penulisan dan ekspor diperiksa oleh backend. Proyeksi bisnis memakai kebijakan sumber. XLSX mengemas snapshot yang dikirim pengguna. CSV berjalan pada data yang sudah diterima browser. Persediaan dan keuangan terisi dari laporan. Sinkronkan memperbarui data terhubung dan rumus pada workbook yang sama.
- [x] Otorisasi Creative Studio. Draft mandiri memakai izin Creative; draft, replay, ekspor dan aset tersimpan yang berasal dari produk juga memerlukan izin produk. Penyimpanan draft, PNG dan metadata aset, serta katalog tersedia pada PostgreSQL melalui migrasi `0017`.
- [x] Navigasi dan data administratif. Satu layout, akun aktif terverifikasi dengan role Super Admin, pencarian dan filter pengguna, entitlement dengan alasan audit, anggota tenant, health check, dan detail audit izin dan AI privat dengan filter request ID. Admin production memerlukan TOTP.
- [ ] Kemampuan admin yang belum tersedia. Pengaturan server masih baca saja. Telemetry AI, system dan job yang belum terintegrasi tetap `Not configured`. Severity, job ID dan status belum tersedia sebagai filter sumber telemetry.
- [x] Daftar lembar Univer. Astryx memakai Facade Univer untuk sheet aktif, daftar aktual dan unhide. Adapter CSS lokal menyembunyikan hanya trigger daftar bawaan karena 1.6.2 hanya memiliki toggle untuk seluruh sheet bar. Tab, tambah, menu konteks dan zoom tetap tersedia.
- [ ] Screen reader nyata. Verifikasi eksternal tertunda.
- [ ] Review independen. Lihat [handoff review](release-review-handoff.md).
- [ ] GitHub CI dan production smoke test menunggu kandidat rilis. Migrasi `0016` hanya diuji pada database terisolasi. Worker dan scheduler production tetap ditunda.

- [x] Regresi lokal kandidat. 206 tes Python termasuk PostgreSQL 17 terisolasi, 36 tes frontend, 14 tes Playwright dengan axe, typecheck, production build, dan smoke Docker backend. Semgrep melaporkan dua temuan escape XML yang dijelaskan dalam handoff. Angka tersebut merupakan bukti baseline `c592f68`; verifikasi kandidat follow-up dicatat pada draft PR.

- [x] Konteks chat berada di pesan pengguna. Pengujian HTTP loopback dengan PostgreSQL memverifikasi jalur privat untuk chat dan gambar, consent, isolasi tenant, entitlement, batas permintaan, audit, serta MFA admin.
- [ ] Verifikasi provider live dengan kredensial dan persetujuan yang sesuai.

## Remediasi review `a87d2d6`

- [x] A1. Rate limit persisten, throttling email reset, konsumsi token atomik.
- [ ] A2. Audit lanjutan enforcement RBAC/PBAC lintas transport.
- [x] B1. Autosave CAS mengantrekan perubahan saat request aktif. Playwright menahan respons hingga debounce kedua lewat.
- [x] B2. Sinkronisasi snapshot sumber, izin editor langsung, pemulihan proyeksi saat gagal, dan pemberitahuan truncation.
- [x] B3. Batasi formula eksternal dan validasi paket XLSX. Verifikasi browser, parser XML, dan matriks aksesibilitas final masih perlu dilengkapi.
- [ ] C1. AI privat dengan consent, model/provider, audit, preferensi, dan IndexedDB.
- [ ] D1. Expected values Business, template HPP/BEP, dan gap Creative.
- [ ] E1. Pengaturan admin, monitoring AI, dan Log Center.
- [ ] F1. Docker reproducible.
- [ ] G1. Verifikasi final, CI SHA kandidat, handoff, dan prosedur deployment.
- [ ] E2. Provider live, TOTP production, screen reader. PENDING EXTERNAL VERIFICATION.
