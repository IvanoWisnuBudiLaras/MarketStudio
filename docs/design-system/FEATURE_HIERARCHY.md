# Feature hierarchy — importance, access depth and friction

Parent: [Design Reasoning](DESIGN_REASONING.md). Related: [Interaction](INTERACTION_GUIDELINES.md), [Spatial](SPATIAL_VISUAL_REASONING.md), [QA](DESIGN_QA.md). Prinsip action placement dan overflow diadaptasi dari [SAP Fiori](https://www.sap.com/design-system/fiori-design-web/v1-145/foundations/best-practices/global-patterns/action-placement); skala 1–5 di bawah adalah metode MarketStudio, bukan skala resmi SAP.

## FH-01 — Kepentingan tindakan dalam konteks
Level 5 paling diperlukan saat ini; level 1 paling jarang, tidak dianjurkan, atau tidak diperlukan dalam alur normal. Level berubah mengikuti actor, stage, selection, permission, viewport dan domain. Jangan menetapkan semua fitur level 5. Frekuensi bukan satu-satunya ukuran: tindakan pemulihan yang jarang bisa penting ketika error terjadi; fitur kritis tetap harus ditemukan meski berisiko.

| Level | Makna | Default akses yang dipertimbangkan |
|---|---|---|
| 5 | Inti untuk mencapai tujuan state saat ini | terlihat jelas, direct action, informasi prasyarat siap; jangan sembunyikan dalam menu tanpa alasan kuat |
| 4 | Sering diperlukan atau langkah utama berikutnya | visible dekat objek/toolbar, secondary atau primary sesuai state; overflow bila ruang menuntut, dengan akses jelas |
| 3 | Kontekstual atau penting untuk subset pekerjaan | row action, selection toolbar, panel saat diperlukan; tidak harus permanen |
| 2 | Jarang, advanced, konfigurasi atau administrasi | menu/setting/disclosure bermakna, nama jelas dan dapat ditemukan; hindari mengganggu pekerjaan utama |
| 1 | Tidak dibutuhkan normal, berisiko tinggi, discouraged, atau out of scope | jangan tampil di normal flow bila tidak relevan; bila sah, lokasi khusus dan friction proporsional; jika tidak diotorisasi/unsupported, tidak tersedia |

Level bukan jumlah klik, bukan warna tombol, bukan severity risiko, bukan izin membuat fitur. Level 5 berarti akses ke aksi inti mudah ditemukan, bukan otomatis menampilkan seluruh form, detail atau mengirim transaksi tanpa review. Level 1 yang sah bukan otomatis harus berada lima submenu ke dalam. Jangan mengurangi discoverability dari fitur pemulihan atau aksesibilitas hanya karena jarang. Tidak ada satu skor yang menggantikan judgment.

## FH-02 — Dimensi yang terpisah
Catat untuk aksi material: nilai bagi tujuan (blocker/important/optional), frekuensi (per session/day/rare/unknown), cakupan actor, timing (always/selection/on error/after event), risiko (reversible/financial/irreversible/security), konsekuensi kesalahan, waktu/latency dan biaya ruang. Jangan mengarang angka usage jika tidak ada telemetry; sebut hipotesis. Tentukan level dari tujuan state dan bukti, bukan rata-rata skor mekanis.

Risiko menentukan friction dan safety: immediate untuk tindakan mudah undo; preview/validation/confirmation untuk dampak bermakna; confirmation eksplisit untuk irreversible; permission server selalu. Tidak semua tindakan level 5 boleh one-click (misalnya submit transaksi setelah review). Sebaliknya, setting yang jarang tetapi aman tidak butuh dialog konfirmasi tambahan. Cancel/close selalu dapat dijangkau sesuai state.

## FH-03 — Menghilangkan klik yang tidak produktif
- Apakah tombol mengungkap sesuatu yang memang diperlukan? Jika menu/submenu berisi satu destination dan tidak ada nilai dari langkah disclosure, gunakan direct link/aksi jika kontrak navigasi mengizinkan. Jangan menambah trigger hanya untuk memunculkan trigger lain.
- Jika pilihan dua/tiga opsi penting dan ruang cukup, tampilkan langsung dengan radio/tabs/segmented sesuai semantik; dropdown saat ruang/volume/kompleksitas mengharuskan, bukan default.
- Jika aksi banyak tetapi hanya relevan pada selection, tampilkan contextual toolbar setelah selection; status selection jelas. Aksi sekunder bisa di overflow menurut prioritas/ruang; jangan menyembunyikan semua tombol secara seragam.
- Bedakan navigasi (ubah tujuan) dari aksi (ubah state/data) dan disclosure (tampilkan informasi). Gunakan link untuk destination, button untuk aksi; jangan gunakan submenu untuk fungsi yang semestinya direct action.
- Evaluasi jumlah langkah yang menambah informasi, mengurangi risiko atau memungkinkan pilihan. Hapus langkah tanpa manfaat; jangan mengejar klik minimum mengorbankan data integrity.

## FH-04 — Contoh perubahan level berdasarkan state
| Keadaan | Aksi | Level contoh | Rasional |
|---|---|---|---|
| Katalog kosong | Tambah produk | 5 | membuka jalan pertama; CTA langsung membuka form, bukan form permanen |
| Katalog terisi | Cari / Tambah | 4–5 menurut goal | pencarian dan tambah sering; keduanya mudah diakses |
| Tidak ada row dipilih | Bulk edit | 2–3 | belum ada konteks; jangan tampilkan editor penuh |
| Banyak row dipilih | Bulk edit | 5 bila goal saat ini | selection toolbar memperlihatkan aksi tanpa menu tambahan |
| Bulk job berjalan | Lanjutkan pekerjaan lain | 5 | tidak perlu menunggu bila backend mendukung |
| Bulk job gagal sebagian | Lihat masalah / recovery | 5 | status dan recovery naik prioritas |
| Sheet linked | Edit cell | 1 / tidak tersedia | read-only sesuai permission; jangan memberi affordance palsu |
| Sheet skenario aktif | Edit cell | 5 | native langsung; dropdown cell jika pilihan terkendali |
| Hapus data berdampak ledger | Hapus | tidak diotorisasi atau 1 | gunakan koreksi sesuai domain; level tidak memberikan izin |
| Error 503 | Coba lagi aman / lihat status | 5 | recovery penting meskipun frekuensi rendah |

Tabel adalah contoh reasoning, bukan pemetaan final semua fitur MarketStudio. Reviewer boleh menolak level bila konteks dan bukti berbeda. Periksa [System-to-experience](SYSTEM_EXPERIENCE.md) sebelum memutuskan akses job.
