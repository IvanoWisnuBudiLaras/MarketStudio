# Design QA & living documentation

Parent: [Design System](../DESIGN_SYSTEM.md) · [Interaction](INTERACTION_GUIDELINES.md) · [Layout](LAYOUT_PATTERNS.md) · [Skills](LIBRARY_SKILLS.md).
Definition of done untuk perubahan UI: acceptance ticket + flow, bukti browser, technical test, review; bukan hanya build berhasil.

## QA-01 — Sebelum implementasi
Ticket/requirement ID; actor dan permission; source of truth; existing comparable page; archetype LP; flow UX; component/version SK; state/trigger/exit; edge cases; screenshot baseline bila bisa. Untuk desain baru, tulis wireframe kecil (teks cukup) dan satu alur lengkap termasuk cancel/error. Bila requirement tidak jelas, dokumentasikan asumsi reversible; perubahan bisnis/security/scope menunggu owner.

## QA-02 — Browser gate
| Gate | Evidence yang wajib jika relevan |
|---|---|
| Initial | screenshot default; CTA terlihat, form create/edit tidak terbuka tanpa trigger |
| Interaction | klik CTA, modal backdrop & inert background, keyboard focus trap, Escape/cancel, restore focus; nonmodal split diuji berbeda |
| Data | validasi error preserve input; pending mencegah duplicate; successful response memperbarui data; cancel tidak mutate; reload persisten |
| Negative | empty, loading, error/retry/timeout/unknown, denied permission; tidak ada success palsu |
| Layout | 1440 dan 390 px minimum; 768/1024/1280 bila responsive shell/editor berubah; zoom dan scroll; tidak ada clipping/overlap |
| Visual | hierarchy, spacing, density, labels, color semantics; tema runtime light/dark dan preset yang terdampak |
| Native editor | selection, keyboard, split collapse, save/reload, sync, permission linked cells, formula/export jika berubah |
| Business | HPP/BEP/ledger dari kontrak yang benar, reconcile pembelian/penjualan; no default demo dan tenant isolation |

Gunakan Playwright existing, screenshot before/after/interaction states dan assertion, axe jika sesuai; manual review actual render, bukan hanya screenshot kosong. Screen reader nyata jika tersedia, jika tidak tandai belum diuji. Jangan klaim semua viewport/tema bila hanya sebagian. Jalankan typecheck/build dan test domain yang relevan; simpan command, exit code, environment, data fixture isolated. Jangan memasukkan data pelanggan ke evidence. Jika browser tidak tersedia, status UI QA belum lulus. Review oleh agent lain/owner sesuai AGENTS.

## QA-03 — Evidence record
Simpan di docs/design-system/evidence/<ticket>/ (tanpa overwrite evidence historis). README: ticket, commit/worktree, requirement, UX/LP/QA IDs, baseline, steps, expected/actual, screenshot filenames, commands/exit, remaining limitations, reviewer. Referensi dari PR/ticket. Hasil test sintetis bukan data runtime. Evidence baru tidak menggantikan test lama tanpa alasan.

## QA-04 — Loop pembaruan
1. Catat defect dengan screenshot dan langkah reproduksi, expected/actual, affected pattern, severity.
2. Diagnosis: bug page lokal, komponen shared, atau guideline ambigu? Jangan menambah larangan lokasi spesifik bila akar masalah trigger/state.
3. Perbaiki smallest shared abstraction bila masalah berulang; tambahkan regression test yang membuktikan behavior. Jika guideline berubah, update ID terkait, contoh positif/negatif dan tautan domain.
4. Review dampak pada keenam studio dan tema; perubahan API/data/scope/brand final perlu keputusan owner/ADR baru. Jangan mengedit status approval.
5. Update dokumen kanonik, pertahankan alias, bukti historis dan changelog [design changes](CHANGELOG.md). Jangan duplikasi aturan ke setiap PRD; link saja. Validasi relative links dan diff.

## QA-05 — Reasoning & cross-surface gates
Reviewer checks [DR-05 decision record](DESIGN_REASONING.md#dr-05--format-decision-record), level and risk justification ([FH](FEATURE_HIERARCHY.md)), system lifecycle ([SE](SYSTEM_EXPERIENCE.md)), effective viewport/container/contrast ([SV](SPATIAL_VISUAL_REASONING.md)) and artifact native affordance ([DE](DOCUMENT_EXPERIENCE.md)) where applicable. Reject unexplained hidden high-priority actions, pointless single-destination submenu, false progress, inaccessible contrast, viewport clipping, document export lacking promised validation, or duplicate controls. Test interruption, navigation away, reload and concurrent independent work only if backend contract supports; otherwise report capability gap. Review at least two meaningful alternatives for material new decisions; routine reuse only needs concise rationale. Do not claim visual quality or owner preference confirmed without actual review. Record subjective feedback as example + hypothesis + evidence, not global rule by default.
