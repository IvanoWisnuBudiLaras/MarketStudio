# Baseline inventaris (2026-12-10)

- Repo: /mnt/windows/dev/web/MarketStudio, branch main (origin/main).
- Working tree: 82 modified files (+9338/-3691), 73 untracked. Checkpoint lokal aman: `git stash create` = 58d83639f165c7f784dada1ee88a835a6f1473a9 (tersimpan di stash, BUKAN dipush).
- Runtime lokal: Python 3.14.8 (.venv), Node + web/node_modules terpasang, Next.js 16.4.6, React 19.3.1, PostgreSQL 17 tersedia via env test.
- Kandidat rilis sebelumnya: baseline `c592f68`, kandidat `7fb0c85` (release freeze). AI production DISUSPEND oleh Product Owner (gate rilis).
- Status rilis resmi: docs/release-task-list.md, docs/release-review-handoff.md, docs/release-operator-runbook.md.
- Acceptance checklist: 98 item (A01..), target agen 1 = PASS_TERMINAL + angka terpisah untuk menunggu verifikasi visual/live.
- Blocker eksternal yang diketahui: provider AI live (DEFERRED), TOTP production, screen reader, CI SHA kandidat, production smoke test, backup/restore production, deployment.
