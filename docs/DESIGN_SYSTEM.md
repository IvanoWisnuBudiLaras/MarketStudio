# MarketStudio Frontend Design System

Dokumen ini menjadi standar UI bersama untuk **Antigravity**, **Prime Agent**, dan **Codex** di workspace `web/` agar seluruh agent menggunakan komponen dan identitas visual yang konsisten—bukan membuat desain atau komponen primitif sendiri dari nol.

## 1. Arsitektur Library UI

| Peran | Library | Keterangan |
|---|---|---|
| **Design System Utama** | `@astryxdesign/core` (Astryx by Meta) | Fondasi untuk navigation, button, form, dialog, layout, typography, spacing, dan dark mode. |
| **Komponen Tambahan** | `shadcn/ui` *(opsional, on-demand)* | Hanya ditambahkan per-komponen bila Astryx belum menyediakan kebutuhan spesifik. |
| **Grafik & Laporan** | `recharts` | Visualisasi tren penjualan, arus kas, dan laporan keuangan. |
| **Spreadsheet** | `@univerjs/presets` & `@univerjs/preset-sheets-core` | Interface spreadsheet pada Spreadsheet Studio. |
| **Ikon** | `lucide-react` | Set ikon yang konsisten di seluruh aplikasi. |

Seluruh library pendamping (`shadcn/ui`, `recharts`, `@univerjs/*`, `lucide-react`) **wajib mengikuti token identitas MarketStudio** (`D04`: aksen `#2563EB`, navy sidebar, putih bersih, dan coffee dark mode).

## 2. Token & Theme Bridge (`web/app/style.css`)

Sistem tema memisahkan **Theme Preset** (`ocean-blue`, `monochrome-coffee`, `pastel-bloom`) dan **Appearance Mode** (`light`, `dark`, `system`) secara independen melalui 6 blok token terpusat di `web/app/style.css`.

- Gunakan token semantik (`--canvas`, `--surface`, `--surface-elevated`, `--surface-muted`, `--sidebar-bg`, `--sidebar-fg`, `--primary`, `--primary-fg`, `--primary-subtle`, `--text-primary`, `--text-secondary`, `--border`, `--overlay`, `--tooltip-bg`, `--chart-1..5`, `--success-text`, `--warning-text`, `--danger-text`).
- **Jangan** hardcode warna hex atau kelas `dark:bg-black` / `dark:bg-gray-900` di komponen TSX.
- **Jangan** hardcode warna ungu untuk elemen AI (`--ai-*` menggunakan biru/cyan).
- **Jangan** otomatis memberi warna hijau pada semua total angka keuangan; gunakan semantik netral.

## 3. Workflow Wajib Sebelum Menulis UI (Astryx CLI)

Agar agent tidak menebak nama komponen, props, atau pola layout, **selalu periksa dokumentasi resmi Astryx via CLI** di direktori `web/` sebelum membuat atau mengubah UI:

```bash
# Daftar seluruh komponen Astryx yang tersedia (174 komponen)
npm run astryx -- component --list

# Detail API, props, dan contoh penggunaan komponen tertentu
npm run astryx -- component Button

# Daftar template halaman siap pakai
npm run astryx -- template --list

# Panduan prinsip sistem, token, dan theming
npm run astryx -- docs
```

### Aturan Praktis untuk Agent
1. **Cek Astryx dulu**: Sebelum membuat komponen UI baru, cek `npm run astryx -- component --list`.
2. **Gunakan `className` atau `xstyle`**: Komponen Astryx menerima `className` (kompatibel dengan Tailwind v4 di `web/`) dan `xstyle` (`@stylexjs/stylex`).
3. **Konsistensi Bahasa (`D05`)**: Teks UI menggunakan Bahasa Indonesia yang jelas; identifier, props, dan kode menggunakan Bahasa Inggris.
