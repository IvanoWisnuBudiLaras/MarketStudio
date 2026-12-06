# Handoff review independen MarketStudio

Gunakan HEAD branch `IvanoWisnuBudiLaras/implementation-directive`. Baseline batch ini `c6c467a`. Lihat [matriks otorisasi](capability-coverage.md) dan [status rilis](release-task-list.md).

- Bandingkan keputusan evaluator pada capability endpoint dengan enforcement transaksi. Periksa izin baca dan tulis, membership, resource terikat, proyeksi produk/transaksi/workbook, replay, dan perbedaan FastAPI dengan server lama.
- Periksa kedua tool AI, termasuk perubahan entitlement saat chat berjalan, penyaringan data domain, validasi Generative UI, dan gate AI publik.
- Periksa data admin yang dikirim ke browser. Daftar anggota hanya mengirim metadata akun dan relasi tenant. Audit menyimpan alasan perubahan izin, tetapi respons detail membatasi field ke perubahan izin dan request ID. Periksa bahwa Super Admin tanpa membership tetap ditolak pada ledger, workbook, dan chat tenant.
- Periksa kontrol Univer dengan keyboard, tema terang dan gelap, workbook yang sama, izin viewer, serta perubahan nama, tambah, hapus, hide dan unhide. Adapter menggantikan trigger daftar bawaan versi 1.6.2 di dalam editor MarketStudio. Verifikasi screen reader nyata masih diperlukan.
- Cocokkan nilai HPP, BEP, harga jual, margin, stok, ledger, dan histori dengan hasil unit/integration tests. Pisahkan bukti integrasi lokal dari stub provider dan produksi.

Batas kandidat awal mencakup admin settings baca saja dan telemetry yang belum tersedia. Follow-up penyimpanan Creative dijelaskan di bawah. Semgrep menandai dua impor escape XML di `app/creative.py` dan `app/v3.py`. Kedua lokasi membentuk keluaran dan tidak mem-parse input XML. Tidak ada aturan scan yang dinonaktifkan. Status review independen, CI pada kandidat rilis, dan production smoke test masih tertunda.

## Follow-up review terhadap c592f68

Migrasi `0017` menambah penyimpanan draft, aset dan versinya pada PostgreSQL. Aset berlisensi bawaan dikemas di image backend. PNG percobaan Creative disimpan sebagai `BYTEA`. Endpoint generasi gambar 9Router tetap mengembalikan gambar ephemeris sesuai kontrak existing. Rilis lama dapat dipasang kembali dengan mempertahankan tabel baru. Migrasi turun menolak penghapusan jika penyimpanan Creative berisi data.

Rencana verifikasi AI privat menggunakan 9Router loopback dan akun yang memiliki sesi serta entitlement workspace. Flag backend `MARKETSTUDIO_PRIVATE_AI=1`, allowlist `MARKETSTUDIO_PRIVATE_AI_USERS`, mode registrasi `closed`, koneksi PostgreSQL, HTTPS melalui proxy dengan secret, dan persetujuan eksplisit `X-MarketStudio-AI-Consent: 1` wajib untuk chat atau gambar. Proxy dapat meneruskan kedua rute tersebut dengan flag yang sama. Model dan kredensial provider dibaca dari konfigurasi server. Mode publik eksplisit selalu memblokir AI. Review dan caption AI tetap mengikuti gate lokal. UI publik belum menawarkan alur persetujuan AI privat. Gunakan hanya akun yang sudah disetujui untuk verifikasi provider live sebelum mengaktifkan fitur. Rate limit PostgreSQL membatasi per akun dan seluruh instalasi, dengan batas berbeda untuk chat dan gambar.

Log Center menampilkan operasi, hasil, dan request ID untuk permintaan AI privat yang lolos pemeriksaan awal. Prompt, isi jawaban, dan kredensial tidak disimpan. Event AI lama dibersihkan setelah 30 hari pada pencatatan berikutnya. Monitoring provider, token, deteksi jailbreak, dan job yang belum tersedia tetap berstatus `Not configured`.

Super Admin production memerlukan secret Base32 unik pada `MARKETSTUDIO_ADMIN_TOTP_SECRET`. Simpan secret melalui konfigurasi server yang terlindungi dan daftarkan authenticator melalui operator tepercaya sebelum cutover. Password dan TOTP harus valid untuk membuat sesi administratif. Kode hanya bisa dipakai sekali dan bukti MFA berlaku delapan jam. Sesi lama wajib login ulang. Cabut sesi administratif saat merotasi secret. Jangan menyalin secret atau kode ke PR dan log.

Persediaan menampilkan stok akhir dan nilai stok dari laporan pada tanggal workspace. Keuangan menampilkan arus kas bersih harian kumulatif sejak awal hari, tanpa menyatakannya sebagai saldo rekening. Sinkronkan menulis ulang proyeksi server ke lembar terhubung tanpa mengubah lembar kustom, revisi, atau instance Univer.

## Remediasi review `a87d2d6`

| ID | Severity | Status | Sumber, akar masalah, dan bukti |
|---|---|---|---|
| A1-RATE | P1 | FIXED | `app/service.py`. Tes login SQLite mereproduksi hitungan 4 dan blokir kosong setelah penolakan kelima. Keputusan kini disimpan sebelum error dikembalikan. Regresi mencakup restart, expiry, pemulihan, throttling SMTP, dan konkurensi global PostgreSQL 17. |
| A1-TOKEN | P1 | FIXED | `app/service.py`. Delapan permintaan verifikasi paralel pada PostgreSQL 17 mereproduksi konsumsi ganda. Row lock kini mengurutkan verifikasi dan reset; login mengunci baris akun saat menerbitkan sesi. Uji PostgreSQL memeriksa satu sukses per token dan pencabutan sesi. |
| B1-SAVE | P1 | FIXED | `web/app/worksheet/editor.tsx`. Debounce yang berakhir saat PUT aktif tidak memicu antrean. Playwright menahan PUT pertama, melewatkan debounce setelah edit kedua, lalu memeriksa kedua edit di database dan status tersimpan setelah PUT kedua. |
| B2-SYNC | P1 | FIXED | `app/workbook.py`, `web/app/worksheet/editor.tsx`. Pembacaan satu snapshot, stage dan rollback linked cells, serta perubahan permission setelah refresh. Playwright memeriksa perubahan role dan identitas canvas. Pengujian injeksi kegagalan proyeksi masih tertunda. |
| B3-XLSX | P1 | FIXED | `app/v3.py`, `app/workbook.py`. Rumus XLSX dibatasi pada kalkulasi lokal dan sheet name, tipe sel, serta data XML divalidasi. Tes membaca seluruh XML paket dan memeriksa formula, teks literal, nilai non-finite serta penolakan nama duplikat. Univer 1.6.2 menyediakan IMAGE dan HYPERLINK; preset menonaktifkan keduanya di editor. |
| B3-XML | P2 | FALSE POSITIVE | `app/v3.py`, `app/workbook.py`. `xml.sax.saxutils.escape` melakukan encoding XML keluaran. |
