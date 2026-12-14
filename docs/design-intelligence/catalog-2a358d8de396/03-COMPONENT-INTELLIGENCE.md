# Component Intelligence

**EXPORTED RUN RECORD — see actual gate statuses** · Run 2a358d8de396 · Revision 5

### Retrieved Patterns
---
**Id:** file-transfer

**Category:** forms

**Tags:** import impor export ekspor csv xlsx template file

**Definition:** Separate file transfer direction, format and scope.

**Use When:** Import/export supported by real frontend contract.

**Avoid When:** Avoid duplicating format buttons across unrelated toolbar areas or implying unsupported export.

**Variants:** File picker with accepted types; format menu; wizard

**Implementation:** Label import template at import; export scope (all/filter/selected); round-trip column semantics.

**Verification:** Check row count, headers, CSV/XLSX scope and permission.

**Reference Leads:** Shopify product CSV

**Evidence Status:** design_hypothesis; reference lead, not measured preference

---
**Id:** import-recovery

**Category:** recovery

**Tags:** import impor csv xlsx failed gagal preview recovery

**Definition:** Validate before commit, retain row identity and outcomes after commit.

**Use When:** Batch imports with partial success possible.

**Avoid When:** Never retry success rows blindly; ambiguous commit needs reconciliation.

**Variants:** Editable preview; failed-only download; restart after review

**Implementation:** Retain complete raw row fields and per-row state; distinguish invalid, failed, unknown and success.

**Verification:** Test valid+invalid+server failure, failed-only retry and no duplicate success.

**Reference Leads:** Shopify product CSV

**Evidence Status:** design_hypothesis; reference lead, not measured preference

---
**Id:** batch-preview

**Category:** recovery

**Tags:** bulk price harga massal preview destructive confirm

**Definition:** Preview target identity, old/new values and validation before committing.

**Use When:** Price changes, archive and other multi-item mutations.

**Avoid When:** Do not hide partial failures behind success count or silently coerce input.

**Variants:** Diff table; summary with expandable details; staged confirmation

**Implementation:** Validate finite input; freeze selected IDs; per-row outcomes; avoid retrying success.

**Verification:** Test blank invalid and negative input, mixed selection and partial failure.

**Reference Leads:** Shopify bulk editing

**Evidence Status:** design_hypothesis; reference lead, not measured preference

---
**Id:** native-input

**Category:** input

**Tags:** input select combobox date picker autocomplete field

**Definition:** Choose input based on data type, options and user's mental model.

**Use When:** Structured or constrained data entry.

**Avoid When:** Avoid custom component if native behavior is enough; avoid unlabeled inputs.

**Variants:** Native select; searchable combobox; radio; text

**Implementation:** Label, required/optional, error, keyboard and platform behavior.

**Verification:** Test invalid, empty, keyboard and touch.

**Reference Leads:** Fluent design; WAI-ARIA patterns

**Evidence Status:** design_hypothesis; reference lead, not measured preference

---
**Id:** row-actions

**Category:** actions

**Tags:** row aksi crud edit archive arsip detail

**Definition:** Place frequent record action near identity, group secondary actions.

**Use When:** Many repeated rows where action columns consume space.

**Avoid When:** Do not hide critical actions behind unlabeled icons only.

**Variants:** Primary direct action + overflow; detail-trigger; context menu

**Implementation:** Differentiate read, edit, archive/restore and permission states; keep target identity.

**Verification:** Check keyboard, menu placement, long label, destructive confirmation.

**Reference Leads:** Carbon data table

**Evidence Status:** design_hypothesis; reference lead, not measured preference

---
**Id:** sort-filter

**Category:** data

**Tags:** sort filter search cari toolbar quick chip

**Definition:** Make finding and comparing records explicit.

**Use When:** Meaningful attributes with reliable values.

**Avoid When:** Avoid filter proliferation, fabricated thresholds, or mixing unknown with zero.

**Variants:** Sort header; filter menu; chips; saved view

