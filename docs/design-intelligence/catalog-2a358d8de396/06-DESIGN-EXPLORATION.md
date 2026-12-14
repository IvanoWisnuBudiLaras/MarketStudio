# Design Exploration

**EXPORTED RUN RECORD — see actual gate statuses** · Run 2a358d8de396 · Revision 5

---
**Id:** K-TABLE

**Paradigm:** Workspace data operasional adaptif (sintesis terpilih)

**Layout:** Header + actions utama; toolbar search/status/filter; tabel berkolom dengan angka sejajar dan row actions kontekstual; footer jumlah/rentang; detail/form on demand. Container sempit memakai compact list dengan informasi inti yang bisa dibandingkan.

**Benefit:** Membaca dan mengelola data tanpa mengorbankan keterjangkauan record dan kualitas interaksi.

**Tradeoff:** Memerlukan careful responsive sizing dan state selection; mode detail lebih kompleks dari kartu sederhana.

**Evidence:** Carbon data table; source ProdukSubmenuView menunjukkan kolom numerik dan tindakan operational.

**Disposition:** selected

**Reason:** Paling sesuai tugas operasional yang terobservasi dari struktur produk. Preserve data-first, bukan default card switch berdasarkan 640px. Preferensi pengguna masih hipotesis.

---
**Id:** K-CARDS

**Paradigm:** Visual catalog cards

**Layout:** Grid foto, nama, harga, status; filter foto dan detail on demand; pada mobile satu/dua kolom.

**Benefit:** Membantu tugas photo-first dan katalog publik; identitas produk lebih menonjol.

**Tradeoff:** Lebih sedikit produk terlihat; nilai harga/HPP/margin sulit disejajarkan antar card; foto bisa tidak tersedia/lokal.

**Evidence:** Source ProductPhotoThumb dan IndexedDB; pola visual-cards adalah kandidat, bukan preferensi terukur.

**Disposition:** rejected

**Reason:** Tidak sebagai default operasional. Dapat dievaluasi sebagai view tambahan bila kebutuhan photo-first nyata.

---
**Id:** K-SPREADSHEET

**Paradigm:** Spreadsheet workspace ala Excel

**Layout:** Grid sel, header tetap, keyboard selection, clipboard, editable cells untuk field yang didukung.

**Benefit:** Efisien untuk entry/edit intensif dan banyak nilai.

**Tradeoff:** Edit nama/satuan/deskripsi penuh belum terverifikasi; risiko mengisyaratkan field derived dapat diubah; perlu validasi commit/paste.

**Evidence:** Univer tersedia menurut preflight; audit V2 dan frontend menunjukkan perubahan pricing terpisah.

**Disposition:** rejected

**Reason:** Tidak untuk full editable catalog sekarang. Adaptasi density, selection dan alignment tanpa menampilkan kemampuan yang tidak ada.

