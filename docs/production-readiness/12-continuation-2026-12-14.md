# Checkpoint lanjutan 2026-12-14

Kandidat awal `a49fed137762c672207e7a43c05e390e8aa17d3a` pada worktree `/tmp/marketstudio-integration-20261214`. File tidak terlacak di worktree dan perubahan pada checkout utama dipertahankan. Tujuan aktif: selesaikan backend dan Creative, verifikasi gate, lalu deploy prototipe publik pada VPS yang diotorisasi. Jangan menurunkan gate atau mengulang permintaan Muse dengan hasil tidak diketahui.

## Bukti sesi

- Baseline acceptance 98 baris sudah dipulihkan pada `a49fed1`; penilaian sebelumnya 54 PASS-class, 39 PARTIAL, 5 BLOCKED. Angka tersebut bukan klaim penerimaan final.
- Tes terarah acceptance, kuota AI, egress, image adapter, jobs dan ekspor poster: 79 tes lulus.
- `python -m unittest discover -s tests -q`: 357 tes, OK dengan 43 skip tanpa URL PostgreSQL uji. Suite PostgreSQL terpisah disebut di bawah; tidak semua skip terwakili oleh suite tersebut.
- PostgreSQL 17 pada container terisolasi: 45 tes lulus, termasuk pengujian backup/restore. Pertama kali satu tes gagal karena fixture production tidak memasukkan loopback provider uji ke allowlist egress; fixture diperbaiki dan suite diulang. Kebijakan runtime tidak diubah. Container uji dihapus setelah selesai.
- Frontend: 52 tes Node lulus dan `npm run build -- --webpack` lulus. Build Turbopack default gagal karena `web/node_modules` adalah symlink ke luar root worktree; jangan menganggap build default lulus.
- Default kuota dalam `app/quota.py`: 30 pesan dan 1 gambar per principal per hari.
- `poster_automatic_direction` saat ini hanya menganalisis warna foto dan keberadaan harga/CTA. Vision produk, pengarahan kreatif lengkap, serta perbaikan layout deterministik belum dibuktikan. Endpoint vision terpisah meminta consent foto; consent untuk brief latar tidak boleh dianggap consent pengiriman foto.
- Projectmem MCP yang tersedia terikat ke `/home/ivano` dan menolak penulisan ke repo ini. Jangan menulis memori proyek ke lokasi yang salah.
- Pemeriksaan read-only pada `usageHistory` dan `requestDetails` 9Router lokal tidak menemukan entri antara 22:20 dan 22:30 UTC pada 2026-12-13; job fixture tercatat pukul 22:23:49 UTC. `requestDetails` hanya mencakup data lebih lama, sehingga ketiadaan entri bukan bukti provider tidak menerima permintaan atau tidak menagih. Status tetap unknown dan tidak boleh di-retry buta.

## Target dan batas

PO memberikan akses SSH ke `43.157.251.205` menggunakan `/home/ivano/Downloads/New.pem`. Target sudah menjalankan Caddy, dua instance API MarketStudio dan dua cluster PostgreSQL; root domain juga melayani situs TKA. Jangan menimpa layanan, database, atau route yang ada tanpa rencana migrasi dan rollback terverifikasi. Pada pemeriksaan awal memori tersedia sekitar 1.200 MiB, bukan pengukuran beban representatif. `/health` API lokal merespons 200; pemeriksaan HTTPS `/v1/health` dan `/marketstudio-demo/` masing-masing merespons 403, sehingga belum menjadi bukti smoke test aplikasi.

PO kemudian mengizinkan situs TKA diganti dengan MarketStudio dan 9Router pada target. Siapkan backup dan rollback sebelum mengganti route atau menghapus artefak TKA; izin tersebut tidak membuktikan gate rilis MarketStudio telah lulus.

## Langkah berikut

1. Selesaikan Creative dengan consent yang tepat, analisis foto dan kategori, komposisi serta validasi layout; uji tanpa mengarang kemampuan provider.
2. Tuntaskan gate backend dan keamanan yang masih terbuka di `06-independent-review.md`, termasuk isolasi worker, migration safety dan backup/restore target. Jalankan review independen sesuai `AGENTS.md` sebelum rilis.
3. Inventarisasi frontend publik, kredensial dan deployment sebelumnya tanpa mengungkap rahasia. Rancang penggantian situs TKA dengan backup serta deployment yang menjaga data instance MarketStudio yang ada.
4. Investigasi hasil Muse yang tidak diketahui sebagaimana `11-integration-reconciliation.md`. Jangan retry buta. Pasang 9Router privat hanya setelah resource, kredensial, egress dan recovery siap; jika tetap terblokir, pertimbangkan rilis AI-disabled hanya setelah gate kritis lulus.
5. Jalankan CI pada SHA kandidat, ukur beban gabungan pada target, lakukan backup dan rehearsal pemulihan, integrasikan tanpa force, deploy dan verifikasi HTTPS serta alur aplikasi. Catat SHA, URL, pengukuran dan rollback.
