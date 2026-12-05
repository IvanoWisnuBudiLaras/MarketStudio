# Telaah awal Semgrep security-audit

Scan sebelumnya pada branch implementasi melaporkan enam lokasi. Ini bukan pengganti review independen atau penilaian keamanan menyeluruh.

- `app/creative.py` dan `app/v3.py`: dua temuan `use-defused-xml` adalah false positive untuk risiko parser XML. Kedua lokasi mengimpor `xml.sax.saxutils.escape` untuk melakukan escaping output SVG atau XLSX; keduanya tidak mem-parse input XML pada lokasi yang ditandai.
- `scripts/backup_restore.py:717`: URL dibangun dari host dan port server sementara yang dibuat oleh skrip verifikasi restore. Temuan `dynamic-urllib-use` belum dinyatakan aman untuk seluruh konfigurasi host dan redirect; perlu review trust boundary penggunaan operasional.
- `scripts/smoke_check.py:55,172`: kedua URL berasal dari target yang diberikan operator dan dinormalisasi ke skema HTTP atau HTTPS oleh `normalize_base_url`. Perilaku redirect dan penggunaan fungsi secara langsung masih perlu ditelaah; status unresolved.
- `scripts/spike_stack_metrics.py:74`: URL disusun untuk server benchmark sementara yang dibuat skrip. Perilaku redirect dan pemanggilan helper secara langsung masih perlu ditelaah; status unresolved.

Tidak ada aturan Semgrep yang dinonaktifkan. Empat lokasi URL dinamis belum ditetapkan sebagai vulnerability atau false positive sebelum review tersebut selesai.