**Implementation:** Search by user terms; show active filters; label scope; reset; define null ordering.

**Verification:** Test all record types, missing values, no matches, reset.

**Reference Leads:** Carbon data table

**Evidence Status:** design_hypothesis; reference lead, not measured preference

---
**Id:** visual-cards

**Category:** commerce

**Tags:** card image photo foto visual catalog katalog

**Definition:** Emphasize visual identity and imagery.

**Use When:** Photo-oriented browsing, public catalog, design assets.

**Avoid When:** Do not default to oversized cards for numeric comparison or when photos optional.

**Variants:** Compact list; data table; gallery

**Implementation:** Keep important data aligned; consistent aspect ratio; missing image fallback.

**Verification:** Compare visible records and photo retrieval task.

**Reference Leads:** Material cards; Shopify

**Evidence Status:** design_hypothesis; reference lead, not measured preference

---
**Id:** batch-toolbar

**Category:** data

**Tags:** bulk batch selected selection pilih massal

**Definition:** Show batch actions only when selection exists.

**Use When:** Repeated operations on multiple compatible records.

**Avoid When:** Avoid ambiguous selection across filters/statuses; no unsupported actions.

**Variants:** Inline contextual bar; floating bar; selection menu

**Implementation:** Show count and scope, hidden items, compatible actions, clear selection and result.

**Verification:** Test selection across search/page/status and partial failure.

**Reference Leads:** Carbon data table

**Evidence Status:** design_hypothesis; reference lead, not measured preference

---
**Id:** pagination

**Category:** data

**Tags:** pagination paging page halaman slice pageSize

**Definition:** Make every record reachable while preserving navigation context.

**Use When:** Bounded result sets or measured performance need.

**Avoid When:** Do not paginate silently or arbitrarily restrict visible records.

**Variants:** Show all; page size; cursor; virtual list

**Implementation:** State total, current range and next/prev; reset/clamp after filter change.

**Verification:** For N greater than page size, every record is reachable; filter reduces pages safely.

**Reference Leads:** Carbon data table

**Evidence Status:** design_hypothesis; reference lead, not measured preference

---
**Id:** data-table

**Category:** data

**Tags:** catalog katalog table tabel data grid ledger transaction harga stok

**Definition:** Compare structured records with aligned columns.

**Use When:** Operational scanning, sorting and comparing comparable values.

**Avoid When:** Avoid using wide grids for visual browsing or reading narrative.

**Variants:** Compact list; spreadsheet; cards

**Implementation:** Right-align numeric values; choose core columns, optional detail, header semantics and adaptable width.

**Verification:** Test long names, restricted data, column clipping, keyboard and comparison tasks.

**Reference Leads:** Carbon data table

**Evidence Status:** design_hypothesis; reference lead, not measured preference

---
**Id:** compact-list

**Category:** data

**Tags:** mobile responsive list kartu card catalog katalog

**Definition:** Prioritize identity plus the few fields needed for a quick task.

**Use When:** Small containers and repeated scan or search.

**Avoid When:** Avoid hiding values needed to compare many records.

**Variants:** Adaptive table; grouped rows; visual cards

**Implementation:** Expose details on demand; maintain stable sort and selection across views.

**Verification:** Measure task completion with many rows and no clipping.

**Reference Leads:** Material list

**Evidence Status:** design_hypothesis; reference lead, not measured preference

---
**Id:** action-menu

**Category:** actions

**Tags:** action menu dropdown menu more overflow aksi impor ekspor

**Definition:** Group variants of the same intent in one trigger.

**Use When:** When several secondary actions compete for space.

**Avoid When:** Do not hide frequent primary actions or make destructive actions ambiguous.

**Variants:** Menu button; split button; contextual row menu

**Implementation:** Label trigger by task; include keyboard/focus/dismiss behavior; distinguish destructive actions.

**Verification:** Compare activation count, discoverability, focus return and actual available actions.

**Reference Leads:** Carbon data table; WAI-ARIA menu button

