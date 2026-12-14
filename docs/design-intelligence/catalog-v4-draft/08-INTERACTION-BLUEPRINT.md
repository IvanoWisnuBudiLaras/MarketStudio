# Interaction Blueprint

**DRAFT — not strict approved, not implemented** · Run 2a358d8de396 · Revision 4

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

**States:** File picker → header/format validation → raw preview per row → correction/export invalid → explicit commit; no submit invalid; retain physical row identity.

### Decision Ids
- D-CAT-IMPORT-VALIDATE
**Test:** Parser actual fixtures, blank/abc, zero explicit, blank row, invalid raw fields.

---
**Action:** Import commit dan recovery

**States:** Pending → success/failed/unknown per row; explicit results; retry known failed only; reconcile unknown; no success replay; cancel before write only unless contract supports cancel.

### Decision Ids
- D-CAT-IMPORT-RECOVERY
**Test:** Controlled partial failure, interruption, failed-only file and reconciliation.

---
**Action:** Bulk edit

**States:** Select scope → choose compatible action → validate → snapshot and diff → confirm → per-item progress/results → clear successes, retain failed targets with reasons.

### Decision Ids
- D-CAT-BATCH
**Test:** Blank price, hidden selection, missing ID, mixed state, partial failure.

---
**Action:** Photo display/edit

**States:** Fallback, local photo chosen, local save status, local error; explain device scope; no shared publish claim.

### Decision Ids
- D-CAT-CONTRACT
**Test:** No photo, local change, reload and separate profile.

