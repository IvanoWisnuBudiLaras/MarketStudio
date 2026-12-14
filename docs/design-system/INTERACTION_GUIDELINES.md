# Interaction guidelines — tujuan, trigger, state, outcome

Parent: [Design System](../DESIGN_SYSTEM.md). Pasangan: [Layout](LAYOUT_PATTERNS.md), [QA](DESIGN_QA.md). Berlaku untuk perubahan UI dalam ticket approved, bukan otorisasi fitur tambahan.

## UX-01 — Modelkan pekerjaan, bukan daftar komponen
Setiap halaman mempunyai satu tujuan utama dan konteks (workspace, periode, record, permission). Sebelum membuat markup, tulis: aktor + niat → state awal → pemicu yang terlihat → perubahan state → input/validasi → request → hasil terkonfirmasi → posisi/fokus setelah selesai. Tambahkan jalan gagal, cancel, retry, empty, loading dan permission. Jika suatu UI tidak memiliki trigger, data, atau alasan tampil, jangan render sebagai fitur aktif. Aksi yang tidak tersedia harus tidak tampil atau disabled dengan alasan yang dapat dipahami, sesuai kebutuhan pengguna.

## UX-02 — Progressive disclosure (form bukan dekorasi)
Untuk halaman daftar/pencarian, default state memperlihatkan judul, ringkasan yang membantu keputusan, toolbar (search/filter bila relevan), CTA utama, tabel/list, pagination bila diperlukan. Form create/edit bukan bagian default dari daftar: tidak boleh muncul permanen di atas, di bawah, di sisi, atau di dalam tabel hanya karena mudah dibuat. Tombol Tambah membuka modal/drawer yang tepat; aksi Edit pada row membuka konteks record tersebut. Default tertutup, bukan sekadar form tersembunyi secara visual namun masih dapat difokuskan.
- Modal: pekerjaan fokus, bounded, dan menginterupsi daftar (misalnya tambah produk sederhana). Gunakan dialog Astryx yang terverifikasi, overlay gelap sesuai --overlay, background inert/non-interaktif, focus trap, judul/label, close eksplisit. Mobile dialog boleh menjadi full-screen dengan affordance kembali. Escape/cancel tidak melakukan mutation, unsaved changes dilindungi jika bermakna. Kembalikan fokus ke trigger atau row pengganti yang logis.
- Drawer modal: detail/edit yang perlu konteks daftar tetapi tetap mengunci background; aturan backdrop/fokus sama. Nonmodal split inspector: hanya bila pengguna perlu melihat/membandingkan/mengedit konteks secara bersamaan, tidak pakai backdrop atau focus trap palsu, dapat ditutup dan fokus kembali.
- Dedicated page/wizard: onboarding, form kompleks, atau langkah panjang yang benar-benar membutuhkan ruang dan navigasi. Inline edit: perubahan satu nilai dalam konteks yang jelas, hanya setelah aksi eksplisit, punya cancel/confirm/keyboard. Filter controls, login/register, chat composer dan spreadsheet cells memang surface input utama, bukan form create tersembunyi. Pengecualian harus dijelaskan oleh tujuan, bukan posisi elemen.
- Setelah valid submit: pending dan cegah double submit; hasil sukses hanya saat server mengonfirmasi; refresh sumber otoritatif, tampilkan perubahan row/status, tutup form bila aman dan kembalikan fokus. Invalid: tidak tutup, preserve input aman, error field melalui aria-invalid/aria-describedby dan fokus error pertama. 503/timeout: pesan nyata + retry sesuai idempotency/reconciliation; jangan menganggap transaksi gagal atau sukses bila outcome unknown.

## UX-03 — Pemilihan surface
| Niat | Surface | Trigger / penutup |
|---|---|---|
| Tambah/edit record sederhana | Dialog modal | CTA/row action → simpan/batal |
| Detail kaya terkait daftar | Drawer modal atau detail page | row → close/back |
| Analisis sambil membandingkan data | Split nonmodal | Analisis/hasil → collapse/expand |
| Konfirmasi hapus/aksi irreversible | Dialog fokus | aksi eksplisit → confirm/cancel |
| Aksi sekunder dari objek | Menu kontekstual | tombol bernama → pilih/Escape |
| Bantuan istilah | Popover atau drawer Bantuan | ikon/label → close |
| Edit sel | Native Univer editor | selection → commit/cancel sesuai library |
| Editor desain | Canvas + contextual inspector | pilih tool/objek → edit/undo |

