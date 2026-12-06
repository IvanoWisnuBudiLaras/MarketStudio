"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError } from "../../client";

type Workspace = { workspace_id: string; name: string; business_type: string; owner_id: string | null; member_count: number; created_at: string };
type Result = { items: Workspace[]; total: number; limit: number; offset: number };

type Member = { actor_id: string; full_name: string | null; role: string; status: string | null };

function WorkspaceMembers({ workspace, onClose }: { workspace: Workspace; onClose: () => void }) {
  const [result, setResult] = useState<{ items: Member[]; total: number } | null>(null);
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    setResult(null);
    setError(false);
    api<{ item: { items: Member[]; total: number } }>(`admin/workspaces/${encodeURIComponent(workspace.workspace_id)}/members?offset=${offset}`)
      .then((response) => { if (active) setResult(response.item); })
      .catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, [workspace.workspace_id, offset]);

  return (
    <section aria-label={`Anggota ${workspace.name}`} className="rounded-md border border-[var(--border)] p-3">
      <h2>Anggota {workspace.name}</h2>
      <button type="button" onClick={onClose}>Tutup</button>
      {error ? <p role="alert">Anggota tidak dapat dimuat.</p> : result ? (
        <>
          <p role="status">{result.total} anggota</p>
          <ul>{result.items.map((member) => (
            <li key={member.actor_id}>{member.full_name ?? member.actor_id} · {member.role} · {member.status ?? "Status akun tidak tersedia"}</li>
          ))}</ul>
          <button type="button" disabled={offset === 0} onClick={() => setOffset(offset - 20)}>Sebelumnya</button>
          <button type="button" disabled={offset + 20 >= result.total} onClick={() => setOffset(offset + 20)}>Berikutnya</button>
        </>
      ) : <p role="status">Memuat anggota…</p>}
    </section>
  );
}

export default function WorkspaceList() {
  const [selected, setSelected] = useState<Workspace | null>(null);
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setResult(null); setError("");
    api<{ item: Result }>(`admin/workspaces?q=${encodeURIComponent(query)}&limit=20&offset=${offset}`).then((response) => { if (active) setResult(response.item); }).catch((failure) => {
      if (active) setError(failure instanceof ApiError && failure.status === 403 ? "Akses administrasi ditolak." : failure instanceof ApiError && failure.status === 401 ? "Masuk untuk mengakses administrasi." : "Daftar tenant tidak tersedia.");
    });
    return () => { active = false; };
  }, [query, offset]);
  function search(event: FormEvent) { event.preventDefault(); setOffset(0); setQuery(draft.trim()); }
  if (error) return <main className="p-4"><p role="alert">{error}</p><Link href="/login">Masuk</Link></main>;
  return <main className="mx-auto grid max-w-5xl gap-3 p-4"><header className="flex items-center justify-between"><h1>Tenant</h1></header><form onSubmit={search} className="flex gap-2"><label>Cari nama atau ID <input value={draft} maxLength={120} onChange={(event) => setDraft(event.target.value)} /></label><button type="submit">Cari</button></form>{result ? <><p role="status">{result.total} workspace</p><div className="overflow-x-auto"><table><thead><tr><th>Workspace</th><th>Jenis usaha</th><th>Salah satu pemilik</th><th>Anggota aktif</th><th>Dibuat</th><th>Relasi</th></tr></thead><tbody>{result.items.map((item) => <tr key={item.workspace_id}><td>{item.name}<br /><small>{item.workspace_id}</small></td><td>{item.business_type}</td><td>{item.owner_id ?? "Tidak tersedia"}</td><td>{item.member_count}</td><td>{item.created_at}</td><td><button type="button" onClick={() => setSelected(item)}>Anggota {item.name}</button></td></tr>)}</tbody></table></div><div className="flex gap-2"><button type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 20))}>Sebelumnya</button><button type="button" disabled={offset + 20 >= result.total} onClick={() => setOffset(offset + 20)}>Berikutnya</button></div></> : <p role="status">Memuat tenant…</p>}{selected && <WorkspaceMembers key={selected.workspace_id} workspace={selected} onClose={() => setSelected(null)} />}</main>;
}
