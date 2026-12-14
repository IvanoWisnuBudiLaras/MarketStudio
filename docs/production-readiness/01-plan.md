# Rencana kerja (2026-12-10)

Kontrak: 98 item acceptance (A/W/C/I/R/E), target implementasi >= 89 item (90%). Skor PASS final adalah wewenang agen verifikasi 2.

## Prinsip
- ANALYZE → UNDERSTAND → IMPLEMENT → TEST → FIX → DOCUMENT → CONTINUE.
- Jangan merusak fitur yang sudah berjalan; refactor bertahap dengan alasan.
- Bukti terminal nyata; tidak ada klaim visual, live AI, atau deployment dari agen implementasi.
- Tidak ada integrasi palsu, assertion yang dilemahkan, data hardcode, atau sleep sebagai sinkronisasi.
- Denominator acceptance tetap 98.

## Urutan kerja
1. Baseline dan checkpoint aman tanpa commit destruktif.
2. Konfigurasi AI admin persisten (migration 0020) + kuota harian AI (migration 0021).
3. Antrean job durable + worker/scheduler standalone (migration 0022), lalu integrasi fitur nyata (impor massal, poster AI) dan admin/health.
4. Test suite penuh dengan dan tanpa PostgreSQL live; dokumentasi.
5. Lanjut fitur tersisa: konfigurasi web, multi-provider AI + fallback + status koneksi nyata, Intelligence Studio, Spreadsheet Studio lengkap, Creative Studio, performa dan UI responsif.
6. Ukur resource pada target 2 vCPU / 2 GB RAM.
7. Update acceptance checklist dari bukti.

## Batas
- Tidak mengembangkan video generation.
- Tidak deploy produksi, tidak merge/push, tidak ubah infra.
- AI production disuspend Product Owner; item live AI dicatat DEFERRED/blocked bila kredensial tidak tersedia.
