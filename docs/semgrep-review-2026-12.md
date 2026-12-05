# Telaah awal Semgrep security-audit

Scan sebelumnya pada branch implementasi melaporkan enam lokasi. Ini bukan pengganti review independen atau penilaian keamanan menyeluruh.

- `app/creative.py` dan `app/v3.py`: dua temuan `use-defused-xml` adalah false positive untuk risiko parser XML. Kedua lokasi mengimpor `xml.sax.saxutils.escape` untuk melakukan escaping output SVG atau XLSX; keduanya tidak mem-parse input XML pada lokasi yang ditandai.
- `scripts/backup_restore.py`: target dibentuk dari host dan port server sementara yang dibuat oleh skrip verifikasi restore. HTTP helper memvalidasi skema dan host serta menolak redirect.
- `scripts/smoke_check.py`: target dipilih operator melalui CLI atau environment; ini memang dapat menunjuk host jaringan yang dipilih operator dan bukan endpoint yang menerima URL dari pengguna aplikasi. URL berkredensial ditolak tanpa mengulang nilainya di pesan error; helper menolak skema selain HTTP/HTTPS dan tidak mengikuti redirect.
- `scripts/spike_stack_metrics.py`: target pada alur CLI adalah server benchmark sementara yang dibuat skrip. Helper kini menolak redirect sehingga header Authorization tidak diteruskan ke tujuan redirect. Helper bukan pembatas akses jaringan untuk pemanggil Python yang sengaja memilih target lain.

Tidak ada aturan Semgrep yang dinonaktifkan. Uji `tests.test_operational_http` memeriksa penolakan `file:`, kredensial URL, dan redirect lintas server dengan header Authorization. Diagnosis target arbitrer yang dipilih operator tetap merupakan kemampuan skrip, sehingga skrip tidak boleh diekspos sebagai layanan penerima URL tidak tepercaya.

Scan ulang `p/security-audit` pada ketiga skrip dan `app/operational_http.py` selesai dengan exit code 0 tanpa temuan. Ini hanya mencakup file yang disebutkan, bukan seluruh repository.
