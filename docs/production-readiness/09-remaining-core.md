# Sisa kemampuan inti

Baseline 41 PASS-class, 52 PARTIAL, dan 5 BLOCKED. Daftar berikut mengelompokkan semua 52 kriteria PARTIAL dari checkpoint menurut bukti yang masih diperlukan. Bukti lama yang masih relevan tetap tercatat pada [acceptance](02-acceptance.csv).

## Konektivitas, akses AI, dan anggaran

| Kriteria | Yang masih diperlukan |
|---|---|
| C02 | Drill rotasi pada target dan pemeriksaan kebocoran pada log, pipeline, dan konfigurasi target. |
| C03 | Buktikan model atau provider yang dipilih admin benar-benar dipakai worker poster. |
| C05 | Buktikan egress terikat tujuan, resolusi DNS runtime, dan jalur runtime ke provider AI yang disetujui. |
| C07 | Periksa sisa istilah teknis di daftar kemampuan dan keterbacaan detail operasional. |
| C08 | Anggaran finansial global yang ditegakkan dan diuji melalui otorisasi admin. |
| I03 | Kemampuan vision nyata dan model poster yang konsisten antara admin dan worker. |
| I04 | Uji provider cadangan live dengan kredensial terpisah dan batas biaya. |
| I05 | Probe inference per kemampuan dan model aktif pada target. |
| I06 | Pemulihan setelah jaringan putus dan riwayat yang sesuai kontrak lintas perangkat. |
| Q02 | Deduplikasi replay pada jalur chat dan gambar bebas. |
| Q04 | Penegakan anggaran finansial global dan beban kombinasi provider. |
| Q06 | Akuntansi biaya gambar dan rekonsiliasi biaya lintas provider. |

## Creative Studio dan job

| Kriteria | Yang masih diperlukan |
|---|---|
| W03 | Rekonsiliasi reservasi historis tanpa dispatch memerlukan bukti status provider. |
| W05 | Periksa timeout dan status pekerjaan berat pada perjalanan UI dengan provider live. |
| W06 | Ukur API, impor, dan AI secara bersamaan dengan batas 2 vCPU dan 2 GiB. |
| P02 | Satu generasi poster live dari model yang disetujui dan progres aktualnya. |
| P03 | Pengarahan berdasarkan vision, preview dengan foto produk nyata, dan penilaian desain otomatis. |
| P04 | Nilai hasil efek serta instruksi bebas dari provider live. |
| P07 | Periksa logo dan teks panjang pada ragam desain dan format ekspor. |
| P08 | Penataan bebas, riwayat edit layer selain posisi dan skala, serta pengujian reload untuk semua layer. |
| P10 | Uji regenerasi live dan verifikasi satu perubahan yang diminta hanya memicu satu panggilan. |

## Intelligence dan Spreadsheet

| Kriteria | Yang masih diperlukan |
|---|---|
| I08 | Bukti otorisasi, konfirmasi, dan replay untuk seluruh aksi yang didukung. |
| I09 | Buktikan keluaran model live. Perlu analisis bisnis yang memakai sumber workbook terpilih dengan izin dan minimisasi data. |
| S02 | Persistensi reorder lembar dan pengujian lintas perangkat. |
| S05 | Matriks lebar, tinggi, wrap, dan konten panjang pada beberapa jenis sel. |
| S08 | Metode atau rumus otoritatif untuk setiap kelompok sel resmi. |
| S13 | Perintah koreksi atau pembatalan transaksi dan CRUD domain sumber lain yang masih diminta. |
| S14 | Pencarian referensi, dropdown dependen, dan pergantian workspace dalam pengujian browser. |
| S17 | Paste 100 produk dari grid, pratinjau, status per baris, dan hasil database. |
| S18 | Uji penguncian sel saat job aktif pada reload dan tab paralel. |

## Integrasi dan pengalaman pengguna

| Kriteria | Yang masih diperlukan |
|---|---|
| A02 | Buktikan pembagian tugas ringan pada Next.js Serverless dan kapasitas target. |
| A05 | Ukur anggaran koneksi gabungan lintas API, worker, dan migrator pada jaringan target. |
| A07 | Ukur jalur generasi sinkron dan job poster di provider yang disetujui. |
| D01 | Buktikan hak minimum per layanan untuk API dan worker dengan DSN terpisah bila dipersyaratkan. |
| D02 | Uji batas tenant target pada interaksi worker, cache, file, dan AI, selain API dan basis data. |
| D07 | Bukti query plan representatif dan atribusi regresi endpoint admin. |
| U01 | Periksa layout dan hierarki pada state penting dari seluruh studio. |
| U02 | Verifikasi semua label teknis yang muncul pada permukaan pengguna dan admin. |
| U03 | Matriks loading, kosong, gagal, retry, dan sukses untuk alur prioritas pada seluruh studio. |
| U04 | Uji dialog dan halaman penting dengan konten penuh di desktop, tablet, dan ponsel. |
| U05 | Perangkat fisik dengan keyboard virtual dan safe area. |
| U06 | Uji keyboard, pembaca layar, touch, kontras, dan reduced motion pada alur utama. |
| U07 | Jalankan pembuatan poster dan operasi workbook utama dari ponsel. |
| F02 | Uji beban produksi representatif, termasuk AI, pada batas runtime. |
| F03 | Ukur dampak setiap lazy load, batching, cache, atau virtualisasi yang diklaim. |
| F04 | Uji invalidasi lintas instance dan batas tenant. |
| F05 | Atribusi waktu dan sumber daya per komponen API, DB, worker, dan bundle. |
| R01 | Bukti TOTP dan matriks auth/session/CSRF dari runtime target. |
| R02 | Tuntaskan advisory ekspor XLSX dan sahkan kebijakan egress target. |
| R03 | CI pada SHA kandidat yang sama, build target, dan smoke test lingkungan rilis. |
| R04 | Drill observabilitas dan pemulihan pada proses target. |
| R05 | Backup target, rehearsal rollback kandidat rilis, dan drill operator. |

## Bukti batch ini

Chromium dengan SSE fixture membuktikan pratinjau tidak menulis dan konfirmasi menyimpan lembar baru. Chromium juga membuktikan undo/redo posisi serta skala lalu menyimpan revisi poster. Sebelas tes backend terfokus, enam pemeriksaan parser, TypeScript, dan pemeriksaan diff lulus.

- Container di jaringan Compose menguji alamat alias `host-gateway` dan gateway subnet aktual. Kedua koneksi timeout ke port 20128. Probe loopback sebelumnya memperoleh 401. Inspeksi firewall host memerlukan otorisasi administrator. Temuan ini hanya berlaku untuk opsi 9Router lokal. Kriteria live berlaku untuk provider yang dipilih untuk runtime target.
- Mode Detail menerima arahan tambahan maksimal 400 karakter, memvalidasinya sebelum enqueue, dan memakainya pada brief latar setelah persetujuan. Uji worker menggunakan stub. Kontrol undo/redo menyimpan hingga 50 langkah posisi dan skala selama editor terbuka.
- Intelligence menerima usulan terstruktur untuk rumus terbatas, kolom, atau lembar. Pengguna memilih workbook, meninjau perubahan, lalu mengonfirmasi. Penyimpanan tetap melalui validasi izin dan revisi server.
- Koreksi transaksi masih memerlukan layanan domain dengan aturan pembalikan stok dan kas. CRUD langsung atas ledger akan mengabaikan aturan tersebut. Background removal, vision, serta efek dan mutu visual provider live tetap terbuka.
- Deployment belum dilakukan.