**Evidence Status:** design_hypothesis; reference lead, not measured preference

---
**Id:** editable-grid

**Category:** data

**Tags:** spreadsheet excel grid cell inline bulk copy

**Definition:** Keyboard-oriented cell editing and rapid repeated entry.

**Use When:** When supported fields are independently editable and validation is well defined.

**Avoid When:** Do not imply arbitrary spreadsheet writes on read-only/transaction-derived fields.

**Variants:** Table with contextual editor; bulk edit wizard

**Implementation:** Define editable fields, commit/cancel, selection and paste/error scope.

**Verification:** Test copy/paste, cell editing and persistence only for supported fields.

**Reference Leads:** Univer; Google Sheets

**Evidence Status:** design_hypothesis; reference lead, not measured preference

---
**Id:** search-command

**Category:** search

**Tags:** search command palette quick find cari

**Definition:** Offer fast retrieval with clear scope.

**Use When:** Repeated navigation or large collections.

**Avoid When:** Do not make command palette sole access path or mix incompatible results without grouping.

**Variants:** Inline search; global search; command palette

**Implementation:** Show scope, results, keyboard, empty and loading; preserve query.

**Verification:** Test discoverability and no-result recovery.

**Reference Leads:** Fluent design

**Evidence Status:** design_hypothesis; reference lead, not measured preference

---
**Id:** bento

**Category:** layout

**Tags:** bento grid dashboard analytics layout dashboard

**Definition:** Create intentional hierarchy through a shared grid and spans.

**Use When:** Heterogeneous content with different visual weights.

**Avoid When:** Avoid arbitrary card heights or decorative empty space; equal sizes not mandatory.

**Variants:** Uniform grid; full-width section; responsive stack

**Implementation:** Define track, gap, span, minimum content, alignment and fallback.

**Verification:** Check alignment across breakpoints and content growth.

**Reference Leads:** Fluent design; Carbon patterns

**Evidence Status:** design_hypothesis; reference lead, not measured preference

---
**Id:** context-form

**Category:** forms

**Tags:** form dialog modal drawer add tambah edit

**Definition:** Show form in context when needed; retain underlying task.

**Use When:** Occasional create/edit where workspace is primary.

**Avoid When:** Repeated input beside reference data may need split or inline editor.

**Variants:** Dialog; drawer; inline editing; dedicated page

**Implementation:** Preserve draft and focus; explicit save/cancel, validation and busy state.

**Verification:** Test open, error, cancel, interruption and return.

**Reference Leads:** WAI-ARIA dialog; Shopify admin

**Evidence Status:** design_hypothesis; reference lead, not measured preference

---
**Id:** empty-state

**Category:** feedback

**Tags:** empty state kosong no result search

**Definition:** Distinguish no records, filtered zero, unavailable and restricted states.

**Use When:** Every data surface where reasons differ.

**Avoid When:** Do not tell a read-only user to create or confuse filter miss with absence.

**Variants:** Inline empty state; reset filters; contextual CTA

**Implementation:** Use a primary next action that is permitted; preserve search and filters.

**Verification:** Test first use, filtered zero, read-only, load error.

**Reference Leads:** Carbon patterns

**Evidence Status:** design_hypothesis; reference lead, not measured preference

---
**Id:** recovery

**Category:** recovery

**Tags:** undo restore archive draft error recover interruption

**Definition:** Preserve user work and identify recoverable versus committed state.

**Use When:** Interruptible or fallible tasks and reversals.

**Avoid When:** Do not promise undo/automatic retry without contract support.

**Variants:** Draft; retry failed only; restore; explicit reconciliation

**Implementation:** Keep state identity, pending/success/failed/unknown and return path.

**Verification:** Test interruption, retry, no duplicates, permission change.

**Reference Leads:** Carbon patterns

**Evidence Status:** design_hypothesis; reference lead, not measured preference

---
**Id:** responsive-controls

**Category:** layout

**Tags:** responsive mobile laptop width container viewport toolbar

