# Visual Blueprint

**EXPORTED RUN RECORD — see actual gate statuses** · Run 2a358d8de396 · Revision 5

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

**Geometry:** Pencarian fleksibel, status Aktif/Arsip, filter tipe termasuk Kombinasi, urutan dan jumlah. Bar tindakan pilihan ditempatkan di bawah toolbar saat ada target.

**Responsive:** Pencarian dapat memakai lebar penuh. Filter tipe dan urut masuk pengungkapan berlabel jika ruang menyempit. Hitungan dan Hapus pilihan tetap terlihat selama pemilihan. Perubahan filter atau status menghapus pilihan.

### Decision Ids
- D-CAT-REACH
- D-CAT-SORT
- D-CAT-BATCH
---
**Area:** Data table / compact list

**Geometry:** Tabel memenuhi ruang konten. Identitas fleksibel, harga, biaya, margin dan stok dengan angka tabular rata kanan. Target 40–44px untuk ritme desktop, lalu ukur terhadap kontrol nyata. Foto tanpa aset memakai penanda kecil. Di ruang sempit gunakan daftar dua baris dengan nama dan satuan, harga yang terbaca utuh serta tindakan berlabel. Detail menyimpan nilai tambahan. Sediakan mode pembanding tabel dengan akses gulir yang jelas jika uji tugas membutuhkannya.

**Responsive:** Di ruang sempit, daftar menampilkan nama, harga per satuan sebagai satu kesatuan dan menu tindakan. Detail memberi akses ke biaya, margin dan stok. Mode Bandingkan membuka tabel baca yang dapat digulir, dengan label dan batas gulir terlihat. Mode berbagi filter, halaman dan perizinan.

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

**Geometry:** Dialog berisi judul, progres bertahap berbasis operasi nyata, area pratinjau yang dapat digulir dan footer tindakan. Untuk ponsel gunakan permukaan selebar kontainer. Tampilkan nilai sumber, nilai yang akan dikirim, status dan alasan. Setelah menjalankan, tampilkan hasil per baris dan opsi pemulihan.

**Responsive:** Pada HP gunakan full-height sheet/page jika diperlukan; preview dapat scroll dengan identitas row tetap terlihat dan actions tetap bisa dijangkau.

### Decision Ids
- D-CAT-IMPORT-VALIDATE
- D-CAT-IMPORT-RECOVERY
- D-CAT-BATCH
