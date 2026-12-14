# System-to-experience — desain dari alur backend

Parent: [Design Reasoning](DESIGN_REASONING.md) · [Feature hierarchy](FEATURE_HIERARCHY.md) · [Interaction](INTERACTION_GUIDELINES.md) · [QA](DESIGN_QA.md).
Rujukan status: [Carbon loading](https://www.carbondesignsystem.com/building-blocks/core/patterns/loading), [progress bar](https://www.carbondesignsystem.com/building-blocks/core/components/progress-bar/guidelines), [notifications](https://www.carbondesignsystem.com/building-blocks/core/patterns/notifications).
Dokumen ini adalah kontrak reasoning dan kandidat behavior untuk ticket approved, bukan pernyataan queue/job sudah tersedia atau keputusan menambah worker/infrastruktur.

## SE-01 — Pilih lifecycle dahulu, surface kemudian
Untuk setiap aksi, identifikasi source of truth, actor/workspace, input snapshot/version, efek baca/tulis, biaya, durasi terukur atau belum diketahui, dependency, atomicity, cancellation, risiko duplicate, partial failure dan konflik concurrent. Tanyakan: apakah user harus hadir selama operasi? Apakah bisa melakukan pekerjaan lain dengan aman? Apa yang terjadi jika tab ditutup, reload, logout, disconnect atau server restart? Apakah task masih berjalan atau hanya browser request? Desain tidak boleh menjanjikan lebih dari kontrak nyata.

| Model sistem | Kapan masuk akal | UI yang dipertimbangkan |
|---|---|---|
| Local deterministic / optimistic reversible | feedback instan, dapat undo dan reconcile | inline state, optimistic hanya jika aman |
| Short synchronous request | operasi cepat, bounded, commit atomik | pending di control terkait, result/error; jangan blok seluruh app |
| Streaming result | hasil bertahap seperti AI | stream, cancel bila didukung, partial jelas, final authoritative |
| Durable asynchronous job | berat/bervariasi, retry/restart perlu, user bisa pindah pekerjaan | acceptance receipt, job status persistent, progress, resume view, completion/error |
| External asynchronous action | provider status tidak pasti | queued/processing/unknown + reconciliation; tidak klaim published/success dini |

Queue bukan otomatis lebih baik untuk semua operasi. Ukur CPU, RAM, latency, volume dan failure/retry; evaluasi worker bounded/concurrency, persistence, deployment cost pada infra aktual. Bila kontrak baru diperlukan, buat proposal/ticket dengan risiko dan test; jangan memasang Redis/Celery/dependency atau mengubah transaksi tanpa approval. Jangan gunakan fire-and-forget in-memory sebagai janji durability. Jika belum ada backend job, jangan menyimulasikan progress atau menampilkan "boleh ditinggal" yang tidak benar.

## SE-02 — Studi kasus bulk edit/import/export
Contoh analisis, bukan klaim fitur ini sudah diimplementasi:
1. User memilih records / file. Selection count, scope (current page vs seluruh filtered result), perubahan, permission dan dampak jelas. Tidak mengubah data saat preview. Validasi konflik/version/duplicate dan invalid rows. Form hanya field relevan, preview perubahan bila berisiko.
2. Jika kecil dan bounded, sync bisa paling sederhana: disable submit terkait, hasil authoritative, error preserve input. Jika besar/berat dan aman di-background, durable job lebih sesuai: server menerima immutable snapshot/selection + idempotency, job scoped workspace, status ID dan acceptance acknowledgement. Frontend tidak menganggap accepted = applied.
3. Setelah diterima, panel/form bisa ditutup bila kontrak mendukung. Status ringkas tidak mengambil seluruh viewport; user dapat membuka job detail dari status/aktivitas, tetap membuat transaksi atau berpindah studio yang tidak konflik. Jangan mengunci semua tombol hanya karena satu task pending. Operasi yang menyentuh record sama mengikuti version/lock/domain rules, jelaskan konflik dan solusi.
4. Job lifecycle kandidat: draft/validating → queued → running → succeeded / failed / partially_succeeded (hanya jika kontrak partial) / cancelled / unknown. Cancel_requested jika cancel belum final. Status akhir harus berasal dari backend. Atomic operation tidak boleh menampilkan partial commit. Jika tak boleh dibatalkan, jangan tawarkan cancel.
5. Progress determinate hanya dari unit kerja nyata, misalnya 74/200 processed, dengan definisi count yang jelas (processed bukan succeeded). Indeterminate bila denominator atau durasi tidak diketahui; jangan fake persen, ETA atau animasi selesai. Step indicator untuk tahapan manual; progress bar untuk operasi sistem. Status text, ikon, contrast, aria-live terkontrol; jangan spam setiap persen.
6. User reload/navigate/return: status dapat ditemukan kembali dari backend jika durable; identitas job, actor/workspace, timestamp, status dan ringkasan hasil. Pada disconnect, bedakan koneksi UI dari job; reconnect/poll dengan backoff atau mekanisme aktual. Keluar app tidak otomatis membatalkan job. Jangan auto-resume tenant berbeda.
7. Selesai: summary updated/skipped/failed menurut kontrak, link detail, refresh data aktual, notification yang dapat ditemukan lagi bila diperlukan. Failure: alasan, safe retry hanya bila idempotent/reconciled, retry subset hanya jika sah. Jangan retry seluruh batch yang sudah sebagian commit tanpa cek. Cancel menjelaskan dampak yang telah diterapkan; rollback hanya jika sistem mendukung.
8. Uji: duplicate submit, two tabs, dua job bersamaan, navigasi lintas studio, reload/restart, network drop, invalid records, concurrency conflict, permission revoked, cancel race, partial/atomic outcome, tenant isolation. Browser + backend evidence.

## SE-03 — Attention dan parallel work
Bedakan blocking dependency (user tak bisa melanjutkan langkah ini sebelum hasil) dari blocking aplikasi (seluruh pekerjaan lain terhenti). Blocking aplikasi sangat jarang dibenarkan. Tampilkan status dekat objek yang terdampak; global activity surface hanya jika ada kebutuhan lintas halaman dan kontrak yang mendukung. Notification nonmodal untuk kejadian latar belakang; interrupt/modal hanya bila user harus memutuskan sekarang untuk mencegah dampak serius. Jangan mengandalkan toast sebagai satu-satunya tempat status task jangka panjang. Jangan memaksa user menjaga tab tetap terbuka untuk pekerjaan yang seharusnya server-side; jika sistem belum mampu, laporkan capability gap dan desain fallback jujur.

## SE-04 — Cross-studio system reasoning
AI review/creative generation: stream/job sesuai provider, cancel bukan otomatis provider stopped; source dan draft terpisah dari publish. Spreadsheet: autosave debounce, dirty state, pending/saved/error; local edit tidak sama dengan persist; sync linked data tidak overwrite skenario tanpa aturan. Commerce/Social: approval dan status per channel, retry/reconciliation saat unknown. Financial operations: backend authoritative, no optimistic financial success, preserve idempotency/audit/tenant isolation. Lihat [business rules](../platform/BUSINESS_RULES.md).

Engineering wajib menyatakan API/state yang diperlukan UI. Design reviewer wajib menolak surface yang tidak sesuai semantics backend. Bila belum ada capability, catat proposal terpisah, bukan menyisipkan mock atau mengubah scope.