**Definition:** Adapt controls to available container, not just screen width.

**Use When:** Nested layouts, collapsible navigation and varying text.

**Avoid When:** Avoid hiding necessary actions or blanket card conversion.

**Variants:** Wrap; overflow menu; compact columns; horizontal scroll with affordance

**Implementation:** Measure actual available width; prioritize key fields and actions.

**Verification:** Test sidebar expanded/collapsed, zoom and touch.

**Reference Leads:** Material layout

**Evidence Status:** design_hypothesis; reference lead, not measured preference

---
**Id:** saved-view

**Category:** personalization

**Tags:** saved view preferences density columns filter

**Definition:** Preserve frequent working configurations where appropriate.

**Use When:** Repeated workflows with meaningful personalization.

**Avoid When:** Avoid user preference complexity for rare use; avoid claiming sync if local only.

**Variants:** Session setting; local preference; shared view

**Implementation:** Name scope/storage; reset and predictable defaults.

**Verification:** Test reload, other device expectations and reset.

**Reference Leads:** Airtable grid view

**Evidence Status:** design_hypothesis; reference lead, not measured preference

---
**Id:** segmented

**Category:** selection

**Tags:** segmented view switch mode filter status tipe

**Definition:** Choose one visible mutually exclusive mode.

**Use When:** Few comparable modes with short labels.

**Avoid When:** Avoid many choices or independent filters; don't label as tabs without corresponding semantics.

**Variants:** Tabs; radio; select; menu

**Implementation:** Preserve current mode and focus; do not conflate status and type.

**Verification:** Test each state, keyboard and narrow wrapping.

**Reference Leads:** Fluent design; Material design

**Evidence Status:** design_hypothesis; reference lead, not measured preference

---
**Id:** split-workspace

**Category:** layout

**Tags:** split panel detail inspector workspace

**Definition:** Keep object list and contextual detail visible when comparison is important.

**Use When:** Frequent inspection and editing with sufficient container width.

**Avoid When:** Avoid persistent panel when it steals essential data space.

**Variants:** Drawer; route; modal; resizable split

**Implementation:** Measure effective width, panel minimums, focus and scroll ownership.

**Verification:** Compare row visibility before and after panel opens.

**Reference Leads:** Fluent design; Figma

**Evidence Status:** design_hypothesis; reference lead, not measured preference

### Capabilities
---
**Id:** C-CAT-1

**Task:** Paradigma dan komposisi katalog operasional

**Disposition:** adopt

**Evidence:** web/app/business-submenus.tsx:1338–1451, header data dan tiga aksi per baris.

**Reason:** Membaca, membandingkan, dan mengubah harga merupakan pekerjaan utama yang berbeda dari browsing katalog publik. Menjaga data tetap sejajar tanpa mengorbankan identitas produk.

### Decision Ids
- D-CAT-GRID
---
**Id:** C-CAT-2

**Task:** Keterjangkauan seluruh record dan cakupan filter

**Disposition:** adopt

**Evidence:** web/app/business-submenus.tsx:1034–1039,1086–1093,1303–1336,1370–1451; tidak ada pemanggilan setPage dalam ProdukSubmenuView.

**Reason:** Record kesembilan tidak boleh tidak dapat dijangkau hanya karena UI tidak memiliki kontrol halaman. Filter harus mencakup tipe yang sudah didukung.

### Decision Ids
- D-CAT-REACH
---
**Id:** C-CAT-3

**Task:** Hierarki CRUD dan penempatan tindakan

**Disposition:** adopt

**Evidence:** web/app/business-submenus.tsx:1212–1248,1251–1277,1411–1443,1453–1462; modal create dan tiga aksi row sudah ada.

**Reason:** Tiga tombol panjang pada setiap row mempersempit area data. Pengelompokan menurunkan kebisingan tanpa menyembunyikan operasi utama atau mengarang CRUD yang belum didukung.

### Decision Ids
- D-CAT-ACTIONS
---
**Id:** C-CAT-4

