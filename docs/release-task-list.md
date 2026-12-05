# Penyelesaian release

- [ ] Enforcement RBAC/PBAC seluruh endpoint dan AI tools, termasuk hak baca/tulis dan isolasi tenant. Rincian: `capability-coverage.md`. Business: benchmark kini memerlukan `products.read`; API legacy, pembatasan nested resource, workbook, viewer dengan akun nyata, pencabutan membership, dan isolasi PostgreSQL teruji. Uji API juga membuktikan hak baca dan tulis independen serta penyamaran pada transaksi baru dan replay. Evaluasi PBAC business attributes dan cakupan lengkap masih tertunda.
- [ ] Seluruh fungsi Super Admin dengan data aktual dan audit perubahan. Pengaturan Sistem menampilkan mode registrasi dan status AI publik aktual secara baca saja; filter Log Center memisahkan peristiwa audit keamanan, AI tercatat, dan aktivitas lainnya; filter pengguna berdasarkan status dan role lulus API, PostgreSQL terisolasi dan browser; pengubahan pengaturan dan fitur admin lain masih tertunda.
- [ ] Aksesibilitas daftar lembar Univer tanpa mengulang pendekatan handler native.
- [ ] Uji keyboard dan screen reader nyata. Chromium tersedia; binary screen reader Orca, speech-dispatcher dan espeak-ng tidak ditemukan pada environment ini. CLI `orca` yang ada adalah Orca workspace, bukan screen reader.
- [ ] Security regression dan review independen. Handoff disiapkan di `release-review-handoff.md`; reviewer belum menjalankan review.
- [ ] Final integration tests dan seluruh release gate; merge/deploy hanya setelah lulus.

Hak baca keuangan dan persediaan: laporan, batch stok, proyeksi workbook, simulasi dan tool terkait diperiksa; proyeksi lain masih tertunda. Daftar dan perubahan produk menyamarkan biaya, margin, dan stok sesuai hak baca, termasuk replay idempotensi; respons pembelian dan penjualan juga menyamarkan nilai sesuai hak baca, termasuk replay; katalog privat memerlukan `products.read` dan perubahan memerlukan `creative.write`; respons tulis produk tidak lagi membuka detail produk saat `products.read` ditolak; resource dan proyeksi lain masih harus ditutup. Migrasi `0016` lulus pengujian PostgreSQL 17 terisolasi; belum diterapkan ke production.

Checkpoint: `fb041c5` (batch berikutnya sedang dikerjakan). Tampilan produk dengan hak baca keuangan dan persediaan ditolak lulus Playwright terarah. Worker dan scheduler production ditunda.
