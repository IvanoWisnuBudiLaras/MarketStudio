"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { api, ApiError, formatUserError } from "../../client";

type Health = {
  backend: string;
  database: string;
  checked_at: string;
  worker_monitoring: string;
  provider_monitoring: string;
  public_ai: string;
  jobs?: Record<string, number | string | null>;
  process_metrics?: {
    uptime_seconds: number;
    requests: number;
    errors: number;
    mean_response_ms: number | null;
  };
};

export default function SystemHealth() {
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [backingUp, setBackingUp] = useState(false);
  const [backupNotice, setBackupNotice] = useState("");
  const [backupError, setBackupError] = useState("");

  async function handleBackup() {
    if (backingUp) return;
    setBackingUp(true);
    setBackupNotice("");
    setBackupError("");
    try {
      const result = await api<{ item: { job_id: string; status: string } }>("admin/backup", "", {}, undefined, "POST");
      setBackupNotice(`Backup dijadwalkan sebagai job ${result.item.job_id} (${result.item.status}).`);
    } catch (failure) {
      setBackupError(formatUserError(failure, "Gagal menjadwalkan backup."));
    } finally {
      setBackingUp(false);
    }
  }

  useEffect(() => {
    let active = true;
    setHealth(null);
    setError("");
    api<{ item: Health }>("admin/system")
      .then((result) => {
        if (active) setHealth(result.item);
      })
      .catch((failure) => {
        if (active) {
          setError(
            failure instanceof ApiError && failure.status === 403
              ? "Akses administrasi ditolak."
              : failure instanceof ApiError && failure.status === 401
                ? "Masuk untuk mengakses administrasi."
                : "Pemeriksaan kesehatan gagal atau tidak tersedia.",
          );
        }
      });
    return () => {
      active = false;
    };
  }, [attempt]);

  return (
    <main className="grid content-start gap-5">
      <header className="ms-header-band">
        <div className="ms-header-inner">
          <div className="ms-title-row">
            <div>
              <h1 className="m-0">Monitoring Teknis &amp; Kesehatan Sistem</h1>
              <p className="text-sm text-[var(--text-muted)] m-0 mt-1">
                Status konektivitas backend, basis data, kebijakan AI publik, dan metrik proses aktual tanpa telemetri sintetis.
              </p>
            </div>
            <button
              type="button"
              className="btn-secondary text-xs"
              onClick={() => setAttempt((value) => value + 1)}
            >
              <RefreshCw size={14} aria-hidden />
              <span>Periksa ulang</span>
            </button>
          </div>

          <div className="ms-tabs-row">
            <div className="ms-tabs" role="navigation" aria-label="Tampilan sistem">
              <Link href="/admin" className="ms-tab no-underline">
                Ringkasan Sistem
              </Link>
              <Link href="/admin/system" aria-current="page" className="ms-tab active no-underline">
                Monitoring Teknis
              </Link>
            </div>
          </div>
        </div>
      </header>

      {error && (
        <div className="state-box error" role="alert">
          <p className="m-0 text-sm font-medium">{error}</p>
        </div>
      )}

      {health ? (
        <div className="grid gap-4">
          <p role="status" className="m-0 text-xs text-[var(--text-muted)] tabular-nums">
            Terakhir diperiksa{" "}
            <time dateTime={health.checked_at}>{new Date(health.checked_at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })} WIB</time>
          </p>

          <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 m-0">
            <div className="kpi-card">
              <dt className="kpi-label-row text-xs text-[var(--text-muted)]">Backend API</dt>
              <dd className="mt-1">
                <span className={`status-pill ${health.backend === "reachable" ? "ok" : "danger"}`}>
                  {health.backend === "reachable" ? "Terjangkau" : "Tidak tersedia"}
                </span>
              </dd>
            </div>

            <div className="kpi-card">
              <dt className="kpi-label-row text-xs text-[var(--text-muted)]">Database</dt>
              <dd className="mt-1">
                <span className={`status-pill ${health.database === "reachable" ? "ok" : "danger"}`}>
                  {health.database === "reachable" ? "Terjangkau" : "Tidak tersedia"}
                </span>
              </dd>
            </div>

            <div className="kpi-card">
              <dt className="kpi-label-row text-xs text-[var(--text-muted)]">Kebijakan AI Publik</dt>
              <dd className="mt-1">
                <span className={`status-pill ${health.public_ai === "disabled" ? "info" : "neutral"}`}>
                  {health.public_ai === "disabled" ? "Dinonaktifkan" : "Lingkungan nonpublik"}
                </span>
              </dd>
            </div>

            <div className="kpi-card">
              <dt className="kpi-label-row text-xs text-[var(--text-muted)]">Pemantauan Worker</dt>
              <dd className="mt-1">
                <span className={`status-pill ${health.worker_monitoring === "active" ? "ok" : "neutral"}`}>
                  {health.worker_monitoring === "active" ? "Aktif memproses job" : "Tidak ada lease aktif"}
                </span>
              </dd>
            </div>

            <div className="kpi-card">
              <dt className="kpi-label-row text-xs text-[var(--text-muted)]">Pemantauan Provider AI</dt>
              <dd className="mt-1">
                <span className={`status-pill ${health.provider_monitoring === "not_configured" ? "neutral" : "ok"}`}>
                  {health.provider_monitoring === "not_configured" ? "Belum dikonfigurasi" : health.provider_monitoring}
                </span>
              </dd>
            </div>
          </dl>

          <section className="ms-sheet p-5 grid gap-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="m-0 text-sm font-bold text-[var(--text-primary)]">Backup Database</h2>
              <button
                type="button"
                className="btn-secondary text-xs"
                onClick={handleBackup}
                disabled={backingUp}
                aria-busy={backingUp}
              >
                {backingUp ? "Menjadwalkan…" : "Jalankan Backup"}
              </button>
            </div>
            {backupNotice && <p role="status" className="m-0 text-xs text-[var(--text-muted)]">{backupNotice}</p>}
            {backupError && <p role="alert" className="m-0 text-xs text-[var(--danger,#b3261e)]">{backupError}</p>}
            <p className="text-xs text-[var(--text-muted)] m-0">
              Backup berjalan sebagai job di antrean; hasil dan lokasi file tercatat pada detail job.
            </p>
          </section>

          {health.jobs && (
            <section className="ms-sheet p-5 grid gap-3">
              <h2 className="m-0 text-sm font-bold text-[var(--text-primary)]">Antrean Job &amp; Scheduler</h2>
              <dl className="grid gap-4 sm:grid-cols-4 m-0">
                {[
                  ["Menunggu", health.jobs.queued],
                  ["Berjalan", health.jobs.running],
                  ["Berhasil", health.jobs.succeeded],
                  ["Gagal", health.jobs.failed],
                  ["Lease aktif", health.jobs.active_leases],
                  ["Jadwal aktif", health.jobs.schedules_enabled],
                ].map(([label, value]) => (
                  <div key={String(label)}>
                    <dt className="text-xs text-[var(--text-muted)]">{label}</dt>
                    <dd className="text-base font-bold tabular-nums mt-0.5">{value ?? 0}</dd>
                  </div>
                ))}
              </dl>
              <p className="text-xs text-[var(--text-muted)] m-0">
                Scheduler terakhir: {health.jobs.scheduler_last_run ?? "belum pernah"} · Lease sampai {health.jobs.scheduler_lease_until ?? "tidak ada"}.
              </p>
            </section>
          )}

          {health.process_metrics && (
            <section className="ms-sheet p-5 grid gap-3">
              <h2 className="m-0 text-sm font-bold text-[var(--text-primary)]">Metrik Proses Backend</h2>
              <dl className="grid gap-4 sm:grid-cols-4 m-0">
                <div>
                  <dt className="text-xs text-[var(--text-muted)]">Waktu Aktif</dt>
                  <dd className="text-base font-bold tabular-nums mt-0.5">
                    {health.process_metrics.uptime_seconds.toLocaleString("id-ID")} detik
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-[var(--text-muted)]">Respons Dilayani</dt>
                  <dd className="text-base font-bold tabular-nums mt-0.5">
                    {health.process_metrics.requests.toLocaleString("id-ID")}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-[var(--text-muted)]">Error 5xx</dt>
                  <dd className="text-base font-bold tabular-nums mt-0.5">
                    {health.process_metrics.errors.toLocaleString("id-ID")}
                  </dd>
                </div>
                <div>
                  <dt className="text-xs text-[var(--text-muted)]">Rata-rata Respon</dt>
                  <dd className="text-base font-bold tabular-nums mt-0.5">
                    {health.process_metrics.mean_response_ms != null
                      ? `${health.process_metrics.mean_response_ms} ms`
                      : "—"}
                  </dd>
                </div>
              </dl>
            </section>
          )}
        </div>
      ) : (
        !error && (
          <div className="grid gap-4 sm:grid-cols-3" aria-busy="true">
            <p role="status" className="sr-only">Memeriksa kesehatan…</p>
            {[1, 2, 3].map((n) => (
              <div key={n} className="kpi-card">
                <div className="skeleton h-4 w-24" />
                <div className="skeleton h-6 w-28" />
              </div>
            ))}
          </div>
        )
      )}
    </main>
  );
}
