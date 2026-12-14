# Component Architecture

**DRAFT — not strict approved, not implemented** · Run 2a358d8de396 · Revision 4

---
**Name:** OperationalDataWorkspace

**Contract:** Compose toolbar, data surface, footer, selection context via configuration. Receives records, column definitions, authorized actions, filter/sort state. No business mutations inside generic workspace; no giant mega-component.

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

**Contract:** Typed row identity, original row index, complete raw cells, validation, payload, outcome/reason; shared result rendering for partial operations where semantics match. Unknown commit outcome distinct.

### Decision Ids
- D-CAT-IMPORT-VALIDATE
- D-CAT-IMPORT-RECOVERY
- D-CAT-BATCH
**Verification:** Parser fixtures and controlled operation outcomes; no false success or lost raw data.

---
**Name:** BatchSelectionController + DiffPreview

**Contract:** Selection state with visible scope, frozen target snapshot, compatible action rules and pure compute/validate preview. Execution supplied by domain; preview payload and actual write match.

### Decision Ids
- D-CAT-BATCH
**Verification:** State transitions after filters/status, missing targets, per-item diff and partial result.

