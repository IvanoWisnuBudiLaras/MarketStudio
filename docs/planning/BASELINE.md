# MarketStudio • baseline discovery 27 November 2026

Checkpoint Atlas untuk Product Owner dan reviewer. Titik awal adalah main pada c220e7e, bersih saat inspeksi. Baca file ini terlebih dahulu untuk melanjutkan audit, lalu buka sumber di tiap bagian. Keputusan bisnis tetap mengikuti [register aktif](../DECISIONS.md).

## Hal yang sudah bisa dibuktikan

Git mencatat 77 file dan dua commit pada baseline lokal. Ada 18 file aktif untuk enam studio (PRD, TSD dan acceptance criteria masing-masing), arsip V1, lima sumber Bakso serta PDF lomba. Pemeriksaan `python3 scripts/check_repository.py` menghasilkan PASS untuk dokumen wajib, metadata skill, ignored paths dan pola kredensial. Bukti itu mengukur kesehatan paket repository. Belum ada hasil runtime yang membuktikan seorang operator bisa menutup hari. Pada inspeksi GitHub terdapat 33 issue terbuka dan 12 tertutup. Periksa relasi penerus sebelum memakai jumlah issue tertutup sebagai ukuran progres.

Orca menemukan Atlas dan Nexus memakai agent Codex, Forge memakai agent Antigravity. Workspace MarketStudio terdaftar di bawah Atlas. Connector GitHub melaporkan signed in dan pembacaan issue berhasil. Linear, Slack dan Google belum tersambung ke Atlas. Identitas model Gemini yang dapat dipanggil Forge, batas token, deployment Tencent, akses Vercel, izin kanal dan kemampuan MCP end-to-end memerlukan bukti tersendiri.

## Dari penjualan bakso ke enam studio

Pada referensi Bakso, Rp5.000 adalah harga jual satu mangkuk. Keputusan pemilik ketika menutup hari bergantung pada berapa porsi terjual, bahan yang masih tersedia dan berapa uang yang bisa dipakai untuk belanja besok. Data yang salah pada satu pembelian akan ikut terbawa ke rekomendasi produksi. Ini alasan memulai evaluasi AI dari asal angka, satuan dan periode. Contoh dashboard dalam GOALS Bakso adalah ilustrasi. Frekuensi transaksi, kesediaan memakai aplikasi dan dampak terhadap usaha masih perlu observasi. [Riwayat](../../PROJECT_CONTEXT.md) · [Habit](../discovery/USER_HABITS.md)

Kebiasaan bisnis seperti waktu belanja dapat membantu pemilik merencanakan besok. Kebiasaan memakai software seperti mengulang isian dapat membantu mempercepat form. Bila keduanya dicampur, operator yang baru memasukkan penjualan setelah tutup bisa keliru dianggap menjual paling banyak pada malam hari. Uji kandidat: bedakan waktu kejadian dan waktu input, lalu minta pemilik menginterpretasikan satu hari yang dicatat terlambat.

Business menyimpan kejadian operasional. Intelligence menjelaskan angka pada snapshot yang dapat ditelusuri. Spreadsheet dapat memakai snapshot yang sama untuk menguji harga baru. Creative memerlukan fakta katalog yang masih berlaku pada versi draft. Commerce dan Social memerlukan persetujuan serta hasil pengiriman per kanal. Pemilik salon bisa menjual layanan dan sampo dalam satu kunjungan. Ini menguji mengapa offering dan workspace bersama relevan, sementara stok hanya berlaku pada sebagian transaksi. Skenario salon adalah HYPOTHESIS. D01–D03 mendukung arah ekosistem dan Entrepreneurship Platform, sedangkan D10 menyimpan urutan rilis sebagai PROPOSED.

## Temuan pertama dan dampaknya

| Bukti | Risiko bagi pengguna atau tim | Cara menyelesaikan |
|---|---|---|
| F02 memuat weighted average; TSD memilih rupiah integer dan Decimal untuk intermediate; rounding masih OPEN. #12 meneruskan #8 yang sudah closed. | Dua tim dapat menghitung sisa nilai stok berbeda dengan input identik. | Beri PO dua hasil kandidat dari satu fixture sebelum Forge mengikat hasil ke test. |
| #12 menunjuk BR-003 sementara BRD aktif memakai format BR-03 dan juga memuat rujukan V2. | Pencarian berdasarkan ID literal bisa kehilangan requirement saat review. | Petakan ID lama ke makna dan lokasi V2 satu per satu. Catat pasangan ambigu. |
| TEST-BUS-04 meminta replay aman; TEST-INT-02 meminta angka sesuai snapshot. | Lolos uji per modul belum membuktikan laporan tetap benar ketika respons simpan hilang. | Hubungkan satu retry setelah commit dengan pemeriksaan stok, omzet, kas, dan snapshot akhir. |
| Rulebook memuat larangan unsur promosi dan syarat orisinalitas. D13 OPEN. | Demo publishing atau penggunaan karya lama bisa memengaruhi kelayakan. | Siapkan pertanyaan untuk panitia dan dua varian scope. Simpan jawaban tertulis sebelum mengunci demo. |
| README menunjuk .teammates tetapi direktori itu tidak muncul pada daftar file Git baseline. | Fresh clone tidak cukup untuk membuktikan konfigurasi agent. | Pisahkan kontrak role di engineering dari hasil pemeriksaan runtime lokal dan uji satu handoff. |

