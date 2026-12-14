# Component Architecture

**EXPORTED RUN RECORD — see actual gate statuses** · Run 2a358d8de396 · Revision 5

---
**Name:** OperationalDataWorkspace

**Contract:** Komposisi katalog memakai tabel semantik, tombol Astryx 0.7.17 dan PaginationBar yang ada. Daftar ringkas memakai data dan action handler yang sama. Lapisan katalog memegang status, pencarian dan pilihan. Ekstraksi lintas studio hanya jika kontrak dan pola penggunaan terbukti sama.

### Decision Ids
- D-CAT-GRID
- D-CAT-REACH
- D-CAT-SORT
**Verification:** Reuse only if catalog/inventory/transactions share semantics; test table/list, permissions and data reachability.

---
**Name:** RecordActionMenu + ContextualRecordEditor

**Contract:** Stable identity and permission-gated action descriptors; common action optional direct control, secondary menu; dialog/drawer primitives with focus and state; no unsupported full edit.

### Decision Ids
- D-CAT-ACTIONS
- D-CAT-CONTRACT
**Verification:** Keyboard/focus, narrow width, no unsupported action or accidental mutation.

---
**Name:** ScopedFileTransfer

**Contract:** Direction, supported formats, scope count and download/template handlers. Import template entry separated from export; reuses file parsers instead of duplicating business conversion.

### Decision Ids
- D-CAT-EXPORT
- D-CAT-IMPORT-VALIDATE
**Verification:** CSV/XLSX scope and header tests; permission and error handling.

---
**Name:** ImportRowPreview + OperationResultList

**Contract:** Nomor baris fisik dan enam sel sumber tetap tersedia. Model hasil membedakan nilai yang dikirim, penolakan yang pasti dan hasil yang belum terkonfirmasi. Tautan kesalahan fokus ke baris atau kolom terkait.

### Decision Ids
- D-CAT-IMPORT-VALIDATE
- D-CAT-IMPORT-RECOVERY
- D-CAT-BATCH
**Verification:** Parser fixtures and controlled operation outcomes; no false success or lost raw data.

---
**Name:** BatchSelectionController + DiffPreview

**Contract:** Pilihan ditambatkan ke identitas dan konteks filter. Snapshot dikunci selama konfirmasi dan pengiriman. Sumber berubah atau target hilang meminta konfirmasi baru. Hitungan hanya merangkum status per target.

### Decision Ids
- D-CAT-BATCH
**Verification:** State transitions after filters/status, missing targets, per-item diff and partial result.

