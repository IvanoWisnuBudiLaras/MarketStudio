# Checkpoint lanjutan 2026-12-14

Kandidat awal `a49fed137762c672207e7a43c05e390e8aa17d3a` pada worktree `/tmp/marketstudio-integration-20261214`. File tidak terlacak di worktree dan perubahan pada checkout utama dipertahankan. Tujuan aktif: selesaikan backend dan Creative, verifikasi gate, lalu deploy prototipe publik pada VPS yang diotorisasi. Jangan menurunkan gate atau mengulang permintaan Muse dengan hasil tidak diketahui.

## Bukti sesi

- Baseline acceptance 98 baris sudah dipulihkan pada `a49fed1`; penilaian sebelumnya 54 PASS-class, 39 PARTIAL, 5 BLOCKED. Angka tersebut bukan klaim penerimaan final.
- Tes terarah acceptance, kuota AI, egress, image adapter, jobs dan ekspor poster: 79 tes lulus.
- PostgreSQL 17 pada container terisolasi: 45 tes lulus, termasuk pengujian backup/restore. Pertama kali satu tes gagal karena fixture production tidak memasukkan loopback provider uji ke allowlist egress; fixture diperbaiki dan suite diulang. Kebijakan runtime tidak diubah. Container uji dihapus setelah selesai.
- Default kuota dalam `app/quota.py`: 30 pesan dan 1 gambar per principal per hari.
- `poster_automatic_direction` saat ini hanya menganalisis warna foto dan keberadaan harga/CTA. Vision produk, pengarahan kreatif lengkap, serta perbaikan layout deterministik belum dibuktikan. Endpoint vision terpisah meminta consent foto; consent untuk brief latar tidak boleh dianggap consent pengiriman foto.
- Projectmem MCP yang tersedia terikat ke `/home/ivano` dan menolak penulisan ke repo ini. Jangan menulis memori proyek ke lokasi yang salah.

## Target dan batas

PO memberikan akses SSH ke `43.157.251.205` menggunakan `/home/ivano/Downloads/New.pem`. Target sudah menjalankan Caddy, dua instance API MarketStudio dan dua cluster PostgreSQL; root domain juga melayani situs TKA. Jangan menimpa layanan, database, atau route yang ada tanpa rencana migrasi dan rollback terverifikasi. Pada pemeriksaan awal memori tersedia sekitar 1.200 MiB, bukan pengukuran beban representatif. `/health` API lokal merespons 200; pemeriksaan HTTPS `/v1/health` dan `/marketstudio-demo/` masing-masing merespons 403, sehingga belum menjadi bukti smoke test aplikasi.

## Langkah berikut

1. Selesaikan Creative dengan consent yang tepat, analisis foto dan kategori, komposisi serta validasi layout; uji tanpa mengarang kemampuan provider.
2. Tuntaskan gate backend dan keamanan yang masih terbuka di `06-independent-review.md`, termasuk isolasi worker, migration safety dan backup/restore target. Jalankan review independen sesuai `AGENTS.md` sebelum rilis.
3. Inventarisasi frontend publik, kredensial dan deployment sebelumnya tanpa mengungkap rahasia. Rancang deployment terisolasi yang tidak mengganggu TKA atau instance MarketStudio yang ada.
4. Investigasi hasil Muse yang tidak diketahui sebagaimana `11-integration-reconciliation.md`. Jangan retry buta. Pasang 9Router privat hanya setelah resource, kredensial, egress dan recovery siap; jika tetap terblokir, pertimbangkan rilis AI-disabled hanya setelah gate kritis lulus.
5. Jalankan CI pada SHA kandidat, ukur beban gabungan pada target, lakukan backup dan rehearsal pemulihan, integrasikan tanpa force, deploy dan verifikasi HTTPS serta alur aplikasi. Catat SHA, URL, pengukuran dan rollback.
