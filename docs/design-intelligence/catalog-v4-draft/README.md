# FDIE design dossier

**DRAFT — not strict approved, not implemented**

Task: Audit dan rancang peningkatan UI/UX katalog operasional MarketStudio: temukan workflow yang hilang, CRUD dan impor/ekspor sesuai kontrak frontend, pilih paradigma grid/spreadsheet vs kartu, form kontekstual, toolbar, kepadatan data, hubungan layout, state, dan komponen adaptif. Jangan ubah kode pada audit awal.

- [01-USER-BEHAVIOR.md](01-USER-BEHAVIOR.md)
- [02-REFERENCE-RESEARCH.md](02-REFERENCE-RESEARCH.md)
- [03-COMPONENT-INTELLIGENCE.md](03-COMPONENT-INTELLIGENCE.md)
- [04-SCENARIO-MATRIX.md](04-SCENARIO-MATRIX.md)
- [05-ROOT-CAUSE-ANALYSIS.md](05-ROOT-CAUSE-ANALYSIS.md)
- [06-DESIGN-EXPLORATION.md](06-DESIGN-EXPLORATION.md)
- [07-VISUAL-BLUEPRINT.md](07-VISUAL-BLUEPRINT.md)
- [08-INTERACTION-BLUEPRINT.md](08-INTERACTION-BLUEPRINT.md)
- [09-COMPONENT-ARCHITECTURE.md](09-COMPONENT-ARCHITECTURE.md)
- [10-DESIGN-DECISIONS.md](10-DESIGN-DECISIONS.md)
- [11-STRICT-REVIEW.md](11-STRICT-REVIEW.md)
- [12-VERIFICATION.md](12-VERIFICATION.md)

## Evidence and status
- [Actual CSV parser reproduction](evidence/catalog-parser-reproduction.json), controlled CSV inputs only; no catalog data was written. Uses the actual CSV parsing logic with unused XLSX/export imports omitted.
- [Read-only frontend source probes](evidence/source-probes.json), source hashes and line anchors.
- In blueprint references, `run:artifacts/catalog-parser-reproduction.json` corresponds to the evidence copy above.
- No independent V4 blind review has been submitted; no design is approved or implemented. Current live catalog screenshot, browser QA, user preference and full API contracts have not been independently verified.