### Fixture kandidat untuk review keuangan

Satu workspace, satu hari operasional, stok awal nol, seluruh pembayaran tunai, tanpa pajak, diskon atau biaya lain. Beli 2 kg seharga total Rp20.000 dan 1 kg seharga Rp13.000. Jual 0,5 kg seharga total Rp8.000. Weighted average memberi HPP Rp5.500, laba kotor Rp2.500 dan sisa nilai stok Rp27.500. FIFO memberi HPP Rp5.000, laba kotor Rp3.000 dan sisa nilai stok Rp28.000. Keduanya memberi stok 2,5 kg dan arus kas bersih minus Rp25.000. Input yang sama sengaja menghasilkan dua jawaban laba yang sah menurut asumsi masing-masing.

Ulangi request penjualan setelah respons hilang. Expected kandidat: satu sale, satu pengurangan 0,5 kg, satu penerimaan Rp8.000. Uji residual terpisah dengan batch berisi 3 unit bernilai total Rp10.000 lalu keluarkan satu unit tiga kali. Sesudah unit terakhir, total HPP harus Rp10.000 dan nilai sisa nol. Urutan pengalokasian Rp1 masih OPEN. Ini contoh terhitung untuk diskusi, belum menjadi kebijakan atau hasil test aplikasi. [Aturan](../platform/BUSINESS_RULES.md) · [Issue 12](https://github.com/IvanoWisnuBudiLaras/MarketStudio/issues/12)

## Urutan kerja dan syarat selesai

| Phase dan tujuan | Input / dependency | Output yang dapat diterima | Belum terjawab |
|---|---|---|---|
| 0 • menetapkan baseline | Checkout, runtime, issue, PDF asli | Commit, inventory dan batas bukti dapat diperiksa di atas | Kemampuan provider dan host |
| 1 • audit pemahaman | Baseline dan seluruh korpus termasuk arsip | Matriks dokumen, konflik, dampak, sumber aktif, issue penerus dan coverage | Kesetaraan ID lintas versi |
| 2 • memahami pekerjaan pemilik | Bakso, sumber primer dan sampel usaha | Peta capability 14 tipe usaha serta protokol observasi dengan pembeda bukti dan hipotesis | Akses pemilik usaha |
| 3 • menguji strategi | Journey dan goals | Enam kontrak produk, dependency dan register inovasi terpisah, tiap ide punya uji penghentian | Nilai tambah personalisasi |
| 4 • memilih arsitektur kandidat | Skenario, batas biaya, dokumentasi resmi | Matriks lisensi/versi, opsi deploy dan rancangan transaksi, tenant, recovery; ketidakpastian punya rencana spike | Anggaran dan pengukuran host |
| 5 • memverifikasi kerja tim | Runtime lokal dan kontrak agent | Handoff berisi sumber, expected output, reviewer dan bukti penerimaan | Model dan biaya aktual |
| 6 • membatasi demo | D12–D13, kapasitas, bobot lomba | Slice wajib dan cutline tertulis beserta varian jika eligibility belum jelas | Jawaban panitia dan persetujuan PO |
| 7 • menyiapkan pekerjaan Forge | Hasil 3–6 dan issue existing | Setiap ticket prioritas punya owner, dependency, fixture, negative path, cara verifikasi | Gate finansial dan data |
| 8 • review independen | Paket planning bernomor revisi | Nexus memberi temuan, bukti, dan disposisi tiap blocker | Menunggu paket lengkap |
| 9 • review PO | Paket dan temuan Nexus | Pilihan bisnis, trade-off, tanggal dan bukti persetujuan dicatat | Scope, budget dan kebijakan finansial |

Prioritas PROPOSED untuk lomba adalah satu penutupan hari yang bisa dijelaskan pemilik, dengan pembelian, penjualan dan drill-down kas/laba. Gunakan skenario jasa sebagai uji batas agar model domain tetap cocok untuk D03. Menambah empat permukaan demo sebelum angka dalam satu alur bisa direkonsiliasi menghabiskan waktu integrasi dan video. Pertimbangkan perluasan setelah bukti end-to-end serta estimasi kapasitas tersedia. Rulebook repository menyebut batas pengumpulan 18 Desember 2026 pukul 23.59 WIB. Status pendaftaran tim dan konfirmasi panitia masih perlu bukti.
