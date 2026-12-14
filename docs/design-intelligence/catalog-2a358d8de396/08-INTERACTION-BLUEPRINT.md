# Interaction Blueprint

**EXPORTED RUN RECORD — see actual gate statuses** · Run 2a358d8de396 · Revision 5

---
**Action:** Search/filter/sort/navigasi record

**States:** Default semua tipe aktif; search/filter active; no results dengan reset; pagination clamp; restricted dan non-stock dibedakan; loading/error sesuai state existing.

### Decision Ids
- D-CAT-REACH
- D-CAT-SORT
- D-CAT-GRID
**Test:** 9+ record, hybrid, null/restricted, long name, status change.

---
**Action:** Create/read/pricing/archive/restore

**States:** Entry create modal atau contextual detail, field read-only sesuai kontrak; validation, pending, success/reload, error/cancel, focus restore; no fake full edit.

### Decision Ids
- D-CAT-ACTIONS
- D-CAT-CONTRACT
**Test:** Permission combinations, keyboard, cancel and real persistence.

---
**Action:** Export dan template

**States:** Pilih scope, format, count; download feedback/error; template entry dalam import; no hidden filter semantics.

### Decision Ids
- D-CAT-EXPORT
**Test:** CSV/XLSX row count, scope and fields.

---
**Action:** Import preview

**States:** Pilih file, cocokkan header, baca enam kolom dan nomor fisik, tampilkan nilai kirim serta kesalahan per baris, unggah ulang koreksi bila perlu, lalu konfirmasi baris valid.

### Decision Ids
- D-CAT-IMPORT-VALIDATE
**Test:** Parser actual fixtures, blank/abc, zero explicit, blank row, invalid raw fields.

---
**Action:** Import commit dan recovery

**States:** Menunggu, Tersimpan, Ditolak, Belum terkonfirmasi. Tampilkan alasan dan ekspor yang hanya memasukkan baris yang pasti ditolak. Periksa daftar otoritatif jika hasil belum terkonfirmasi. Tidak ada pengulangan otomatis.

### Decision Ids
- D-CAT-IMPORT-RECOVERY
**Test:** Controlled partial failure, interruption, failed-only file and reconciliation.

---
**Action:** Bulk edit

**States:** Pilih target dalam filter, kosongkan saat filter/status berubah, pilih aksi yang berlaku, validasi, tampilkan nama/ID dan selisih tiap sasaran, konfirmasi, proses lalu tampilkan hasil per sasaran. Hanya kegagalan pasti dapat diajukan ulang.

### Decision Ids
- D-CAT-BATCH
**Test:** Blank price, hidden selection, missing ID, mixed state, partial failure.

---
**Action:** Photo display/edit

**States:** Fallback, local photo chosen, local save status, local error; explain device scope; no shared publish claim.

### Decision Ids
- D-CAT-CONTRACT
**Test:** No photo, local change, reload and separate profile.

