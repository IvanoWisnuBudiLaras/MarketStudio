# Handoff review independen

Status: belum direview. Kandidat lokal: `8d4669a`; periksa HEAD sebelum mulai. Jangan merge atau deploy sebelum seluruh release gate lulus. Migrasi `0016` belum diterapkan ke production.

Prioritas review:

- Periksa `app/policies.py`, service, FastAPI dan server HTTP lama terhadap [matriks capability](capability-coverage.md). Verifikasi hak baca dan tulis terpisah, penolakan API langsung, membership, isolasi tenant, Super Admin, tool AI, proyeksi, replay idempotensi, katalog publik dan entitlement yang berubah saat sesi aktif.
- Periksa redaksi produk dan transaksi pada commit `5d135a7` dan `b6a7f5d`, termasuk apakah respons lain, workbook tersimpan atau payload audit masih membocorkan data terlarang. Periksa migrasi `0016` dan rollback terhadap data existing.
- Periksa otorisasi dan data aktual Super Admin, alasan dan audit perubahan, perlindungan data privat, serta fitur yang masih belum tersedia pada [task list](release-task-list.md).
- Periksa perhitungan HPP, BEP, margin, stok, ledger, snapshot, histori, archive/restore, dan proteksi spreadsheet berdasarkan bukti uji; periksa XSS, injection, AI, error handling, race dan dependency.
- Validasi navigasi keyboard, fokus, axe dan screen reader nyata pada sheet bar Univer setelah perbaikannya tersedia. Handler keyboard native sebelumnya telah gagal dan tidak boleh diulang.

Bukti lokal yang telah dijalankan: uji API entitlement, 24 uji PostgreSQL 17 terisolasi pada `3808220`, satu uji PostgreSQL terisolasi redaksi produk pada `5d135a7`, uji harga historis dan transport, production build, serta Playwright admin dan produk terarah. Bukti ini belum merupakan final integration test pada HEAD. Screen reader nyata, review independen, CI untuk kandidat final dan production smoke test belum tersedia sebagai bukti release.
