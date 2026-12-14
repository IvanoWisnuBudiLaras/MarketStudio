# Handover Integrasi: Spreadsheet Studio (Frontend → Backend)

Dokumen ini menjelaskan arsitektur frontend **Spreadsheet Studio** dan titik integrasi yang disiapkan untuk agent berikutnya.

## 1. Struktur File Frontend

- [web/app/worksheet/types.ts](../web/app/worksheet/types.ts): Kontrak TypeScript (`SpreadsheetIntegrationContract`, `SpreadsheetSaveState`, `SpreadsheetSyncState`, `SpreadsheetExportState`, `WorksheetTabDef`).
- [web/app/worksheet/sheets-schema.ts](../web/app/worksheet/sheets-schema.ts): Skema 7 worksheet tabs (`Ringkasan`, `Produk & Jasa`, `Pembelian`, `Penjualan`, `Persediaan`, `Keuangan`, `Lembar Kustom`) dengan header kolom kosong tanpa data demo.
- [web/app/worksheet/editor.tsx](../web/app/worksheet/editor.tsx): Editor utama berbasis `@univerjs/presets` (`UniverSheetsCorePreset`) + Astryx (`Button`, `Badge`) + Lucide.
- [web/app/studio.tsx](../web/app/studio.tsx): Navigasi sidebar tunggal (*Spreadsheet Studio*, tanpa submenu) yang lazy-load editor via `next/dynamic`.

## 2. Fitur Native Univer yang Aktif

Dengan `UniverSheetsCorePreset({ header: true, toolbar: true, footer: true, contextMenu: true })`:
- Native menu bar, formatting toolbar, formula bar, worksheet tabs, zoom, dan status bar.
- Cell editing, selection, copy/cut/paste, undo/redo, autofill, merge cells, freeze rows/columns, sorting/filtering, number/currency/date/text formatting, dan Univer Formula Engine lokal (`SUM`, `SUMIFS`, `AVERAGE`, `IF`, `VLOOKUP`, `INDEX`, `MATCH`, dll.).

## 3. Titik Integrasi untuk Agent Berikutnya

1. **Linked Worksheets & Business Studio Data**:
   - Isi `cellData` baris ke-1 dst. pada tab `ringkasan`, `produk-jasa`, `pembelian`, `penjualan`, `persediaan`, dan `keuangan` dari API Business Studio, lalu kunci edit pada linked sheets (`worksheet.setEditable(false)`).
2. **Workbook Persistence & Autosave**:
   - Hubungkan `snapshotRef.current()` di `editor.tsx` ke endpoint `PUT /api/workspaces/:id/worksheet` dengan debounce autosave dan perbarui `saveState` (`unsaved` → `saving` → `saved` / `error`).
3. **Real-time Synchronization**:
   - Implementasikan `onSyncRequest` pada `SpreadsheetIntegrationContract` untuk tombol **Sinkronkan** dan perbarui `syncState` (`syncing` → `connected` / `error`).
4. **Export `.xlsx` & `.csv`**:
   - Implementasikan `onExportRequest(format, snapshot)` untuk memproses ekspor melalui backend atau adapter resmi.

## 4. Design & SDK guardrails (2026-12-08)
Baca [Design System](DESIGN_SYSTEM.md), [LP-06](design-system/LAYOUT_PATTERNS.md#lp-06--univer-workspace), [UX-04](design-system/INTERACTION_GUIDELINES.md#ux-04--flow-referensi-untuk-diuji), [Univer SDK skill routing](design-system/LIBRARY_SKILLS.md#sk-02--univer) dan [Design QA](design-system/DESIGN_QA.md). Handover di atas bukan bukti bahwa semua titik integrasi masih belum diimplementasi; cek code dan release evidence aktual sebelum mengubah endpoint atau state. Native Univer tetap pemilik grid/formula/toolbar; Astryx shell; split analisis dibuka oleh trigger dan tidak recreate instance. Linked data tetap otoritatif di Business Studio; permission diperiksa server. API, license dan lifecycle diverifikasi terhadap versi lokal.

## 5. Native workbook experience
Use [Document Experience](design-system/DOCUMENT_EXPERIENCE.md) for validation dropdowns, data types, protection, and export testing; [System Experience](design-system/SYSTEM_EXPERIENCE.md) for save/sync/job behavior. Verify installed Univer plugin and XLSX writer capability; do not promise native controls or round-trip without evidence. Linked sheets and domain authority unchanged.
