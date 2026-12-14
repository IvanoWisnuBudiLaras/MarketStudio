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

Review independen menemukan dua kandidat blocker yang harus diverifikasi dan ditangani sebelum rilis: hasil job melalui `workspace_job_status` tidak memeriksa capability per jenis job; jalur gambar sinkron mengembalikan kuota saat hasil provider tidak diketahui. Koreksi reviewer: `is_public_mode()` saat ini memblokir worker AI di production, sehingga klaim worker aktif setelah kill switch dimatikan tidak berlaku. Dukungan AI privat baru harus memeriksa ulang kill switch dan allowlist sebelum dispatch. Jangan mengaktifkan AI atau merilis data tenant sampai penilaian dan pengujian selesai.

Temuan tambahan reviewer: `npwp_encrypted` diisi Base64 dan digest tanpa kunci (`app/service.py`), bukan enkripsi; perlu penanganan data lama, kunci, duplikasi dan pengujian fail-closed. Image backend Compose tidak menyertakan `scripts.backup_restore` atau `pg_dump`, dan lokasi backup default tidak memiliki volume persisten. Tes backup lokal tidak membuktikan backup target. Keduanya blocker sampai ditangani dan dibuktikan.

Database MarketStudio target memiliki 6 baris `tax_identities` menurut hitungan read-only. Jangan menghapus atau mengubah data tersebut tanpa backup dan rehearsal migrasi. Review juga menemukan RLS job memberi role runtime akses lintas tenant dan API serta worker memakai role yang sama; belum ada bukti bypass HTTP lintas tenant, tetapi gate isolasi database belum terbukti.

Backup target 2026-12-14 03:35 UTC: `pg_dump -Fc` dienkripsi GPG AES256 ke `/var/backups/marketstudio/20261214T033502Z.dump.gpg` (SHA-256 `29e638bdbad1ba3f909425538e232e35d4ab044eeffe027e60bdb794750971e8`); kunci root-only terpisah di `/etc/marketstudio/backup-keys/20261214T033502Z.key`, keduanya mode 0600. Dekripsi dan `pg_restore --exit-on-error --no-owner --no-acl` berhasil pada database sementara di cluster yang sama, termasuk 6 baris identitas; database sementara telah dihapus dan API tetap aktif. Ini membuktikan restore skema dan hitungan tersebut saja, bukan restore role, alur aplikasi, atau disaster recovery lintas mesin. Backup dan kunci berada pada host yang sama; buat salinan terenkripsi serta simpan kunci secara independen sebelum mengandalkannya untuk pemulihan bencana. Backup berisi data sensitif lama.

Perbaikan dalam worktree: endpoint status dan replay job kini memeriksa capability baca saat ini. Tes mencakup pencabutan/pemulihan hak, anggota lain, lintas tenant dan replay impor/poster; reviewer independen memeriksa ulang dan tidak menemukan bypass lain pada jalur respons job workspace. `tests.test_v3_transport` dan `tests.test_jobs` lulus 45 tes. Suite gabungan PostgreSQL pertama gagal pada dua fixture yang belum mencakup tabel baru; daftar fixture diselaraskan dan kedua tes yang sebelumnya gagal lulus secara terpisah. Suite gabungan penuh belum diulang setelah perbaikan.

1. Selesaikan Creative dengan consent yang tepat, analisis foto dan kategori, komposisi serta validasi layout; uji tanpa mengarang kemampuan provider.
2. Tuntaskan gate backend dan keamanan yang masih terbuka di `06-independent-review.md`, termasuk isolasi worker, migration safety dan backup/restore target. Jalankan review independen sesuai `AGENTS.md` sebelum rilis.
3. Inventarisasi frontend publik, kredensial dan deployment sebelumnya tanpa mengungkap rahasia. Rancang penggantian situs TKA dengan backup serta deployment yang menjaga data instance MarketStudio yang ada.
4. Investigasi hasil Muse yang tidak diketahui sebagaimana `11-integration-reconciliation.md`. Jangan retry buta. Pasang 9Router privat hanya setelah resource, kredensial, egress dan recovery siap; jika tetap terblokir, pertimbangkan rilis AI-disabled hanya setelah gate kritis lulus.
5. Jalankan CI pada SHA kandidat, ukur beban gabungan pada target, lakukan backup dan rehearsal pemulihan, integrasikan tanpa force, deploy dan verifikasi HTTPS serta alur aplikasi. Catat SHA, URL, pengukuran dan rollback.
