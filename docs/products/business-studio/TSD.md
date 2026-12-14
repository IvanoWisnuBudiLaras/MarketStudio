# Business Studio — Technical Specification
Status PROPOSED. Mengikuti global TSD dan AGENTS; endpoint adalah candidate, bukan implementasi.

## Domain dan ownership
Entity kandidat: Offering, InventoryBatch, StockMovement, RecipeVersion, ProductionRun, Sale, Expense, CashMovement. Setiap entity scoped workspace, memiliki opaque ID dan timestamp; mutable draft memakai version untuk optimistic concurrency. Authoritative data lintas studio diakses melalui service contract, bukan copy ledger. Jangan membuat database per studio. Validate membership, permission dan input di server. Financial quantity/cost mengikuti docs/platform/BUSINESS_RULES.md.

## API mapping
| Technical ID | Method/path relatif workspace | Entity | Requirement |
|---|---|---|---|
| TS-BUS-01 | POST /offerings | Offering | FR-BUS-01 |
| TS-BUS-02 | POST /purchases | InventoryBatch | FR-BUS-02 |
| TS-BUS-03 | POST /production-runs | ProductionRun | FR-BUS-03 |
| TS-BUS-04 | POST /sales | Sale | FR-BUS-04 |
| TS-BUS-05 | POST /stock-adjustments | StockMovement | FR-BUS-05 |
| TS-BUS-06 | GET /reports/daily | MetricSnapshot | FR-BUS-06 |

## Transaction dan state
Write request membawa idempotency key jika operasi berisiko duplicate; server membandingkan payload hash dan menolak mismatch. Atomic commit untuk perubahan domain terkait. Draft: draft → reviewed/approved → queued (bila eksternal) → processing → succeeded/failed/unknown; tidak semua entity memerlukan seluruh state. Approval terikat version dan target. External success hanya berdasarkan provider evidence; timeout dengan unknown outcome membutuhkan reconciliation. Read-only metric/simulation tidak mengubah source.

## Failure dan security
422 invalid input; 403 permission; 409 version/idempotency conflict; 503 dependency unavailable. Jangan leak tenant existence atau secret. Retry bounded hanya pada operasi aman. Audit menyimpan actor, workspace, operation, entity, version, request ID dan outcome; redact payload sensitif. Upload menggunakan allowlist dan size limit yang ditetapkan sebelum implementasi. Test cross-tenant, duplicate, rollback dan failure injection.

## Implementation order
Contract tests dan schema migration terlebih dahulu, service logic, API, UI states, integration tests, independent review. Jangan menambah library tanpa spike. Acceptance criteria adalah test design, bukan hasil test. Open: exact schema, limits, retention, dependency versions dan provider access. Atlas harus menyelesaikan open question yang memblokir ticket sebelum Forge coding.

## Kontrak implementasi UI (2026-12-08)
Ikuti [Library & skills](../../design-system/LIBRARY_SKILLS.md) untuk lookup versi aktual serta [Design System](../../DESIGN_SYSTEM.md) dan [Design QA](../../design-system/DESIGN_QA.md) untuk flow/state, browser evidence dan regression; tidak mengubah kontrak API/domain atau scope ticket.

For material bulk/import/export design, read [System Experience](../../design-system/SYSTEM_EXPERIENCE.md#se-02--studi-kasus-bulk-editimportexport) and [Feature hierarchy](../../design-system/FEATURE_HIERARCHY.md). Evaluate actual lifecycle and concurrency before proposing queue or progress; this does not approve a new backend implementation.