## UX-04 — Flow referensi untuk diuji
- Produk & Jasa: daftar → Tambah → dialog tertutup menjadi terbuka → pilih barang/jasa → field relevan (jasa tanpa stok) → validasi → server save → daftar aktual. Batal/no mutation; gagal/retain input. Bulk/import: pilih file → validasi/preview → konfirmasi → hasil aktual; tidak menulis saat preview. Edit dari row; hapus/arsip hanya jika domain mengizinkan.
- Pembelian/Penjualan: halaman operasional → CTA catat → modal/drawer sesuai kompleksitas → pilih offering sebelum field qty/nominal → review total, HPP/status pajak sesuai aturan → submit idempotent → bukti transaksi → ledger dan Ringkasan sesuai periode; koreksi bukan edit ledger diam-diam. Laporan tidak menyediakan form transaksi.
- Ringkasan: periode kategori ADR → load → KPI + grafik + katalog; pilih row untuk filter tren; nilai tak dinilai diberi label; periode sama dan sumber sama. Kas masuk/keluar/net dan omzet/HPP/laba dikelompokkan sesuai makna. Atur ringkasan hanya bila didukung ticket/ADR aktif, drawer dengan pilihan yang relevan, bukan menambah kontrol lama diam-diam.
- Spreadsheet: pilih sheet → native selection/edit bila authorized → status dirty/saving/saved/error → reload → data konsisten. Hitung BEP: tombol membuka split opsional, isi skenario → hasil berlabel simulasi → close tanpa merusak grid. Linked sheet read-only dan sync menurut kontrak; export aktual/simulasi jelas.
- Intelligence: chat baru/empty suggestions → prompt → pending/stream → respons dengan sumber dan batas → user membuka artefak/Analysis Canvas bila tersedia → collapse/fullscreen → kembali chat. Tidak ada overwrite data/ledger otomatis; 503 retry tanpa menggandakan efek. Session-only sesuai ADR-0004.
- Creative: pilih draft/aset → buka canvas → pilih objek/tool → inspector menampilkan hanya kontrol relevan → perubahan reversible/undo bila didukung → simpan draft/version → preview → export setelah cocok. Publishing tindakan berbeda; jangan menampilkan tool belum berfungsi sebagai aktif.
- Commerce/Social: hanya untuk scope approved → pilih kanal/objek → draft/preview → approval → publish → status per kanal/reconciliation. Jangan menyamakan status queued dengan published; tidak ada auto-publish.
- Onboarding: tidak ada profil → dedicated flow pembuatan profil → validasi dan konfirmasi server → workspace nyata; permission/admin routing tetap. Jangan menyediakan demo sebagai jalur default.

## UX-05 — State dan aksesibilitas
Loading skeleton dengan aria-busy dan geometri stabil; empty state menjelaskan sebab dan langkah sah, bukan data palsu. Error/403/503/504 memiliki konteks dan recovery; jangan bocorkan tenant. Status penting ada dalam konten, bukan toast saja. Tab keyboard arrow/Home/End jika widget tab; screen-reader label; text/contrast/zoom. Mobile kontrol tetap terjangkau, jangan menyembunyikan primary action atau membuat halaman overflow horizontal. Uji setiap flow via [QA](DESIGN_QA.md).

## UX-06 — Konteks dan depth of interaction
Sebelum menerapkan UX-02/03/04, gunakan [Feature hierarchy](FEATURE_HIERARCHY.md) per state dan [Design reasoning](DESIGN_REASONING.md). CTA level 5 mudah dijangkau tidak berarti seluruh form terbuka; pilihan surface harus mengakomodasi task, risiko, waktu dan kebutuhan membandingkan. Hindari submenu hanya untuk satu tujuan jika direct action sah; bedakan safety friction dari klik yang sia-sia. Untuk pekerjaan paralel, long-running, retry/cancel dan feedback lintas route, gunakan [System Experience](SYSTEM_EXPERIENCE.md); jangan membuat UI mengunci semua pekerjaan karena request terkait satu objek. Contoh bukan aturan universal; jelaskan alasan pengecualian.
