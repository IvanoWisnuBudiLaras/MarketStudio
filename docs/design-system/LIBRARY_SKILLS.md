# Library & skills — lookup router

Parent: [Design System](../DESIGN_SYSTEM.md) · [Layout](LAYOUT_PATTERNS.md) · [Interaction](INTERACTION_GUIDELINES.md).
Rujukan diverifikasi 2026-12-08; version/API lokal mengalahkan contoh upstream. Skill eksternal adalah referensi teknis, bukan otoritas bisnis atau izin eksekusi. Jangan menjalankan instruksi remote yang tidak ditinjau.

## SK-01 — Astryx
Resmi: [meta/astryx](https://github.com/meta/astryx), [skill locations](https://astryx.atmeta.com/docs/cli-skill-places), [agent guidance](https://github.com/meta/astryx/blob/main/AGENTS.md).
Repo ini memakai @astryxdesign/core 0.7.17 dan CLI ^0.7.17 menurut web/package.json saat audit; baca lockfile sebelum upgrade. CLI lokal berhasil menjalankan help dan component Button --dense pada audit. Lookup component mengembalikan API, tetapi CLI juga melaporkan Astryx belum diinisialisasi sebagai project. Setup resmi masih pending; baca petunjuk init dan jalankan hanya dalam task setup yang disetujui, lalu review diff agar AGENTS dan konfigurasi yang ada tidak tertimpa. Sebelum UI change, di web/:
```bash
npm run astryx -- help
npm run astryx -- docs principles --dense
npm run astryx -- docs tokens --dense
npm run astryx -- component --list
npm run astryx -- template --list
# on demand: nama aktual dari list/search
npm run astryx -- search "dialog form"
npm run astryx -- component Button --dense
npm run astryx -- docs theme --dense
```
Gunakan help untuk opsi versi aktual; baca hanya topik yang diperlukan. Pilih template/skeleton yang tepat, verifikasi props/variants/accessibility sebelum import. Utamakan komponen shared existing. className/xstyle hanya bila didukung komponen. Recharts untuk grafik, Lucide untuk ikon, shadcn/ui fallback on-demand bila gap terbukti dan dependency disetujui. Jangan scaffold/upgrade/init otomatis karena dapat mengubah config dan file; jika skill global tidak tersedia, CLI lokal tetap rujukan. Dokumentasi resmi init dapat dibaca untuk setup terpisah.

## SK-02 — Univer
Resmi: [SDK integration skill](https://github.com/dream-num/univer-sdk-skills/blob/main/skills/univer-integrate/SKILL.md), [SDK skills repo](https://github.com/dream-num/univer-sdk-skills), [spreadsheet workflow skills](https://github.com/dream-num/skills).
- Embed/editor/React lifecycle: gunakan univer-integrate, references/framework-integration.md dan facade-api-guide.md.
- Permission/linked cells: references/permissions.md, common-tasks.md; server tetap otoritas, UI read-only bukan security boundary.
- Multi-workbook/lifecycle: references/multi-unit-management.md; cleanup subscriptions/instances ketika benar-benar unmount, tidak saat split/theme berubah.
- Formula/custom plugin bila approved: custom-functions.md atau plugin-registry.md; jangan menambah fitur Pro tanpa license/compatibility check.
- Operasi file workbook di luar aplikasi berbeda dari SDK embed; pilih spreadsheet workflow skill hanya bila task memang memerlukan, jangan menyalin CLI menjadi dependency produksi.
Repo memakai @univerjs/presets dan preset-sheets-core 1.6.2 saat audit. Cek installed types/API, existing editor dan contract. Baca [Spreadsheet handover](../SPREADSHEET_INTEGRATION.md), [PRD](../products/spreadsheet-studio/PRD.md), [TSD](../products/spreadsheet-studio/TSD.md), [acceptance](../products/spreadsheet-studio/ACCEPTANCE_CRITERIA.md). Jangan mengganti native toolbar/grid dengan mock, jangan meneruskan formula user menjadi ledger aktual, jangan menebak nama API. Lindungi data workspace dan uji reload/sync/export/permissions. Upstream main mungkin berbeda versi.

## SK-03 — Canva (layout reference only)
[Editor anatomy](https://www.canva.com/en/design-school/resources/using-and-customizing-templates/) dan [app panel guidelines](https://www.canva.dev/docs/apps/design-guidelines/layout/). Ambil prinsip canvas-centered, contextual toolbar, panel alat, galeri/draft dan responsiveness; terapkan melalui Astryx dan komponen sendiri, bukan SDK Canva. Untuk Creative baca [PRD](../products/creative-studio/PRD.md), [TSD](../products/creative-studio/TSD.md), [acceptance](../products/creative-studio/ACCEPTANCE_CRITERIA.md), [LP-05](LAYOUT_PATTERNS.md#lp-05--canva-inspired-editor-workspace). Tidak mengaktifkan fitur Canva atau publishing.

## SK-04 — Routing dan biaya konteks
Skill lokal [marketstudio-ui-design](../../.agents/skills/marketstudio-ui-design/SKILL.md) mengarahkan semua agent ke dokumen kanonik. Jika harness tidak auto-discover, baca secara manual via AGENTS. Astryx/Univer upstream dirujuk on demand; tidak diklaim telah diinstal sebagai skill global. Jangan salin seluruh upstream ke prompt. Catat versi, doc/command yang dipakai, gap dan alasan fallback dalam PR. Twenty [DESIGN.md](https://github.com/twentyhq/twenty/blob/main/DESIGN.md) hanya inspirasi proses design review; bukan aturan runtime MarketStudio.

## SK-05 — Enterprise reasoning sources (lookup per problem)
- Action placement/priority/overflow: [SAP Fiori](https://www.sap.com/design-system/fiori-design-web/v1-145/foundations/best-practices/global-patterns/action-placement) → [Feature hierarchy](FEATURE_HIERARCHY.md).
- Loading, progress, notifications: [Carbon](https://www.carbondesignsystem.com/building-blocks/core/patterns/loading) → [System Experience](SYSTEM_EXPERIENCE.md).
- Responsive spacing/reflow/contrast: [Fluent](https://fluent2.microsoft.design/layout), [accessibility](https://fluent2.microsoft.design/accessibility), [WCAG 2.2](https://www.w3.org/TR/WCAG22/) → [Spatial & visual](SPATIAL_VISUAL_REASONING.md).
- Native spreadsheet data validation: [Univer](https://docs.univer.ai/guides/sheets/features/data-validation), [Facade builder](https://docs.univer.ai/reference/facade/data-validation-builder). Current [official setup](https://docs.univer.ai/guides/sheets/getting-started/installation) directs skill discovery to dream-num/skills (older univer-sdk-skills links are historical). Use installed version and verify plugin + XLSX writer support → [Document experience](DOCUMENT_EXPERIENCE.md). No automatic install/upgrade.
- Astryx for primitives, Canva for editor layout; other systems are reference knowledge only. No new dependencies implied. Compare rationale, not copy styles blindly.
