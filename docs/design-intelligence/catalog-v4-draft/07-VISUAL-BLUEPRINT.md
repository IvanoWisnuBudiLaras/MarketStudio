# Visual Blueprint

**DRAFT — not strict approved, not implemented** · Run 2a358d8de396 · Revision 4

---
**Area:** Shell / header

**Geometry:** Gunakan ruang content yang tersedia setelah sidebar. Header kiri judul dan konteks singkat; kanan Tambah utama, Impor dan Ekspor sekunder. Hindari card pembungkus ganda atau form permanen. Layout header dapat wrap.

**Responsive:** Pada lebar sempit, judul tetap di atas; primary CTA tetap terlihat; transfer action dikelompokkan, bukan disembunyikan tanpa label.

### Decision Ids
- D-CAT-GRID
- D-CAT-ACTIONS
- D-CAT-EXPORT
---
**Area:** Toolbar & selection

**Geometry:** Search fleksibel; status aktif/arsip, filter tipe (termasuk Kombinasi), sort dan count. Filter tambahan di menu dengan indikator aktif. Selection bar menggantikan/mengisi slot toolbar saat dipilih, mempertahankan akses clear.

**Responsive:** Search dapat full-width; kontrol wrap atau overflow menu berlabel. Cakupan hidden selection selalu terlihat.

### Decision Ids
- D-CAT-REACH
- D-CAT-SORT
- D-CAT-BATCH
---
**Area:** Data table / compact list

**Geometry:** Candidate layout: row desktop 36–44 CSS px jika konten dan target interaksi mendukung; identity column fleksibel, numerik right-aligned, unit dekat harga, action compact. Gunakan CSS min/max track berdasarkan pengukuran konten. Tidak menetapkan breakpoint final sebelum browser ukur.

**Responsive:** At effective container yang tidak muat, prioritas identity + harga + nilai pembanding yang diperlukan; biaya/margin/stok tetap di detail atau mode compact yang dapat dibandingkan. Tabel horizontal scroll yang disengaja diperbolehkan untuk tugas perbandingan, bukan clipping aksi tanpa indikasi.

### Decision Ids
- D-CAT-GRID
- D-CAT-SORT
- D-CAT-ACTIONS
- D-CAT-CONTRACT
---
**Area:** Footer / record reachability

**Geometry:** Jumlah hasil, range record, previous/next dan page size jika pagination dipakai. Untuk daftar kecil gunakan count tanpa kontrol yang tidak diperlukan.

**Responsive:** Footer wrap; kontrol tetap reachable dengan keyboard/touch; filter changes reset/clamp.

### Decision Ids
- D-CAT-REACH
---
**Area:** Import and bulk workspace

**Geometry:** Dialog/wizard atau drawer sesuai ruang: header tahap dan scope, area scroll preview utama, sticky footer tindakan. Tampilkan 6 field asli, row number, status, diff/validation detail dan recovery action. Tidak ada ukuran tetap yang memotong tabel preview.

**Responsive:** Pada HP gunakan full-height sheet/page jika diperlukan; preview dapat scroll dengan identitas row tetap terlihat dan actions tetap bisa dijangkau.

### Decision Ids
- D-CAT-IMPORT-VALIDATE
- D-CAT-IMPORT-RECOVERY
- D-CAT-BATCH
