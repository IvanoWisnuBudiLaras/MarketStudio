# Handoff review independen MarketStudio

Gunakan HEAD branch `IvanoWisnuBudiLaras/implementation-directive`. Baseline batch ini `c6c467a`. Lihat [matriks otorisasi](capability-coverage.md) dan [status rilis](release-task-list.md).

- Bandingkan keputusan evaluator pada capability endpoint dengan enforcement transaksi. Periksa izin baca dan tulis, membership, resource terikat, proyeksi produk/transaksi/workbook, replay, dan perbedaan FastAPI dengan server lama.
- Periksa kedua tool AI, termasuk perubahan entitlement saat chat berjalan, penyaringan data domain, validasi Generative UI, dan gate AI publik.
- Periksa data admin yang dikirim ke browser. Daftar anggota hanya mengirim metadata akun dan relasi tenant. Audit menyimpan alasan perubahan izin, tetapi respons detail membatasi field ke perubahan izin dan request ID. Periksa bahwa Super Admin tanpa membership tetap ditolak pada ledger, workbook, dan chat tenant.
- Periksa kontrol Univer dengan keyboard, tema terang dan gelap, workbook yang sama, izin viewer, serta perubahan nama, tambah, hapus, hide dan unhide. Adapter menggantikan trigger daftar bawaan versi 1.6.2 di dalam editor MarketStudio. Verifikasi screen reader nyata masih diperlukan.
- Cocokkan nilai HPP, BEP, harga jual, margin, stok, ledger, dan histori dengan hasil unit/integration tests. Pisahkan bukti integrasi lokal dari stub provider dan produksi.

Batas kandidat ini mencakup admin settings baca saja, telemetry yang belum tersedia, serta penyimpanan poster Creative yang masih bergantung pada SQLite lokal. Semgrep menandai dua impor escape XML di `app/creative.py` dan `app/v3.py`. Kedua lokasi membentuk keluaran dan tidak mem-parse input XML. Tidak ada aturan scan yang dinonaktifkan. Status review independen, CI pada kandidat rilis, dan production smoke test masih tertunda.
