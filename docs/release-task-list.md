# Penyelesaian release

- [ ] Enforcement RBAC/PBAC seluruh endpoint dan AI tools, termasuk hak baca/tulis dan isolasi tenant. Rincian: `capability-coverage.md`.
- [ ] Seluruh fungsi Super Admin dengan data aktual dan audit perubahan.
- [ ] Aksesibilitas daftar lembar Univer tanpa mengulang pendekatan handler native.
- [ ] Uji keyboard dan screen reader nyata.
- [ ] Security regression dan handoff review independen.
- [ ] Final integration tests dan seluruh release gate; merge/deploy hanya setelah lulus.

Hak baca keuangan dan persediaan: laporan, batch stok, proyeksi workbook, simulasi dan tool terkait diperiksa; proyeksi lain masih tertunda. Migrasi `0016` lulus pengujian PostgreSQL 17 terisolasi; belum diterapkan ke production.

Checkpoint: `c8626fb` (batch berikutnya sedang dikerjakan). Worker dan scheduler production ditunda.
