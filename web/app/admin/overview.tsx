"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api, ApiError } from "../client";

type Overview = { users: number; active_accounts: number; workspaces: number };

export default function AdminOverview() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState("");
  const [logoutError, setLogoutError] = useState("");
  useEffect(() => {
    let active = true;
    api<{ item: Overview }>("admin/overview").then((response) => {
      if (active) setData(response.item);
    }).catch((failure) => {
      if (!active) return;
      setError(failure instanceof ApiError && failure.status === 401 ? "Masuk untuk mengakses administrasi." : failure instanceof ApiError && failure.status === 403 ? "Akses administrasi ditolak." : "Data administrasi tidak tersedia.");
    });
    return () => { active = false; };
  }, []);
  async function logout() {
    try {
      await api("auth/logout", "", {});
      window.location.replace("/login");
    } catch {
      setLogoutError("Gagal keluar. Coba lagi.");
    }
  }
  if (error) return <main className="p-4"><p role="alert">{error}</p><Link href="/login">Masuk</Link></main>;
  if (!data) return <main className="p-4"><p role="status">Memuat administrasi…</p></main>;
  return <main className="min-h-dvh bg-[var(--canvas)] text-[var(--text-primary)]"><div className="mx-auto max-w-5xl p-4"><header className="flex flex-wrap items-center justify-between gap-3"><h1 className="text-xl">MarketStudio Administration</h1><nav aria-label="Navigasi administrasi" className="flex flex-wrap items-center gap-3"><Link href="/admin/users">Pengguna</Link><Link href="/admin/workspaces">Tenant</Link><Link href="/admin/system">Kesehatan</Link><Link href="/admin/ai-security">Keamanan AI</Link><Link href="/admin/logs">Log Center</Link><Link href="/admin/settings">Pengaturan Sistem</Link><Link href="/app">Ruang kerja</Link><button type="button" onClick={logout}>Keluar</button></nav></header>{logoutError && <p role="alert">{logoutError}</p>}<section aria-labelledby="admin-overview"><h2 id="admin-overview">Overview</h2><dl className="grid gap-3 sm:grid-cols-3"><div className="rounded-md border border-[var(--border)] p-3"><dt>Pengguna</dt><dd>{data.users}</dd></div><div className="rounded-md border border-[var(--border)] p-3"><dt>Akun aktif</dt><dd>{data.active_accounts}</dd></div><div className="rounded-md border border-[var(--border)] p-3"><dt>Workspace</dt><dd>{data.workspaces}</dd></div></dl><p className="text-sm text-[var(--text-muted)]">Akun aktif adalah akun yang statusnya aktif; ini bukan ukuran aktivitas login.</p><p className="text-sm">Kesehatan layanan dan telemetry: Not configured.</p></section></div></main>;
}
