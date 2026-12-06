"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api, ApiError } from "../client";

type Overview = { users: number; active_accounts: number; workspaces: number; security_events: number };

export default function AdminOverview() {
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState("");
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
  if (error) return <main className="p-4"><p role="alert">{error}</p><Link href="/login">Masuk</Link></main>;
  if (!data) return <main className="p-4"><p role="status">Memuat administrasi…</p></main>;
  return (
    <main className="grid content-start gap-3 p-4">
      <h2>Overview</h2>
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div><dt>Pengguna</dt><dd>{data.users}</dd></div>
        <div><dt>Akun berstatus aktif</dt><dd>{data.active_accounts}</dd></div>
        <div><dt>Tenant usaha</dt><dd>{data.workspaces}</dd></div>
        <div><dt>Backend dan database</dt><dd>Terjangkau saat data dimuat</dd></div>
        <div><dt>Peristiwa keamanan tercatat</dt><dd>{data.security_events}</dd></div>
        <div><dt>Provider AI dan tingkat error</dt><dd>Not configured</dd></div>
      </dl>
    </main>
  );
}
