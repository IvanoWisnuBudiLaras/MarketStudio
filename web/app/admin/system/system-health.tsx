"use client";

import { useEffect, useState } from "react";
import { api, ApiError } from "../../client";

type Health = { backend: string; database: string; checked_at: string; worker_monitoring: string; provider_monitoring: string; public_ai: string; process_metrics?: { uptime_seconds: number; requests: number; errors: number; mean_response_ms: number | null } };

export default function SystemHealth() {
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setHealth(null); setError("");
    api<{ item: Health }>("admin/system").then((result) => { if (active) setHealth(result.item); }).catch((failure) => {
      if (active) setError(failure instanceof ApiError && failure.status === 403 ? "Akses administrasi ditolak." : failure instanceof ApiError && failure.status === 401 ? "Masuk untuk mengakses administrasi." : "Pemeriksaan kesehatan gagal atau tidak tersedia.");
    });
    return () => { active = false; };
  }, [attempt]);
  return <main className="mx-auto grid max-w-5xl gap-3 p-4"><header className="flex items-center justify-between"><h1>Kesehatan Sistem</h1></header>{error && <p role="alert">{error}</p>}{health ? <><p role="status">Diperiksa: {health.checked_at}</p><dl className="grid gap-2 sm:grid-cols-2"><div className="rounded-md border p-3"><dt>Backend</dt><dd>{health.backend === "reachable" ? "Terjangkau" : "Tidak tersedia"}</dd></div><div className="rounded-md border p-3"><dt>Database</dt><dd>{health.database === "reachable" ? "Terjangkau" : "Tidak tersedia"}</dd></div><div className="rounded-md border p-3"><dt>Pemantauan worker</dt><dd>Not configured</dd></div><div className="rounded-md border p-3"><dt>Pemantauan provider AI</dt><dd>Not configured</dd></div><div className="rounded-md border p-3"><dt>AI publik</dt><dd>{health.public_ai === "disabled" ? "Dinonaktifkan" : "Lingkungan nonpublik"}</dd></div></dl>{health.process_metrics && <p className="text-sm">Proses backend: aktif {health.process_metrics.uptime_seconds} detik · {health.process_metrics.requests} respons · {health.process_metrics.errors} error 5xx · rata-rata {health.process_metrics.mean_response_ms ?? "—"} ms sampai header respons.</p>}</> : !error && <p role="status">Memeriksa kesehatan…</p>}<button type="button" onClick={() => setAttempt((value) => value + 1)}>Periksa ulang</button></main>;
}
