"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { ArrowRight, Bot, Building2, FileText, ShieldCheck, Users } from "lucide-react";
import { api, ApiError } from "../client";

type Overview = {
  users: number;
  active_accounts: number;
  workspaces: number;
  security_events: number;
};
type AiSummary = {
  message?: { configured?: boolean; model?: string };
  generative?: { configured?: boolean; model?: string };
};

export default function AdminOverview() {
  const [data, setData] = useState<Overview | null>(null);
  const [aiSummary, setAiSummary] = useState<AiSummary | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([
      api<{ item: Overview }>("admin/overview"),
      api<{ item: AiSummary }>("admin/ai-config").catch(() => null),
    ])
      .then(([response, aiRes]) => {
        if (active) {
          setData(response.item);
          if (aiRes) setAiSummary(aiRes.item);
        }
      })
      .catch((failure) => {
        if (!active) return;
        setError(
          failure instanceof ApiError && failure.status === 401
            ? "Masuk untuk mengakses administrasi."
            : failure instanceof ApiError && failure.status === 403
              ? "Akses administrasi ditolak."
              : "Data administrasi tidak tersedia.",
        );
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <main className="grid content-start gap-5">
      <header className="ms-header-band">
        <div className="ms-header-inner">
          <div className="ms-title-row">
            <div>
              <h1 className="m-0">Ringkasan Sistem</h1>
              <p className="text-sm text-[var(--text-muted)] m-0 mt-1">
                Gambaran administratif akun terdaftar, usaha aktif, peristiwa keamanan, dan kesiapan layanan AI.
              </p>
            </div>
          </div>

          <div className="ms-tabs-row">
            <div className="ms-tabs" role="navigation" aria-label="Tampilan sistem">
              <Link href="/admin" aria-current="page" className="ms-tab active no-underline">
                Ringkasan Sistem
              </Link>
              <Link href="/admin/system" className="ms-tab no-underline">
                Monitoring Teknis
              </Link>
            </div>
          </div>
        </div>
      </header>

      {error ? (
        <div className="state-box error" role="alert">
          <p className="text-sm font-medium m-0">{error}</p>
          <Link href="/login" className="btn-secondary text-xs no-underline">
            Masuk
          </Link>
        </div>
      ) : !data ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">
          <p role="status" className="sr-only">Memuat administrasi…</p>
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div key={n} className="kpi-card">
              <div className="skeleton h-4 w-28" />
              <div className="skeleton h-7 w-20" />
            </div>
          ))}
        </div>
      ) : (
        <>
          <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 m-0 items-stretch">
            <div className="kpi-card">
              <dt className="kpi-label-row text-xs text-[var(--text-muted)]">Pengguna Terdaftar</dt>
              <dd className="kpi-value tabular-nums">{data.users.toLocaleString("id-ID")}</dd>
            </div>
            <div className="kpi-card">
              <dt className="kpi-label-row text-xs text-[var(--text-muted)]">Akun Berstatus Aktif</dt>
              <dd className="kpi-value tabular-nums">{data.active_accounts.toLocaleString("id-ID")}</dd>
            </div>
            <div className="kpi-card">
              <dt className="kpi-label-row text-xs text-[var(--text-muted)]">Usaha Terdaftar</dt>
              <dd className="kpi-value tabular-nums">{data.workspaces.toLocaleString("id-ID")}</dd>
            </div>
            <div className="kpi-card">
              <dt className="kpi-label-row text-xs text-[var(--text-muted)]">Backend &amp; Database</dt>
              <dd className="mt-1">
                <span className="status-pill ok">Terjangkau saat data dimuat</span>
              </dd>
            </div>
            <div className="kpi-card">
              <dt className="kpi-label-row text-xs text-[var(--text-muted)]">Peristiwa Keamanan Tercatat</dt>
              <dd className="kpi-value tabular-nums">{data.security_events.toLocaleString("id-ID")}</dd>
            </div>
            <div className="kpi-card">
              <dt className="kpi-label-row text-xs text-[var(--text-muted)]">Provider AI</dt>
              <dd className="text-sm font-semibold text-[var(--text-primary)] mt-1">
                {aiSummary ? (
                  <div className="flex flex-wrap gap-1.5">
                    <span className={`status-pill ${aiSummary.message?.configured ? "ok" : "neutral"}`}>
                      Chat: {aiSummary.message?.configured ? "Dikonfigurasi" : "Belum"}
                    </span>
                    <span className={`status-pill ${aiSummary.generative?.configured ? "ok" : "neutral"}`}>
                      Gambar: {aiSummary.generative?.configured ? "Dikonfigurasi" : "Belum"}
                    </span>
                  </div>
                ) : (
                  <span className="status-pill neutral">Belum dikonfigurasi</span>
                )}
              </dd>
            </div>
          </dl>

          <section className="ms-sheet p-5 grid gap-3">
            <h2 className="m-0 text-sm font-bold text-[var(--text-primary)]">Tindakan Administratif Cepat</h2>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {[
                { href: "/admin/users", label: "Kelola Pengguna & Demo", icon: Users, desc: "Cari akun, tinjau izin, atau atur slot demo privat." },
                { href: "/admin/permissions", label: "Manajer Hak Akses", icon: ShieldCheck, desc: "Terapkan template preset atau ubah izin secara massal." },
                { href: "/admin/workspaces", label: "Daftar Usaha", icon: Building2, desc: "Periksa usaha terdaftar dan keanggotaan aktif." },
                { href: "/admin/settings", label: "Provider AI & Runtime", icon: Bot, desc: "Atur endpoint provider AI, uji token, dan flag sistem." },
              ].map(({ href, label, icon: Icon, desc }) => (
                <Link
                  key={href}
                  href={href}
                  className="p-3.5 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] hover:border-[var(--primary)] transition-colors no-underline grid gap-1.5 content-start"
                >
                  <div className="flex items-center justify-between gap-2 text-[var(--primary)]">
                    <Icon size={17} aria-hidden />
                    <ArrowRight size={14} aria-hidden />
                  </div>
                  <strong className="text-xs font-bold text-[var(--text-primary)]">{label}</strong>
                  <span className="text-[11px] text-[var(--text-muted)] leading-relaxed">{desc}</span>
                </Link>
              ))}
            </div>
            <div className="pt-1">
              <Link href="/admin/logs" className="ms-row-action-link inline-flex items-center gap-1.5 no-underline">
                <FileText size={13} aria-hidden /> Lihat Aktivitas &amp; Jejak Audit Terbaru &rarr;
              </Link>
            </div>
          </section>
        </>
      )}
    </main>
  );
}