**Task:** Sort dan filter operasional berdasarkan data yang tersedia

**Disposition:** adopt

**Evidence:** web/app/business-submenus.tsx:1086–1093,1282–1336,1398–1409; filter saat ini terbatas, cost dan stok bisa restricted.

**Reason:** Pengguna perlu menemukan dan membandingkan record, tetapi filter tambahan tidak boleh memenuhi toolbar atau memalsukan kondisi stok.

### Decision Ids
- D-CAT-SORT
---
**Id:** C-CAT-5

**Task:** Cakupan ekspor dan pengelompokan format

**Disposition:** adopt

**Evidence:** web/app/business-submenus.tsx:1165–1207,1826–1840; ekspor memakai sourceList, template juga muncul di menu Ekspor.

**Reason:** Export sourceList saat filter aktif dapat membuat file berbeda dari yang sedang dilihat. Template di menu ekspor mencampur dua tujuan.

### Decision Ids
- D-CAT-EXPORT
---
**Id:** C-CAT-6

**Task:** Validasi impor dan integritas identitas baris

**Disposition:** adopt

**Evidence:** web/app/lib/catalog-io.ts:17–28,175–221,242–246.

**Reason:** Parser aktual mengubah kosong/abc menjadi 0 dan menomori ulang baris setelah baris kosong. Baris invalid kehilangan raw biaya jasa/deskripsi; koreksi dan pencocokan sumber menjadi tidak aman.

### Decision Ids
- D-CAT-IMPORT-VALIDATE
---
**Id:** C-CAT-7

**Task:** Pemulihan per baris dan hasil proses impor

**Disposition:** adopt

**Evidence:** web/app/business-submenus.tsx:1854–1942; catch hanya fail++, hasil step 3 hanya counter.

**Reason:** Menghitung ok/fail saja membuat pengguna tidak tahu baris mana yang perlu diperbaiki dan dapat mengulang baris sukses. Jangan menjanjikan deduplikasi server yang belum ada.

### Decision Ids
- D-CAT-IMPORT-RECOVERY
---
**Id:** C-CAT-8

**Task:** Target dan pratinjau perubahan massal yang aman

**Disposition:** adopt

**Evidence:** web/app/business-submenus.tsx:1251–1277,1296,1315,1348–1355,1641–1706,1711–1713,1749–1780; perubahan memakai Number(bulkPriceVal || 0).

**Reason:** Bulk flow saat ini hanya menampilkan jumlah target; input kosong dapat menjadi nol, selectedIds dapat bertahan lintas status, dan ok++ terjadi setelah cabang price tanpa item. Potensi perubahan yang tidak dimaksudkan harus dicegah.

### Decision Ids
- D-CAT-BATCH
---
**Id:** C-CAT-9

**Task:** Batas edit dan foto sesuai kontrak frontend

**Disposition:** preserve

**Evidence:** web/app/business-submenus.tsx:1095–1133,1024–1031,1741–1746; frontend save pricing/archive dan media lokal.

**Reason:** Kebutuhan CRUD tetap penting, tetapi pengalaman yang menjanjikan perubahan tanpa persistence mengurangi kepercayaan. Foto lokal tidak setara katalog tersinkron.

### Decision Ids
- D-CAT-CONTRACT
---
**Id:** C-CAT-FULL-EDIT

**Task:** Edit nama, satuan dan deskripsi penuh

**Disposition:** defer

**Evidence:** V2 audit reported no supported update endpoint; current frontend only exposes separate actions; recheck contract before implementation.

**Reason:** Need remains recorded; no backend work or fake local editor in this scope.

### Decision Ids
_Not recorded._

---
**Id:** C-CAT-VISUAL-VIEW

**Task:** Visual card mode

**Disposition:** defer

**Evidence:** Photo source exists but preference/use frequency unknown.

**Reason:** Not default without task evidence; revisit when photo-first use established.

### Decision Ids
_Not recorded._

