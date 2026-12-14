# Design reasoning — problem solving sebelum memilih komponen

Parent: [Design System](../DESIGN_SYSTEM.md). Baca bersama [Feature hierarchy](FEATURE_HIERARCHY.md), [System-to-experience](SYSTEM_EXPERIENCE.md), [Spatial & visual reasoning](SPATIAL_VISUAL_REASONING.md), [Document & workbook UX](DOCUMENT_EXPERIENCE.md), [Interaction](INTERACTION_GUIDELINES.md), [Layout](LAYOUT_PATTERNS.md) dan [QA](DESIGN_QA.md). Ini metode analisis, bukan katalog jawaban. Tidak memberi izin menambah fitur, mengubah kontrak domain, backend, atau brand.

## DR-01 — Mengapa panduan ini ada
Kualitas desain tidak setara jumlah komponen, estetika screenshot, jumlah fitur atau minimnya klik. User membawa tujuan, kapasitas perhatian, pengetahuan, waktu, keadaan perangkat, dan aktivitas paralel. Sistem membawa batas permission, data, performa, transaksi dan kegagalan. Antarmuka adalah penghubung keduanya. Mulai dari masalah pengguna dan keadaan sistem; komponen dipilih terakhir. Jangan memperlakukan contoh referensi sebagai universal, atau menganggap semua fitur layak tampil hanya karena tersedia dalam API.

## DR-02 — Sembilan lapisan analisis (urutan ketergantungan, bukan urutan render)
| Lapisan | Pertanyaan yang harus diselesaikan | Hasil yang dapat direview |
|---|---|---|
| A. Kebutuhan | Siapa melakukan apa, mengapa, kapan? Apa jika fitur tidak ada? Apakah ini solusi atau gejala? | tujuan, non-goal, bukti dari PRD/kode/observasi |
| B. Nilai & prioritas | Seberapa penting sekarang? Seberapa sering? Siapa yang butuh? Apakah hanya pada kondisi tertentu? | level 1–5 per state dan aktor; frekuensi, risiko terpisah |
| C. Sistem | Dari mana data, siapa otoritasnya, seberapa lama, apa dependency, apa konsekuensi retry? | model state, sync/async, permission, concurrency |
| D. Aktivitas manusia | Apakah user harus fokus, dapat meninggalkan task, membandingkan informasi atau melakukan pekerjaan paralel? | journey normal + interrupted + return |
| E. Arsitektur informasi | Informasi apa harus terlihat sekarang, nanti, atau tidak perlu? Bagaimana user menemukan tindakan tanpa menu yang sia-sia? | information groups, hierarchy, navigation/trigger rationale |
| F. Spatial & visual | Berapa ruang yang benar-benar tersedia? Bagaimana teks, warna, kontras, densitas, posisi, viewport dan input mode mengubah keputusan? | layout alternatif, ukuran/overflow policy, token roles |
| G. Medium & affordance | Web, native spreadsheet, dokumen cetak, file ekspor, chat, canvas? Apakah medium menyediakan affordance yang lebih tepat daripada form web? | native feature/format choice, fallback, accessibility |
| H. Pemilihan solusi | Apa pilihan yang layak, trade-off dan kelemahannya? Apakah reusable component cocok, atau justru membatasi? | keputusan dengan alasan, alternatif ditolak dan kondisi reevaluasi |
| I. Evaluasi | Apakah perilaku nyata memenuhi tujuan? Apakah ada hidden friction, konflik state, visual noise, atau efek di layar lain? | evidence browser/file/backend, defect, perbaikan |

Jangan menyamakan lapisan A–I dengan level kepentingan 1–5. Level adalah peran tindakan di sebuah state; lapisan adalah dimensi reasoning. Kembali ke lapisan sebelumnya ketika menemukan constraint baru. Untuk perubahan kecil cukup decision note ringkas dengan dimensi yang terdampak; untuk fitur lintas state, data, atau platform, seluruh dimensi wajib dievaluasi. Tidak perlu menulis monolog proses internal; yang dibutuhkan adalah keputusan, alasan singkat, bukti dan trade-off yang bisa diperiksa reviewer.

