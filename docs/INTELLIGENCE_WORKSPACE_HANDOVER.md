# Handover: Intelligence Studio (Final Correction)

Dokumen ini merangkum arsitektur final **Intelligence Studio** sesuai keputusan terbaru Product Owner.

## 1. Keputusan Utama

- **Navigasi**: Satu `NavLink` tunggal (*Intelligence Studio*) tanpa submenu, langsung membuka AI Chat.
- **Percakapan**: Bersifat *ephemeral* (hanya selama sesi aktif di React state, tidak disimpan permanen di client maupun server). Tombol **Chat Baru** mereset sesi.
- **Artefak (IndexedDB)**: Hanya mendukung 3 jenis artefak—**Spreadsheet (Univer)**, **Tabel Interaktif**, dan **Grafik** (Recharts)—yang disimpan lokal di IndexedDB terpisah per akun (`accountKey`), dengan aksi **Tambah Artefak**, **Artefak** (buka, ganti nama, hapus), dan **Simpan**.
- **Batasan**: Tidak ada AI document generation maupun image generation di Intelligence Studio.

## 2. File Terkait

- [web/app/studio.tsx](../web/app/studio.tsx): Single `NavLink` Intelligence Studio tanpa submenu.
- [web/app/intelligence/types.ts](../web/app/intelligence/types.ts): Kontrak `ArtifactType` (`spreadsheet | table | chart`), `SavedArtifact`, dan `AIHarnessEvent`.
- [web/app/intelligence/storage.ts](../web/app/intelligence/storage.ts): Helper IndexedDB (`listArtifacts`, `saveArtifact`, `deleteArtifact`).
- [web/app/intelligence/component-registry.tsx](../web/app/intelligence/component-registry.tsx): Renderer untuk `spreadsheet`, `table`, dan `chart`.
- [web/app/intelligence/intelligence-workspace.tsx](../web/app/intelligence/intelligence-workspace.tsx): Chat Astryx + Dynamic Split Workspace + Modal Artefak.

## Design routing (2026-12-08)
Gunakan [Design System](DESIGN_SYSTEM.md), [LP-07](design-system/LAYOUT_PATTERNS.md#lp-07--intelligence-workspace), [Interaction](design-system/INTERACTION_GUIDELINES.md) dan [Design QA](design-system/DESIGN_QA.md). Chat-first, Analysis Canvas tertutup default, split dapat ditutup/diperluas tanpa kehilangan konteks; perubahan data memerlukan aksi pengguna yang sah.
