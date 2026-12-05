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
| `GET /v1/workspaces/{id}/offerings`, legacy `GET /offerings/{id}` and `/{id}/pricing-decisions` | `products.read` | Biaya, margin dan kuantitas disamarkan sesuai `finance.read` dan `inventory.read`; proyeksi lain belum lengkap |
| `POST /v1/workspaces/{id}/offerings` dan `/{offering_id}/{pricing,archive,unarchive}` | `products.write`, membership, validasi resource | Hak produk belum menutup seluruh data turunan di endpoint lain |
| `POST /v1/workspaces/{id}/purchases` | `transactions.create` dan `inventory.write` dalam transaksi | Respons kuantitas/biaya disamarkan sesuai hak baca |
| `POST /v1/workspaces/{id}/sales` | `transactions.create`; `inventory.write` untuk baris stok | Respons nilai penjualan dan biaya disamarkan sesuai hak baca; entitlement baca transaksi khusus belum tersedia |
| `GET /v1/workspaces/{id}/inventory/batches` | `inventory.read`, `finance.read`, `products.read`, membership | Respons memuat produk dan biaya |
| `GET /v1/workspaces/{id}/reports/{daily,range}` | `finance.read`, `inventory.read`, `products.read`, membership | Respons memuat rincian keuangan, persediaan dan produk |
| `POST /v1/workspaces/{id}/simulations`; `GET /price-benchmarks/snapshots`; `POST /price-benchmarks/compare` | Simulasi: `finance.read`; produk terpilih juga `products.read` dan `inventory.read`. Benchmark dan perbandingan: `products.read` | Pengecekan dilakukan juga pada service bersama server lama |
| `GET /v1/workspaces/{id}/creative-assets`, `GET,POST /creative-drafts`, `POST /creative-drafts/{id}/preview` | `creative.read`; aksi perubahan juga `creative.write`; validasi resource | Penyimpanan draft Creative belum tersedia pada PostgreSQL |
| `POST /v1/workspaces/{id}/creative-drafts/caption` | `creative.read`, `creative.write`; mode AI juga `creative.generate` dan gate AI | Jalur caption manual tetap memerlukan hak tulis |
| `GET /v1/workspaces/{id}/catalog`; `POST /catalog/{preview,publish,unpublish}` | Owner, `creative.read`, `products.read`; perubahan juga `creative.write` | Token katalog publik tetap berlaku sampai dicabut |
| `POST /v1/workspaces/{id}/reports/daily/ai-review`; `GET /ai-review/config` | `ai.review`, membership, gate AI | Snapshot menggunakan pemeriksaan laporan termasuk `finance.read`, `inventory.read`, dan `products.read` |
| `GET /v1/models/{chat,image}` | Sesi dan gate AI | Tidak mengakses data tenant |
| `POST /v1/workspaces/{id}/images/generations` | `creative.read`, `creative.write`, `creative.generate`, membership, gate AI | Tidak mengakses data tenant lain |
| `POST /v1/workspaces/{id}/chat/completions` | `ai.chat`, membership, gate AI | Isi chat tidak disimpan server sebagai percakapan historis |
| `GET,PUT /v1/workspaces/{id}/worksheet`; `GET,PUT /workbook` | `spreadsheet.read`; perubahan juga owner dan `spreadsheet.write` | Proyeksi laporan hanya tersedia jika `finance.read`, `inventory.read`, dan `products.read` diizinkan |
| `POST /v1/workspaces/{id}/worksheet/export` | `spreadsheet.read`, membership | CSV dibuat di browser; belum ada entitlement ekspor terpisah |
| `GET /v1/admin/{overview,system,users,audit,workspaces}`; `GET,PUT /v1/admin/users/{user_id}/entitlements` | Sesi dan role `SUPER_ADMIN` dari database; perubahan entitlement dicatat dengan alasan | Audit metadata tidak memberikan akses ke isi transaksi atau chat |

## Tool AI yang terdaftar

| Tool | Perlindungan | Celah |
|---|---|---|
| `get_daily_business_snapshot` | `ai.tools.execute`, membership; menggunakan laporan workspace | Laporan menerapkan `finance.read`, `inventory.read`, dan `products.read` |
| `simulate_offering_price` | `ai.tools.execute`, dan enforcement simulasi yang sama dengan service | Input produk memerlukan `products.read` dan `inventory.read` |

Tool lain ditolak. Server HTTP lama `app/server.py` juga mengekspos operasi produk, transaksi, laporan, simulasi, benchmark, Creative dan katalog; operasi domain memakai service yang sama, tetapi pemeriksaan capability pada route khusus transport tetap harus diverifikasi saat setiap celah ditutup. Public catalog lama adalah route token publik yang terpisah. Jangan menyatakan seluruh resource terlindungi entitlement sebelum celah di atas ditutup dan diuji lintas transport.

`finance.read` dan `inventory.read` belum menutup seluruh proyeksi: jalur lain masih harus ditelaah sebelum hak baca dinyatakan lengkap. Migrasi `0016` belum diterapkan pada production.
