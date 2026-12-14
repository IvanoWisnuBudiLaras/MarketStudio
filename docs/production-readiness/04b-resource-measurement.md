# Pengukuran resource worker (2026-12-10)

Target acuan: 2 vCPU / 2 GB RAM. Mesin pengembangan 16 CPU; pengukuran dibatasi `taskset -c 0,1` dan `ulimit -v 2097152` (2 GiB) agar jujur mendekati target.

## Skenario
`/tmp/bench_jobs.py`: PostgreSQL 17 live, 1 workspace baru, 100 job `jobs.recover_expired` di-enqueue dalam satu transaksi, lalu `JobWorker(concurrency=2, poll_interval=0.02)` diproses sampai antrean kosong.

## Hasil (dibatasi 2 CPU + 2 GB)
| Metrik | Nilai |
|---|---|
| Enqueue 100 job | 0.067 s |
| Drain 100 job (concurrency 2) | 1.263 s |
| Latensi per job | 12.6 ms |
| Throughput | 79.2 job/s |
| Status akhir | 300 succeeded (akumulasi run ulang di DB yang sama), 0 gagal |
| Koneksi DB aktif saat drain | 1 |
| Peak RSS proses worker | 42.9 MB |

Tanpa batas (16 CPU) hasil praktis sama (12.6 ms/job, 79.3 job/s, 42.5 MB), menunjukkan beban didominasi round-trip DB/lease, bukan CPU.

## Interpretasi
- RAM jauh di bawah 2 GB; 42 MB peak untuk worker 2 thread.
- Pool PostgreSQL dibatasi `MARKETSTUDIO_DB_POOL_MIN=1` / `MARKETSTUDIO_DB_POOL_MAX=10` per proses. Worker dan API adalah proses terpisah, jadi total koneksi = (pool API) + (pool worker) + scheduler; di bawah `max_connections` default PostgreSQL 17 (100).
- Concurrency default worker 2 thread; dapat dinaikkan via `MARKETSTUDIO_WORKER_CONCURRENCY` bila throughput dibutuhkan, selama pool cukup.

## Keterbatasan
- Beban tiap job di benchmark ringan (handler cleanup). Job berat (impor 500 baris, poster AI) dominan menunggu I/O provider/DB, bukan CPU.
- Bukan uji beban API + worker simultan pada data besar; angka ini bukti budget resource worker, bukan kapasitas produksi penuh.

## Pengukuran independen 2026-12-11

Uji PostgreSQL 17 terisolasi pada 100.000 job sintetis mengukur fase hitungan job admin. Query lama 30,75–38,63 ms, query baru 16,51–17,62 ms setelah VACUUM ANALYZE. Uji HTTP dengan 20 koneksi pada fixture yang sama menghasilkan p95 200,8–205,2 ms sebelum dan 136,8–175,3 ms setelah perubahan, tanpa error. [Metode dan perbandingan](06-independent-review.md#performa)
