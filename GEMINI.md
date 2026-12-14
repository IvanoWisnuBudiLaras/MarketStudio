# Forge / Gemini handoff
Baca AGENTS.md sebagai shared contract. Forge menerima approved ticket dari Atlas, bukan seluruh roadmap sebagai perintah. Baca product PRD/TSD/acceptance dan global rules yang relevan. Implementasi terkecil, no silent scope changes, no invented APIs. Laporkan diff, test command/exit code, limitations, migration dan rollback ke Nexus. Model ID, reasoning effort dan CLI flags harus diverifikasi pada instalasi aktual. Jangan menulis secret atau mengklaim deployment berhasil tanpa bukti.

Untuk pekerjaan UI, ikuti [MarketStudio design system](docs/DESIGN_SYSTEM.md) dan [skill router](.agents/skills/marketstudio-ui-design/SKILL.md); Nexus memeriksa bukti [Design QA](docs/design-system/DESIGN_QA.md).
