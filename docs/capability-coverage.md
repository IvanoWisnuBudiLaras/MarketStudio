# Cakupan otorisasi backend

Snapshot implementasi lokal. Capability berbeda dari relevansi menu. Semua route workspace tetap memerlukan sesi dan membership aktif; role global Super Admin tidak menggantikan membership. AI publik tetap mengikuti gate lingkungan. Daftar ini bukan pernyataan release siap.

| Route / aksi | Perlindungan saat ini | Celah capability |
|---|---|---|
| `GET /health` | Publik | Tidak berlaku |
| `POST /v1/sessions`; `POST /v1/auth/{register,verify-email,login,logout,forgot-password,reset-password}` | Kebijakan sesi, mode registrasi, CSRF / rate limit sesuai endpoint | Bukan capability workspace |
| `GET /v1/auth/{session,me}`; `POST /v1/auth/onboarding` | Sesi; onboarding untuk principal sendiri | Bukan capability workspace |
| `GET,POST /v1/workspaces` | Sesi; daftar berdasarkan membership | Belum ada entitlement pembuatan workspace |
| `GET,PUT /v1/workspaces/{id}/profile` | Membership; perubahan hanya owner | Relevansi fitur dihitung dari profil; bukan grant atau pencabutan akses data historis |
| `GET /v1/workspaces/{id}/capabilities` | Membership | Mengembalikan hanya capability yang sudah diimplementasikan |
| `GET /v1/workspaces/{id}/offerings`, legacy `GET /offerings/{id}` and `/{id}/pricing-decisions` | `products.read` | Biaya, margin dan kuantitas disamarkan sesuai hak baca data, termasuk riwayat harga |
| `POST /v1/workspaces/{id}/offerings` dan `/{offering_id}/{pricing,archive,unarchive}` | `products.write`, membership, validasi resource | Respons dan replay disamarkan berdasarkan hak baca terkini |
| `POST /v1/workspaces/{id}/purchases` | `transactions.create` dan `inventory.write` dalam transaksi | Respons kuantitas/biaya disamarkan sesuai hak baca |
| `POST /v1/workspaces/{id}/sales` | `transactions.create`; `inventory.write` untuk baris stok | Respons nilai penjualan dan biaya disamarkan sesuai hak baca keuangan dan stok |
| `GET /v1/workspaces/{id}/inventory/batches` | `inventory.read`, `finance.read`, `products.read`, membership | Respons memuat produk dan biaya |
| `GET /v1/workspaces/{id}/reports/{daily,range}` | `finance.read`, `inventory.read`, `products.read`, membership | Laporan harian hanya menyertakan metadata audit dari domain bisnis |
| `POST /v1/workspaces/{id}/simulations`; `GET /price-benchmarks/snapshots`; `POST /price-benchmarks/compare` | Simulasi: `finance.read`; produk terpilih juga `products.read` dan `inventory.read`. Benchmark dan perbandingan: `products.read` | Pengecekan dilakukan juga pada service bersama server lama |
| `GET /v1/workspaces/{id}/creative-assets`, `GET,POST /creative-drafts`, `POST /creative-drafts/{id}/preview` | `creative.read`; aksi perubahan juga `creative.write`; validasi resource | Konten terikat produk memerlukan `products.read`. Penyimpanan draft, aset, dan katalog tersedia pada SQLite lokal dan PostgreSQL |
| `PUT /v1/workspaces/{id}/creative-drafts/{draft_id}`; `POST …/{draft_id}/{archive,restore}` | `creative.read` dan `creative.write`, lookup draft pada workspace, serta `products.read` untuk draft bergantung pada produk | Edit memeriksa versi bila dikirim dan menolak arsip. Arsip/pemulihan membutuhkan alasan dan dicatat |
| `POST /v1/workspaces/{id}/creative-drafts/caption` | `creative.read`, `creative.write`; mode AI juga `creative.generate` dan gate AI | Kedua mode juga memerlukan `products.read`, termasuk replay |
| `GET /v1/workspaces/{id}/catalog`; `POST /catalog/{preview,publish,unpublish}` | Owner, `creative.read`, `products.read`; perubahan juga `creative.write` | Token katalog publik tetap berlaku sampai dicabut |
| `POST /v1/workspaces/{id}/reports/daily/ai-review`; `GET /ai-review/config` | `ai.review`, membership, gate AI | Snapshot menggunakan pemeriksaan laporan termasuk `finance.read`, `inventory.read`, dan `products.read` |
| `GET /v1/models/{chat,image}` | Sesi dan gate AI. Mode privat memerlukan workspace, membership, dan entitlement chat atau generasi | Tidak memanggil provider |
| `POST /v1/workspaces/{id}/images/generations` | `creative.read`, `creative.write`, `creative.generate`, membership, gate AI | Tidak mengakses data tenant lain |
| `POST /v1/workspaces/{id}/chat/completions` | `ai.chat`, membership, gate AI | AI privat production memerlukan allowlist, persetujuan, proxy HTTPS, entitlement, dan rate limit. Isi chat tidak disimpan server sebagai percakapan historis |
| `GET,PUT /v1/workspaces/{id}/worksheet`; `GET,PUT /workbook` | `spreadsheet.read`; perubahan juga owner dan `spreadsheet.write` | Proyeksi laporan hanya tersedia jika `finance.read`, `inventory.read`, dan `products.read` diizinkan |
| `POST /v1/workspaces/{id}/worksheet/export` | `spreadsheet.read`, membership | XLSX mengemas snapshot klien. CSV memakai data yang sudah dikirim melalui jalur baca |
| `GET /v1/admin/{overview,system,users,audit,workspaces} dan /workspaces/{id}/members`; `GET,PUT /v1/admin/users/{user_id}/entitlements` | Sesi dan akun aktif terverifikasi dengan role `SUPER_ADMIN` dari database; perubahan entitlement dicatat dengan alasan | Production juga memerlukan sesi TOTP untuk seluruh rute admin. Audit metadata tidak berisi transaksi atau chat |
| `GET,PUT /v1/admin/settings` | Super Admin. Mutasi membutuhkan sesi MFA, konfirmasi, alasan, dan key allowlisted | Batas deployment tetap menentukan registrasi dan AI privat. Audit mencatat nilai sebelumnya, nilai baru, pelaku, waktu dan request ID. |

