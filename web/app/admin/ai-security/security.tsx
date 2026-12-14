"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { FileText, ShieldAlert, Users } from "lucide-react";
import { api, ApiError } from "../../client";

type SecurityStatus = { public_ai: string; provider_monitoring: string; private_ai_policy: string };

export default function AISecurity() {
  const [status, setStatus] = useState<SecurityStatus | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    api<{ item: SecurityStatus }>("admin/system")
      .then((response) => {
        if (active) setStatus(response.item);
      })
      .catch((failure) => {
        if (active) {
          setError(
            failure instanceof ApiError && failure.status === 403
              ? "Akses administrasi ditolak."
              : failure instanceof ApiError && failure.status === 401
                ? "Masuk untuk mengakses administrasi."
                : "Status keamanan AI tidak tersedia.",
          );
        }
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <main className="grid content-start gap-5">
      <header className="ms-header-band">
        <div className="ms-header-inner pb-4">
          <div className="ms-title-row">
            <div>
              <h1 className="m-0">Keamanan &amp; Kebijakan AI</h1>
              <p className="text-sm text-[var(--text-muted)] m-0 mt-1">
                Status kebijakan AI publik/privat, pemantauan provider, dan tautan peninjauan izin serta audit AI.
              </p>
            </div>
          </div>
        </div>
      </header>

      {error && (
        <div className="state-box error" role="alert">
          <p className="m-0 text-sm font-medium">{error}</p>
        </div>
      )}

      {status ? (
        <div className="grid gap-4">
          <dl className="grid gap-4 sm:grid-cols-3 m-0">
            <div className="kpi-card">
              <dt className="kpi-label-row text-xs text-[var(--text-muted)]">Kebijakan AI Publik</dt>
              <dd className="mt-1">
                <span className={`status-pill ${status.public_ai === "disabled" ? "info" : "neutral"}`}>
                  {status.public_ai === "disabled" ? "Dinonaktifkan" : "Lingkungan nonpublik"}
                </span>
              </dd>
            </div>
            <div className="kpi-card">
              <dt className="kpi-label-row text-xs text-[var(--text-muted)]">Pemantauan Provider</dt>
              <dd className="mt-1">
                <span className="status-pill neutral">Belum dikonfigurasi</span>
              </dd>
            </div>
            <div className="kpi-card">
              <dt className="kpi-label-row text-xs text-[var(--text-muted)]">AI Privat</dt>
              <dd className="mt-1">
                <span className={`status-pill ${status.private_ai_policy === "configured" ? "ok" : "warn"}`}>
                  {status.private_ai_policy === "suspended"
                    ? "Ditunda sementara"
                    : status.private_ai_policy === "configured"
                      ? "Kebijakan akses dikonfigurasi"
                      : "Belum dikonfigurasi"}
                </span>
              </dd>
            </div>
          </dl>

          <section className="ms-sheet p-5 grid gap-3">
            <div className="flex items-center gap-2">
              <ShieldAlert size={16} className="text-[var(--primary)]" aria-hidden />
              <h2 className="m-0 text-sm font-bold">Ringkasan Tata Kelola</h2>
            </div>
            <p className="m-0 text-xs text-[var(--text-secondary)] leading-relaxed">
              Status di atas mencerminkan kebijakan aktif server dan tidak menguji kredensial provider eksternal secara otomatis. Aturan pembatasan AI publik tetap berlaku untuk seluruh akun.
            </p>
            <div className="flex flex-wrap gap-2 pt-1">
              <Link href="/admin/logs" className="btn-secondary text-xs no-underline">
                <FileText size={14} aria-hidden /> Lihat Log AI
              </Link>
              <Link href="/admin/users" className="btn-secondary text-xs no-underline">
                <Users size={14} aria-hidden /> Kelola Hak Akses Pengguna
              </Link>
            </div>
          </section>
        </div>
      ) : (
        !error && (
          <div className="grid gap-4 sm:grid-cols-3" aria-busy="true">
            <p role="status" className="sr-only">Memuat status keamanan AI…</p>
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
