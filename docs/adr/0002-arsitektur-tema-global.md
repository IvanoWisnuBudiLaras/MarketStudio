# ADR-0002: Arsitektur Sistem Tema Global (Preset × Appearance Mode)

- **Status:** Diterima
- **Tanggal:** 2026-12-02
- **Konteks:** MarketStudio Frontend (`web/`)

## Konteks

Pada implementasi sebelumnya, seluruh preset tema berbagi satu blok `[data-theme-mode="dark"]` berwarna hitam kopi generik. Akibatnya, tema biru berubah menjadi hitam ketika Dark Mode aktif, tema pastel belum memiliki identitas visual yang konsisten, beberapa komponen (modal, halaman login, grafik, dan Univer) masih memakai warna hardcoded, serta terjadi *Flash of Incorrect Theme* saat halaman dimuat ulang.

## Keputusan

1. **Pemisahan Independen Preset × Appearance Mode**
   - **Theme Preset**: `ocean-blue` (default), `monochrome-coffee`, dan `pastel-bloom`.
   - **Appearance Mode**: `light`, `dark`, dan `system` (mengikuti OS sambil mempertahankan preset aktif).
   - Nilai lama (`ocean-teal`, `warm-monochrome`, `pastel-playful`) dimigrasi otomatis di `ThemeProvider` dan boot script.

2. **6 Blok Token Terpusat (`web/app/style.css`)**
   - Setiap kombinasi `[data-theme-preset][data-theme-mode]` mendefinisikan token lengkap (`--canvas`, `--surface`, `--surface-elevated`, `--surface-muted`, `--sidebar-bg`, `--sidebar-fg`, `--primary`, `--primary-fg`, `--primary-subtle`, `--text-*`, `--border`, `--overlay`, `--tooltip-*`, `--chart-1..5`, `--skeleton-*`, `--scrollbar-*`, serta semantic status `--success`, `--warning`, `--danger`, `--info`).
   - Warna AI tetap biru/cyan (tidak pernah ungu), dan angka finansial tetap netral.

3. **Zero-Flash Boot Script (`web/app/layout.tsx`)**
   - Script inline sinkron di `<head>` membaca `localStorage` dan `prefers-color-scheme` sebelum render pertama untuk menghindari kedipan tema.

4. **Sinkronisasi Library Eksternal**
   - **Astryx**: Dijembatani melalui CSS custom properties (`--color-accent`, `--color-background-*`, `--color-text-*`, `--color-overlay`, dll.).
   - **Recharts**: Memakai `var(--chart-1..3)`, `var(--chart-grid)`, `var(--chart-axis)`, `var(--tooltip-bg)`, dan `var(--tooltip-fg)`.
   - **Univer**: Memakai `univerAPI.setTheme(buildUniverTheme(preset))` dan `univerAPI.toggleDarkMode(resolvedMode === "dark")` tanpa membuat ulang instance editor.

## Keterbatasan Library

- **Univer (`@univerjs/themes`)**: Membutuhkan objek hex statis pada `setTheme()` dan memiliki palet dark mode bawaan sendiri (hanya warna `primary` yang di-override per preset).
- **Astryx Portals**: Mengandalkan CSS variables yang diwarisi dari `<html>`; komponen yang memakai `light-dark()` bergantung pada `color-scheme` yang disetel di root.