## DR-03 — Evidence-first, bukan prompt-first
1. Baca ticket, PRD/TSD, acceptance, ADR dan existing implementation/test yang relevan. Cari sumber kebenaran untuk API, status dan permission; dokumen lama bukan bukti implementasi aktual.
2. Observasi layar produksi lokal jika tersedia: entry, first run, populated, selection, pending, error, recovery, navigation. Periksa kasus terburuk (teks panjang, layar pendek, banyak row, offline, reload). Jangan mengklaim user research yang tidak dilakukan.
3. Bandingkan minimal dua solusi yang masuk akal untuk keputusan material, termasuk opsi menghapus/menggabungkan kontrol. Untuk perubahan rutin yang benar-benar mengikuti pola existing, satu pola dengan alasan cukup. Contoh: modal vs drawer vs dedicated page; submenu vs direct link vs contextual action; sync request vs durable job.
4. Baca referensi eksternal yang menjawab ketidakpastian spesifik; ekstrak prinsip dan batas applicability, bukan menyalin brand. Astryx menjawab kemampuan primitive; Univer menjawab native document affordance; Canva menjawab ruang kerja kreatif; SAP Fiori menjawab action placement; Carbon menjawab status; Fluent menjawab ruang dan aksesibilitas. Lihat [library routing](LIBRARY_SKILLS.md).
5. Pilih berdasarkan goal completion, error prevention, interruption recovery, cognitive load, data integrity, latency, responsive fit, dan maintenance. Catat trade-off; jangan memaksimalkan satu metrik secara buta.
6. Uji hasil nyata, kemudian kritik hasilnya dari perspektif tugas pengguna, bukan apakah framework compile. Jika gagal, iterasi solusi, bukan menambah dekorasi.

## DR-04 — Ketidakpastian dan kalibrasi selera owner
Owner tidak harus menjawab setiap detail padding, warna, posisi atau menu. Ambil asumsi kecil yang reversible dari existing UI, sumber enterprise dan kebutuhan task, lalu tunjukkan hasil/alternatif yang benar-benar berbeda untuk review. Pertanyaan hanya untuk konflik keputusan besar atau risiko domain/security/cost yang tidak dapat diselesaikan dari bukti. Jangan menunda perubahan kecil hanya karena preferensi subjektif belum diketahui.

Feedback seperti "terasa berat", "terlalu lebar", "warna harus transparan", "terlalu banyak klik" bukan instruksi global. Ubah menjadi observasi terukur: area terdampak, visual relation, kontras, container width, jumlah langkah untuk tujuan, state, before/after dan alasan. Buat hipotesis, uji alternatif, catat hasil review. Simpan contoh baik dan buruk di evidence; jangan menggeneralisasi satu koreksi ke seluruh aplikasi tanpa mengecek konteks. Jika owner belum menilai, tulis belum tervalidasi. Preferensi akhir owner dapat berkembang.

## DR-05 — Format decision record
- Ticket, aktor, tujuan, current state, kebutuhan dan bukti; non-goal.
- Level tindakan per state + frekuensi, risiko, reversibility, dependensi; alasan visible/direct/contextual/hidden.
- Model sistem: sumber data, latency, authority, permission, state, retry/cancel/concurrency.
- Solusi A/B (+ no-op jika relevan), konsekuensi UX/engineering, alasan pilihan, apa yang dapat membatalkan keputusan.
- Budget ruang, medium, warna/kontras, mobile/keyboard, interruption dan recovery.
- Evidence yang akan dikumpulkan, hasil aktual, batas dan feedback owner.

Record ini bukan checkbox administratif; jangan melanjutkan implementasi bila keputusan material belum memiliki dasar. Jangan membuat semua screen dari template yang sama hanya agar konsisten. Konsistensi berarti pola dan makna yang sama pada masalah yang sama, dan perbedaan yang beralasan ketika konteks berbeda.

