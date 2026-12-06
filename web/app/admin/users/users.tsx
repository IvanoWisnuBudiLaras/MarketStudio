"use client";

import Link from "next/link";
import DemoAccounts from "./demo-accounts";
import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError } from "../../client";

type User = { user_id: string; full_name: string; email_masked: string; status: string; global_role: string; workspace_count: number };
type Result = { items: User[]; total: number; limit: number; offset: number };

function EntitlementEditor({ user, onClose }: { user: User; onClose: () => void }) {
  const [items, setItems] = useState<{ feature: string; enabled: boolean | null }[] | null>(null);
  const [memberships, setMemberships] = useState<{ workspace_id: string; name: string; business_type: string; role: string }[]>([]);
  const [feature, setFeature] = useState("ai.chat");
  const [enabled, setEnabled] = useState("false");
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    setItems(null); setError("");
    api<{ item: { items: { feature: string; enabled: boolean | null }[]; memberships: { workspace_id: string; name: string; business_type: string; role: string }[] } }>(`admin/users/${encodeURIComponent(user.user_id)}/entitlements`).then((response) => { if (active) { setItems(response.item.items); setMemberships(response.item.memberships); } }).catch(() => { if (active) setError("Hak akses tidak dapat dimuat."); });
    return () => { active = false; };
  }, [user.user_id, revision]);
  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      await api(`admin/users/${encodeURIComponent(user.user_id)}/entitlements`, "", { feature, enabled: enabled === "true", reason }, undefined, "PUT");
      setReason(""); setNotice("Hak akses disimpan dan dicatat dalam audit."); setRevision((value) => value + 1);
    } catch { setError("Hak akses gagal disimpan. Periksa alasan dan coba lagi."); }
    finally { setBusy(false); }
  }
  return <section aria-label={`Hak akses ${user.full_name}`} className="grid gap-2 rounded-md border border-[var(--border)] p-3"><div className="flex justify-between gap-2"><h2>Hak akses: {user.full_name}</h2><button type="button" onClick={onClose}>Tutup</button></div><h3>Workspace aktif</h3>{items && (memberships.length ? <ul>{memberships.map((membership) => <li key={membership.workspace_id}>{membership.name} ({membership.workspace_id}) — {membership.business_type}, {membership.role}</li>)}</ul> : <p>Tidak ada workspace aktif.</p>)}<p className="text-xs">Hak yang tidak disetel ditolak; aturan AI publik tetap berlaku.</p>{items ? <ul>{items.map((item) => <li key={item.feature}>{item.feature}: {item.enabled === null ? "Tidak disetel" : item.enabled ? "Diizinkan" : "Ditolak"}</li>)}</ul> : <p role="status">Memuat hak akses…</p>}{error && <p role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}<form onSubmit={save} className="grid gap-2"><label>Fitur<select value={feature} onChange={(event) => setFeature(event.target.value)}>{(items ?? []).map((item) => <option key={item.feature} value={item.feature}>{item.feature}</option>)}</select></label><label>Keputusan<select value={enabled} onChange={(event) => setEnabled(event.target.value)}><option value="false">Tolak</option><option value="true">Izinkan</option></select></label><label>Alasan<input value={reason} onChange={(event) => setReason(event.target.value)} required maxLength={500} /></label><button type="submit" disabled={busy || !items || !reason.trim()}>{busy ? "Menyimpan…" : "Simpan hak akses"}</button></form></section>;
}

export default function UserList() {
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [statusDraft, setStatusDraft] = useState("");
  const [roleDraft, setRoleDraft] = useState("");
  const [status, setStatus] = useState("");
  const [role, setRole] = useState("");
  const [offset, setOffset] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<User | null>(null);
  useEffect(() => {
    let active = true;
    setResult(null); setError("");
    api<{ item: Result }>(`admin/users?q=${encodeURIComponent(query)}&status=${encodeURIComponent(status)}&global_role=${encodeURIComponent(role)}&limit=20&offset=${offset}`).then((response) => {
      if (active) setResult(response.item);
    }).catch((failure) => {
      if (active) setError(failure instanceof ApiError && failure.status === 403 ? "Akses administrasi ditolak." : failure instanceof ApiError && failure.status === 401 ? "Masuk untuk mengakses administrasi." : "Daftar pengguna tidak tersedia.");
    });
    return () => { active = false; };
  }, [query, offset, status, role]);
  function search(event: FormEvent) { event.preventDefault(); setOffset(0); setQuery(draft.trim()); setStatus(statusDraft); setRole(roleDraft); }
  if (error) return <main className="p-4"><p role="alert">{error}</p><Link href="/login">Masuk</Link></main>;
  return <main className="mx-auto grid max-w-5xl gap-3 p-4"><header className="flex items-center justify-between"><h1>Pengguna dan Hak Akses</h1></header><form onSubmit={search} className="flex gap-2"><label>Cari nama atau ID <input value={draft} maxLength={120} onChange={(event) => setDraft(event.target.value)} /></label><label>Status<select value={statusDraft} onChange={(event) => setStatusDraft(event.target.value)}><option value="">Semua</option><option value="active">Aktif</option><option value="suspended">Ditangguhkan</option></select></label><label>Role<select value={roleDraft} onChange={(event) => setRoleDraft(event.target.value)}><option value="">Semua</option><option value="USER">User</option><option value="SUPER_ADMIN">Super Admin</option></select></label><button type="submit">Cari</button></form>{result ? <><p role="status">{result.total} pengguna</p><div className="overflow-x-auto"><table><thead><tr><th>Nama</th><th>Email tersamar</th><th>Role</th><th>Status</th><th>Workspace</th><th>Aksi</th></tr></thead><tbody>{result.items.map((user) => <tr key={user.user_id}><td>{user.full_name}<br /><small>{user.user_id}</small></td><td>{user.email_masked}</td><td>{user.global_role}</td><td>{user.status}</td><td>{user.workspace_count}</td><td><button type="button" onClick={() => setSelected(user)}>Hak akses {user.full_name}</button></td></tr>)}</tbody></table></div><div className="flex gap-2"><button type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 20))}>Sebelumnya</button><button type="button" disabled={offset + 20 >= result.total} onClick={() => setOffset(offset + 20)}>Berikutnya</button></div></> : <p role="status">Memuat pengguna…</p>}{selected && <EntitlementEditor key={selected.user_id} user={selected} onClose={() => setSelected(null)} />}<DemoAccounts /></main>;
}