Chat, gambar, caption dan review privat memakai gate yang sama. Persetujuan diperlukan hanya saat ada pemanggilan provider. Capability dan enforcement service menerapkan pembatas studio runtime untuk Spreadsheet, Creative, dan Intelligence. Maintenance mode memblokir perubahan workspace melalui FastAPI dan server lama.

## Tool AI yang terdaftar

| Tool | Perlindungan | Celah |
|---|---|---|
| `get_daily_business_snapshot` | `ai.chat`, `ai.tools.execute`, membership; menggunakan laporan workspace | Laporan menerapkan `finance.read`, `inventory.read`, dan `products.read` |
| `simulate_offering_price` | `ai.chat`, `ai.tools.execute`, dan enforcement simulasi yang sama dengan service | Input produk memerlukan `products.read` dan `inventory.read` |

Tool lain ditolak. Server lama menggunakan service yang sama untuk workspace, katalog, transaksi, laporan, pricing, simulasi, benchmark dan review. Jalur tambahannya adalah:

| Route server lama | Otorisasi |
|---|---|
| `POST /v1/workspaces/demo` | Sesi pengembang dan gate demo; dilarang pada mode production |
| `GET,PATCH /v1/workspaces/{id}/creative-drafts/{draft_id}` | Membership, lookup draft pada workspace yang diminta, izin Creative menurut aksi, dan izin produk untuk konten yang terikat |
| `POST /v1/workspaces/{id}/creative-drafts/{sample,{draft_id}/export}` | Hak tulis Creative, validasi draft atau pratinjau, dan izin produk jika aksi memakai produk |
| `POST /v1/workspaces/{id}/creative-images/{asset_id}/{generate,cancel}` | Membership, izin Creative. Generate juga memerlukan gate AI, izin generasi, dan izin baca produk. Cancel dibatasi pada pembuat percobaan |
| `GET /katalog/{token}` dan aset landing | Publik hanya untuk katalog yang diterbitkan dengan token aktif, serta aset branding |

Migrasi `0016–0018` diuji secara terisolasi. Review independen dan smoke test rilis tetap diperlukan.

Workbook GET mengevaluasi membership, entitlement, dokumen dan proyeksi sumber dalam satu snapshot database. Sinkronkan menerapkan ulang izin tulis terbaru dan mengosongkan sel proyeksi yang tak tersedia. Data yang sebelumnya disalin atau diekspor tetap berada di luar kendali aplikasi.

## A2. Audit lintas transport

- FastAPI dan server lama menyelesaikan identitas dari sesi backend. FastAPI juga memeriksa CSRF saat menerima cookie. Server lama menerima token eksplisit melalui header. Keduanya memeriksa membership dan capability di service untuk produk, transaksi, laporan, simulasi, benchmark, dan Creative.
- Tes `test_entitlement_changes_apply_to_reads_writes_and_replays_on_both_transports` memakai akun terdaftar. Super Admin tanpa membership menerima 404 pada produk, laporan, dan draft. Pencabutan `finance.read` menyembunyikan biaya produk dan angka finansial pada replay, serta menolak laporan. Pencabutan `transactions.create` menolak replay berikutnya. Ledger tetap memiliki satu penjualan. Pencabutan `creative.read` menolak akses langsung ke draft.
- FastAPI memproyeksikan capability dan worksheet dari keputusan service. Tes yang sama memeriksa proyeksi laporan tidak tersedia setelah `finance.read` dicabut serta akses workbook dan ekspor ditolak setelah `spreadsheet.read` dicabut. Next hanya meneruskan rute yang diizinkan. Visibilitas frontend mengikuti capability backend.
- Worksheet, chat, dan admin merupakan jalur FastAPI. Server lama memiliki detail, pratinjau, dan ekspor poster yang tetap memeriksa scope produk terikat. Pada server lama mode publik menolak provider AI. FastAPI dapat menerima AI privat dengan guard yang terdokumentasi. Endpoint chat membaca ulang setting runtime `private_ai` dan izin chat sebelum setiap putaran provider. Kedua AI tool baca tetap memerlukan izin tool dan izin data domain.
- Aksi tulis tanpa entitlement dan resource lintas tenant tercakup dalam `tests/test_role_authorization.py`, `tests/test_tenant_isolation.py`, dan tes parity. Preview desain tetap terisolasi dari backend. Review independen atas pemetaan ini masih menjadi gerbang rilis.
