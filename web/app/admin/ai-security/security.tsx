"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api, ApiError } from "../../client";

type SecurityStatus = { public_ai: string; provider_monitoring: string; private_ai_policy: string };

export default function AISecurity() {
  const [status, setStatus] = useState<SecurityStatus | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    api<{ item: SecurityStatus }>("admin/system").then((response) => { if (active) setStatus(response.item); }).catch((failure) => {
      if (active) setError(failure instanceof ApiError && failure.status === 403 ? "Akses administrasi ditolak." : failure instanceof ApiError && failure.status === 401 ? "Masuk untuk mengakses administrasi." : "Status keamanan AI tidak tersedia.");
    });
    return () => { active = false; };
  }, []);
  return <main className="mx-auto grid max-w-5xl gap-3 p-4"><header className="flex items-center justify-between"><h1>Keamanan AI</h1></header>{error && <p role="alert">{error}</p>}{status ? <><dl className="grid gap-2 sm:grid-cols-2"><div className="rounded-md border p-3"><dt>AI publik</dt><dd>{status.public_ai === "disabled" ? "Dinonaktifkan" : "Lingkungan nonpublik"}</dd></div><div className="rounded-md border p-3"><dt>Pemantauan provider</dt><dd>Not configured</dd></div></dl><p>AI privat: {status.private_ai_policy === "suspended" ? "Ditunda sementara" : status.private_ai_policy === "configured" ? "Kebijakan akses dikonfigurasi" : "Not configured"}. <Link href="/admin/logs">Lihat log AI</Link></p><p className="text-sm">Keputusan hak akses AI per pengguna tersedia di <Link href="/admin/users">Pengguna dan Hak Akses</Link>. Aturan AI publik tetap berlaku.</p><p className="text-sm">Status ini tidak memeriksa kesehatan atau kredensial provider.</p></> : !error && <p role="status">Memuat status keamanan AI…</p>}</main>;
}
