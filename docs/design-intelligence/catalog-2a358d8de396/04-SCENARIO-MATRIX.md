# Scenario Matrix

**EXPORTED RUN RECORD — see actual gate statuses** · Run 2a358d8de396 · Revision 5

---
**Id:** first-use

**Disposition:** addressed

**Problem:** Pengguna baru harus membedakan daftar kosong dari filter tanpa hasil.

**Solution:** CTA kontekstual hanya jika diizinkan; reset filter bila hasil kosong; panduan impor singkat.

### Decision Ids
- D-CAT-REACH
- D-CAT-ACTIONS
**Test:** First-use, read-only dan hasil filter kosong menunjukkan next step tepat.

---
**Id:** repeated

**Disposition:** addressed

**Problem:** Perubahan harga berkali-kali tidak boleh membutuhkan scroll aksi setiap kali.

**Solution:** Tindakan rutin cepat diakses dari row; pilihan massal hanya saat dibutuhkan.

### Decision Ids
- D-CAT-ACTIONS
- D-CAT-BATCH
**Test:** Hitung langkah update pada beberapa record dan bandingkan dengan baseline.

---
**Id:** data-growth

**Disposition:** addressed

**Problem:** Record ke-9 dan seterusnya harus terlihat/dapat dicari.

**Solution:** PaginationBar menampilkan rentang serta jumlah dan menjangkau setiap ID. Mulai verifikasi dari ukuran halaman delapan.

### Decision Ids
- D-CAT-REACH
- D-CAT-SORT
**Test:** 9+ fixture records dapat dijangkau; ukur render pada dataset uji lebih besar.

---
**Id:** small-container

**Disposition:** addressed

**Problem:** Sidebar dan viewport sempit mengurangi ruang tabel.

**Solution:** Adaptive columns/compact list; identitas dan nilai inti tetap sejajar; akses detail/aksi tidak hilang.

### Decision Ids
- D-CAT-GRID
- D-CAT-ACTIONS
**Test:** Periksa container aktual 360–1280 CSS px, sidebar expanded/collapsed, zoom.

---
**Id:** partial-failure

**Disposition:** addressed

**Problem:** Satu row gagal sementara row lain berhasil.

**Solution:** Tampilkan status per baris, unduhan baris yang dipastikan ditolak dan laporan terpisah. Hasil yang belum diketahui diperiksa di katalog, lalu tetap terpisah jika identitas otoritatif tidak dapat dicocokkan.

### Decision Ids
- D-CAT-IMPORT-RECOVERY
- D-CAT-BATCH
**Test:** Simulasi controlled save failure, cek identitas hasil dan larangan replay success.

---
**Id:** interruption

**Disposition:** addressed

**Problem:** Pengguna meninggalkan wizard saat memeriksa atau saat submit.

**Solution:** Sebelum submit, pertahankan draf selama wizard aktif dan konfirmasi bila ditutup setelah perubahan. Saat menunggu hasil, jelaskan konsekuensi meninggalkan tab. Hasil yang belum terkonfirmasi dikeluarkan dari retry.

### Decision Ids
- D-CAT-IMPORT-RECOVERY
- D-CAT-BATCH
**Test:** Cancel sebelum commit tidak menulis; interruption saat commit menunjukkan status yang dapat direkonsiliasi.

---
**Id:** permission

**Disposition:** addressed

**Problem:** Read-only atau nilai costing/stok restricted tidak boleh diberi tindakan yang salah.

**Solution:** Tindakan sesuai canRead/canWrite; restricted berbeda dari 0; no CTA palsu.

### Decision Ids
- D-CAT-CONTRACT
- D-CAT-SORT
- D-CAT-ACTIONS
**Test:** Tes kombinasi izin dan ekspor tanpa kebocoran data.

---
**Id:** invalid-input

**Disposition:** addressed

**Problem:** Harga kosong/abc, blank bulk price dan header keliru berisiko mengubah data.

**Solution:** Validasi ketat sebelum commit, preview raw data dan reason yang bisa ditindaklanjuti.

### Decision Ids
- D-CAT-IMPORT-VALIDATE
- D-CAT-BATCH
**Test:** Reproduksi parser fixture aktual, uji perbaikan menolak blank/abc.

---
**Id:** selection-scope

**Disposition:** addressed

**Problem:** Record terpilih tersembunyi setelah filter/status berubah.

**Solution:** Pertahankan antar halaman dalam filter yang sama, bersihkan saat perubahan status/filter dan umumkan perubahan.

### Decision Ids
- D-CAT-BATCH
**Test:** Pilih, ubah filter/status, pastikan jumlah/identitas target sesuai.

---
**Id:** comparison

**Disposition:** addressed

**Problem:** Pengguna membandingkan harga, HPP, margin dan stok tanpa berpindah modal berulang.

**Solution:** Angka sejajar pada tabel. Pada layar sempit harga per satuan tetap utuh dan mode Bandingkan mempertahankan filter, urutan dan halaman.

### Decision Ids
- D-CAT-GRID
- D-CAT-SORT
**Test:** Bandingkan dua produk dalam satu layar atau alur akses yang jelas.

---
**Id:** keyboard

**Disposition:** addressed

**Problem:** Pengguna keyboard harus bisa menelusuri aksi, dialog, search.

**Solution:** Saat dialog dibuka fokus masuk ke konten. Tab dan Shift-Tab tetap di dialog. Escape menutup jika aman dan fokus kembali ke pemicu.

### Decision Ids
- D-CAT-ACTIONS
- D-CAT-IMPORT-RECOVERY
**Test:** Tab, Shift+Tab, Escape, menu navigation dan focus restoration aktual.

---
**Id:** long-content

**Disposition:** addressed

**Problem:** Nama 100 karakter, unit panjang, rupiah besar bisa menggeser aksi.

**Solution:** Aturan wrap/truncate dengan akses teks penuh; angka tabular; width berdasarkan konten.

### Decision Ids
- D-CAT-GRID
- D-CAT-SORT
**Test:** Uji nama panjang dan nilai format IDR tanpa clipping nilai inti.

---
**Id:** export-scope

**Disposition:** addressed

**Problem:** Pengguna menyaring dan memilih record sebelum download.

**Solution:** Menu ekspor menyebut hitungan untuk dua cakupan yang eksplisit, Hasil filter dan Semua di status ini. Pilihan batch tidak berubah saat ekspor.

### Decision Ids
- D-CAT-EXPORT
**Test:** Bandingkan jumlah dan identitas record file dengan cakupan.

---
**Id:** photo

**Disposition:** addressed

**Problem:** Foto kosong/lokal tidak boleh menjadikan data utama tidak terbaca atau menjanjikan sync.

**Solution:** Tampilkan penanda ringkas saat foto kosong. Sebutkan perangkat ini pada edit/foto massal. Kandidat filter Tanpa foto menunggu bukti tugas dan tetap punya cakupan perangkat.

### Decision Ids
- D-CAT-GRID
- D-CAT-CONTRACT
**Test:** Missing image dan perangkat berbeda menunjukkan batas storage.

---
**Id:** theme

**Disposition:** addressed

**Problem:** Tema yang didukung tidak boleh mengubah hierarki dan arti status.

**Solution:** Gunakan tema dan token MarketStudio yang ada. Ukur posisi label serta kontras teks dan fokus di light/dark, pertahankan kata untuk status.

### Decision Ids
- D-CAT-GRID
- D-CAT-ACTIONS
**Test:** Browser seluruh tema yang benar-benar tersedia; ukur/read status dan fokus.

