# Design documentation changes

Parent: [Design System](../DESIGN_SYSTEM.md).

## 2026-12-08 — konsolidasi dokumen
- Dua dokumen design system memiliki nama preset dan aturan Beranda berbeda; ADR-0001/0002/0004 dan theme.tsx menjadi acuan aktif, path lama menjadi alias.
- Tambah pola state/trigger/outcome yang lintas posisi, khususnya create/edit form; pisahkan modal dan nonmodal split.
- Astryx untuk UI primitives, Univer SDK untuk workbook, Canva sebagai referensi editor; referensi upstream dibatasi oleh versi dan scope.
- Tambah QA berbasis bukti, routing skill lokal, link ke product documents.
- Penyederhanaan warna hanya arah review netral; D04 dan ADR tema tidak diganti. Perubahan runtime, instalasi skill upstream, dan browser regression tidak termasuk pekerjaan dokumentasi ini.
- Entry point START_CODEX, WORKFLOW dan TSD juga dirutekan ke kontrak UI; CLI Astryx lokal berfungsi untuk lookup tetapi melaporkan project init pending.

## 2026-12-08 — Reasoning-first revision
Owner feedback: instructions alone are insufficient; consider feature importance, friction, parallel jobs, documents, viewport and visual relationships before choosing UI. Add five connected reasoning references (DR/FH/SE/SV/DE); route agent before component lookup; add QA gates for decisions and medium-specific results. Level 5 = most important in state, level 1 = rare/discouraged; risk independent. Queue and native dropdown are examples/candidate behaviors, not implementation claims. References checked via official SAP/Carbon/Fluent/Univer/Canva documentation. No runtime, dependency, approval or theme changes.
