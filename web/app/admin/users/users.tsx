"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError } from "../../client";

type User = { user_id: string; full_name: string; email_masked: string; status: string; global_role: string; workspace_count: number };
type Result = { items: User[]; total: number; limit: number; offset: number };

export default function UserList() {
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setResult(null); setError("");
    api<{ item: Result }>(`admin/users?q=${encodeURIComponent(query)}&limit=20&offset=${offset}`).then((response) => {
      if (active) setResult(response.item);
    }).catch((failure) => {
      if (active) setError(failure instanceof ApiError && failure.status === 403 ? "Akses administrasi ditolak." : failure instanceof ApiError && failure.status === 401 ? "Masuk untuk mengakses administrasi." : "Daftar pengguna tidak tersedia.");
    });
    return () => { active = false; };
  }, [query, offset]);
  function search(event: FormEvent) { event.preventDefault(); setOffset(0); setQuery(draft.trim()); }
  if (error) return <main className="p-4"><p role="alert">{error}</p><Link href="/login">Masuk</Link></main>;
  return <main className="mx-auto grid max-w-5xl gap-3 p-4"><header className="flex items-center justify-between"><h1>Pengguna dan Hak Akses</h1><Link href="/admin">Overview</Link></header><form onSubmit={search} className="flex gap-2"><label>Cari nama atau ID <input value={draft} maxLength={120} onChange={(event) => setDraft(event.target.value)} /></label><button type="submit">Cari</button></form>{result ? <><p role="status">{result.total} pengguna</p><div className="overflow-x-auto"><table><thead><tr><th>Nama</th><th>Email tersamar</th><th>Role</th><th>Status</th><th>Workspace</th></tr></thead><tbody>{result.items.map((user) => <tr key={user.user_id}><td>{user.full_name}<br /><small>{user.user_id}</small></td><td>{user.email_masked}</td><td>{user.global_role}</td><td>{user.status}</td><td>{user.workspace_count}</td></tr>)}</tbody></table></div><div className="flex gap-2"><button type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 20))}>Sebelumnya</button><button type="button" disabled={offset + 20 >= result.total} onClick={() => setOffset(offset + 20)}>Berikutnya</button></div></> : <p role="status">Memuat pengguna…</p>}</main>;
}
