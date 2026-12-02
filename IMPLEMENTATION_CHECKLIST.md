# MarketStudio — Implementation Checklist (Master UI/UX Spec)

Referensi kontrak utama: `/home/ivano/Downloads/MarketStudio-Pi-Master-UIUX-Prompt.md`
Branch PR: `IvanoWisnuBudiLaras/dovekie` (PR #91)

## P0 — Wajib Lulus

- [x] **Baseline & Stack**: Next.js 16 / React 19 / TypeScript, Python FastAPI, PostgreSQL 17 via Docker (`http://127.0.0.1:3103` / `8103` / `5435`), autentikasi cookie HttpOnly.
- [x] **Design Tokens & Tema**:
  - [x] Ocean Teal (`#071B2B`, `#167D8D`, `#B9E4E8`, `#EEEEEE`)
  - [x] Warm Monochrome (`#242424`, `#525252`, `#D6D3CD`, `#F5F2EB`)
  - [x] Pastel Playful (`#FFEFD2`, `#6AB0AF`, `#F5A89A`, `#FFF2A5`, `#FFFFFF`) dengan kontras WCAG AA (`#2F6F6E`) & panel AI Dark Mode non-biru
  - [x] Light / Dark / System Mode dengan persistensi `localStorage`
- [x] **Authentication & Onboarding**:
  - [x] Split-screen login desktop (panel kiri biru + logo kucing resmi, panel kanan form tanpa outer card)
  - [x] Registrasi dengan nama pengguna, nama usaha, NPWP wajib, email, password
  - [x] Onboarding adaptif (sektor usaha, barang/jasa/keduanya, produksi/reseller, persediaan, bahan baku, kedaluwarsa)
- [x] **App Shell & Navigasi**:
  - [x] Sidebar desktop `240px`, padding halaman desktop `32px`, satu sidebar utama dengan contextual nested navigation
  - [x] Urutan 6 Studio: Business, Intelligence, Spreadsheet, Creative, Commerce, Social
  - [x] Usaha Aktif di bagian bawah sidebar (tanpa multi-workspace switcher pada MVP)
- [x] **Business Studio — Ringkasan & Operasional**:
  - [x] Independent Bento Grid 12 kolom (4 KPI independen: Omzet, Laba kotor, Margin, Arus kas bersih periode)
  - [x] Grafik tren omzet & laba kotor + arus kas masuk/keluar tanpa fallback `[0, 0]` atau `null -> 0`
  - [x] Halaman operasional kanonis: Produk & Jasa, Pembelian, Penjualan, Persediaan (kondisional), Keuangan
- [x] **Unified Error Handling System**:
  - [x] Pemetaan HTTP `400, 401, 403, 404, 405, 408, 409, 410, 413, 415, 422, 429, 500, 502, 503, 504` + offline/network
  - [x] Mempertahankan pesan validasi spesifik Bahasa Indonesia dari backend (mis. `"Data penjualan tidak valid"`)
  - [x] Komponen `ErrorState` terintegrasi di `studio.tsx` dengan `role="alert"`, `referenceId`, countdown `Retry-After`, serta recovery action (`401` Masuk Kembali, `422` Periksa Isian, `504` Cek Status Transaksi)
- [x] **Responsivitas & Aksesibilitas**:
  - [x] Uji Playwright lintas viewport `1440`, `1280`, `1024`, `768`, `390` px tanpa horizontal overflow (`overflow: false`) dan tanpa `pageerror`
  - [x] `npm run typecheck` dan `npm run build` lulus

## P1 & P2 — Lanjutan / Opsional

- [x] **P1**: Konsistensi Studio lain (Intelligence, Spreadsheet/Univer, Creative, Commerce, Social) dengan status ketersediaan jujur
- [x] **P2**: Kombinasi lengkap preset/mode (Ocean Teal, Warm Monochrome, Pastel Playful x Light/Dark/System)