## DR-06 — Transfer learning dari contoh, bukan hardcoding
Bulk edit: bukan sekadar modal. Jika pekerjaan durable dan lama, pertimbangkan job, progress dan navigation away; jika kecil dan atomik cepat, sync dengan feedback lokal mungkin lebih aman. Lihat SE-02. Dropdown: bukan berarti semua pilihan disembunyikan; jika 2 pilihan penting, visible segmented/radio dapat lebih cepat; jika pilihan domain terkontrol di workbook, native validation list mungkin mengurangi salah input. Lihat DE-02. Sidebar: jika submenu hanya punya satu tujuan tanpa state tambahan, pertimbangkan direct link (selama ADR/route mengizinkan); jika banyak destinations relevan, contextual submenu; jika aksi berbahaya, deliberate confirmation, bukan menu berlapis sebagai security. Lihat FH-03.

Target: AI menjelaskan mengapa solusi masuk akal di situasi baru, bukan sekadar menemukan kalimat yang mengatakan apa yang harus dibuat.

## DR-07 — Executable agent workflow
For material design tasks, use [agent-only design harness](../../.agents/skills/marketstudio-design-harness/SKILL.md). It loads canonical knowledge section by section and validates structured decisions. Human/independent review and real browser/artifact tests remain required. Prototype is offline; no model benchmark claim.

## DR-08 — Adaptive execution
Use [V2 agent harness](../../.agents/skills/marketstudio-design-harness/V2.md) for new material tasks. The nine dimensions remain knowledge, not nine calls. Local tasks use concise direct reasoning; complex tasks use targeted evidence, one decision, one critic and at most one revision. No six-stage loop by default. Structural/policy checks are limited, reviewer and QA remain authoritative.

## DR-09 — Generic FDIE
New design work uses the [MarketStudio adapter](../../.agents/skills/marketstudio-design-harness/SKILL.md) to the global Frontend Design Intelligence Engine (fdie). V1/V2 runner references above are historical experiments. Keep project-specific knowledge and constraints here; generic orchestration, audit, dependency graph, revisions and ledger live outside the app. Routine work remains direct; material work uses adaptive dependency-aware tasks and actual frontend verification.

## DR-10 — Human-centered creative FDIE V2
The generic engine now adds audience/habit hypotheses, external reference retrieval, missing capability discovery, intent-linked decisions, frontend scope guard and intent evidence gates. See global FDIE skill and MarketStudio profile. Reference patterns inform, not replace, human goals and actual product contracts. Evaluate layout relationships, information density and interaction completeness; do not reduce necessary design complexity to save lines. Standards are contextual evidence, not a whole-design score.

## DR-11 — Strict critic V3
Independent blind assessment before solver, followed by evidence-backed reconciliation of every selected decision, capability, intent, reference, human assumption and prior finding. Review rejects unsupported acceptance; prior V2 approval is historical. Strict-fork preserves old work while re-evaluating it. Do not treat structural gate as proof of aesthetic quality.

## DR-12 — FDIE V4 design amplification
Use explicit semantics, component knowledge and scenario retrieval, source-grounded root-cause chains, competing compositions, and concrete spatial/interaction/component blueprints. Separate independent design from technical inspection; no source-only aesthetic claims. Missing evidence remains unknown; model size does not lower approval gates. Publish dossiers as drafts or actual run records, not as proof of quality.


## DR-13 — Design Studio (current creative route)
For new creative UI/UX tasks, the MarketStudio adapter routes to `fdie studio`. Earlier DR-07–DR-12 execution procedures describe the historical audit workflows, retained for explicitly requested audits. Focus on visual perception, human tasks, competing rendered concepts, visual identity and interaction craft; use a concise evidence-based decision. Keep frontend scope strict, no backend investigation or changes, no fake capabilities. Existing design system and real frontend acceptance checks still apply; proposal status does not equal implementation or user approval.
