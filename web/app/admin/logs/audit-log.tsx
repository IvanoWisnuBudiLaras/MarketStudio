"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError } from "../../client";

type AuditEvent = { event_id: string; workspace_id: string; actor: string; action: string; entity_type: string; entity_id: string; created_at: string; ai_event?: { request_id: string; outcome: string; operation: string; classification?: string; severity?: string; latency_ms?: number; model?: string; reported_tokens?: number; rejected_tools?: number; suspected?: string[] }; setting_change?: { key: string; previous: boolean; enabled: boolean; reason: string; request_id: string }; entitlement_change?: { feature: string; previous: boolean | null; enabled: boolean; request_id: string | null } };
type Result = { items: AuditEvent[]; total: number; limit: number; offset: number };

export default function AuditLog() {
  const [user, setUser] = useState("");
  const [workspace, setWorkspace] = useState("");
  const [targetUser, setTargetUser] = useState("");
  const [action, setAction] = useState("");
  const [requestId, setRequestId] = useState("");
  const [category, setCategory] = useState("");
  const [severity, setSeverity] = useState("");
  const [outcome, setOutcome] = useState("");
  const [fromTime, setFromTime] = useState("");
  const [toTime, setToTime] = useState("");
  const [filters, setFilters] = useState({ user: "", workspace: "", action: "", request_id: "", target_user: "", category: "", severity: "", outcome: "", from_time: "", to_time: "" });
  const [offset, setOffset] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setResult(null); setError("");
    const params = new URLSearchParams({ ...filters, limit: "20", offset: String(offset) });
    api<{ item: Result }>(`admin/audit?${params}`).then((response) => { if (active) setResult(response.item); }).catch((failure) => {
      if (active) setError(failure instanceof ApiError && failure.status === 403 ? "Akses administrasi ditolak." : failure instanceof ApiError && failure.status === 401 ? "Masuk untuk mengakses administrasi." : "Audit tidak dapat dimuat.");
    });
    return () => { active = false; };
  }, [filters, offset]);
  function search(event: FormEvent) { event.preventDefault(); setOffset(0); setFilters({ user: user.trim(), workspace: workspace.trim(), action: action.trim(), request_id: requestId.trim(), category, severity, outcome: outcome.trim(), target_user: targetUser.trim(), from_time: fromTime ? new Date(fromTime).toISOString() : "", to_time: toTime ? new Date(toTime).toISOString() : "" }); }
  if (error) return <main className="p-4"><p role="alert">{error}</p><Link href="/login">Masuk</Link></main>;
  return <main className="mx-auto grid max-w-5xl gap-3 p-4"><header className="flex items-center justify-between"><h1>Log Center</h1></header><p>Peristiwa sistem meliputi perubahan konfigurasi. Log worker: Not configured.</p><form onSubmit={search} className="flex flex-wrap gap-2"><label>ID pelaku<input value={user} maxLength={120} onChange={(event) => setUser(event.target.value)} /></label><label>ID target pengguna<input value={targetUser} maxLength={120} onChange={(event) => setTargetUser(event.target.value)} /></label><label>ID workspace<input value={workspace} maxLength={120} onChange={(event) => setWorkspace(event.target.value)} /></label><label>Kategori<select value={category} onChange={(event) => setCategory(event.target.value)}><option value="">Semua audit</option><option value="security">Keamanan dan autentikasi</option><option value="ai">AI tercatat</option><option value="activity">Aktivitas pengguna</option><option value="system">Sistem</option><option value="audit">Perubahan izin dan pengaturan</option></select></label><label>Severity<select value={severity} onChange={(event) => setSeverity(event.target.value)}><option value="">Semua</option><option value="info">Info</option><option value="warning">Peringatan</option></select></label><label>Status AI<input value={outcome} maxLength={120} onChange={(event) => setOutcome(event.target.value)} /></label><label>Request ID<input value={requestId} maxLength={120} onChange={(event) => setRequestId(event.target.value)} /></label><label>Aksi<input value={action} maxLength={120} onChange={(event) => setAction(event.target.value)} /></label><label>Mulai<input type="datetime-local" value={fromTime} onChange={(event) => setFromTime(event.target.value)} /></label><label>Sampai<input type="datetime-local" value={toTime} onChange={(event) => setToTime(event.target.value)} /></label><button type="submit">Filter</button></form><p className="text-xs">Waktu menggunakan zona perangkat. Request ID tersedia untuk perubahan izin, pengaturan, dan permintaan AI privat.</p>{result ? <><p role="status">{result.total} peristiwa audit</p><div className="overflow-x-auto"><table><thead><tr><th>Waktu</th><th>Pelaku</th><th>Workspace</th><th>Aksi</th><th>Objek</th></tr></thead><tbody>{result.items.map((event) => <tr key={event.event_id}><td>{event.created_at}</td><td>{event.actor}</td><td>{event.workspace_id}</td><td>{event.action}</td><td>{event.entity_type}: {event.entity_id}{event.ai_event && <p>{event.ai_event.operation} · {event.ai_event.outcome} · {event.ai_event.classification}{event.ai_event.latency_ms != null && ` · ${event.ai_event.latency_ms} ms`}{event.ai_event.model && ` · ${event.ai_event.model}`}{event.ai_event.reported_tokens != null && ` · ${event.ai_event.reported_tokens} token dilaporkan`}{!!event.ai_event.rejected_tools && ` · ${event.ai_event.rejected_tools} tool gagal atau ditolak`}{!!event.ai_event.suspected?.length && ` · dugaan: ${event.ai_event.suspected.join(", ")}`}</p>}{event.setting_change && <details><summary>Detail perubahan pengaturan</summary><p>{event.setting_change.key} · {event.setting_change.previous ? "Aktif" : "Nonaktif"} menjadi {event.setting_change.enabled ? "aktif" : "nonaktif"}</p><p>{event.setting_change.reason} · {event.setting_change.request_id}</p></details>}{event.entitlement_change && <details><summary>Detail perubahan izin</summary><dl><dt>Fitur</dt><dd>{event.entitlement_change.feature}</dd><dt>Sebelumnya</dt><dd>{event.entitlement_change.previous === null ? "Tidak disetel" : event.entitlement_change.previous ? "Diizinkan" : "Ditolak"}</dd><dt>Sekarang</dt><dd>{event.entitlement_change.enabled ? "Diizinkan" : "Ditolak"}</dd><dt>Request ID</dt><dd>{event.entitlement_change.request_id ?? "Tidak tersedia"}</dd></dl></details>}</td></tr>)}</tbody></table></div><div className="flex gap-2"><button type="button" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 20))}>Sebelumnya</button><button type="button" disabled={offset + 20 >= result.total} onClick={() => setOffset(offset + 20)}>Berikutnya</button></div></> : <p role="status">Memuat audit…</p>}</main>;
}
