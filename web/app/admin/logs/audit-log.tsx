"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { Eye, X } from "lucide-react";
import { api, ApiError } from "../../client";

type AuditEvent = {
  event_id: string;
  workspace_id: string;
  actor: string;
  action: string;
  entity_type: string;
  entity_id: string;
  created_at: string;
  ai_event?: {
    request_id: string;
    outcome: string;
    operation: string;
    classification?: string;
    severity?: string;
    latency_ms?: number;
    model?: string;
    reported_tokens?: number;
    rejected_tools?: number;
    suspected?: string[];
  };
  setting_change?: {
    key: string;
    previous: boolean;
    enabled: boolean;
    reason: string;
    request_id: string;
  };
  entitlement_change?: {
    feature: string;
    previous: boolean | null;
    enabled: boolean;
    request_id: string | null;
  };
};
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
  const [filters, setFilters] = useState({
    user: "",
    workspace: "",
    action: "",
    request_id: "",
    target_user: "",
    category: "",
    severity: "",
    outcome: "",
    from_time: "",
    to_time: "",
  });
  const [offset, setOffset] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const [selectedEvent, setSelectedEvent] = useState<AuditEvent | null>(null);

  useEffect(() => {
    let active = true;
    setResult(null);
    setError("");
    const params = new URLSearchParams({ ...filters, limit: "20", offset: String(offset) });
    api<{ item: Result }>(`admin/audit?${params}`)
      .then((response) => {
        if (active) setResult(response.item);
      })
      .catch((failure) => {
        if (active) {
          setError(
            failure instanceof ApiError && failure.status === 403
              ? "Akses administrasi ditolak."
              : failure instanceof ApiError && failure.status === 401
                ? "Masuk untuk mengakses administrasi."
                : "Audit tidak dapat dimuat.",
          );
        }
      });
    return () => {
      active = false;
    };
  }, [filters, offset]);

  useEffect(() => {
    if (!selectedEvent) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelectedEvent(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedEvent]);

  function search(event: FormEvent) {
    event.preventDefault();
    setOffset(0);
    setFilters({
      user: user.trim(),
      workspace: workspace.trim(),
      action: action.trim(),
      request_id: requestId.trim(),
      category,
      severity,
      outcome: outcome.trim(),
      target_user: targetUser.trim(),
      from_time: fromTime ? new Date(fromTime).toISOString() : "",
      to_time: toTime ? new Date(toTime).toISOString() : "",
    });
  }

  if (error) {
    return (
      <main className="grid gap-3">
        <div className="state-box error" role="alert">
          <p className="m-0 text-sm font-medium">{error}</p>
          <Link href="/login" className="btn-secondary text-xs no-underline">
            Masuk
          </Link>
        </div>
      </main>
    );
  }

  return (
    <main className="grid content-start gap-5">
      <header className="ms-header-band">
        <div className="ms-header-inner pb-4">
          <div className="ms-title-row">
            <div>
              <h1 className="m-0">Aktivitas &amp; Audit</h1>
              <p className="text-sm text-[var(--text-muted)] m-0 mt-1">
                Telusuri perubahan konfigurasi, izin pengguna, autentikasi, dan permintaan AI berdasarkan waktu, pelaku, dan request ID. Log worker: Belum dikonfigurasi.
              </p>
            </div>
          </div>
        </div>
      </header>

      <form onSubmit={search} className="ms-sheet p-4 grid gap-3">
        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
          <label className="text-xs font-medium">
            ID Pelaku
            <input value={user} maxLength={120} onChange={(e) => setUser(e.target.value)} className="mt-1" placeholder="usr_..." />
          </label>
          <label className="text-xs font-medium">
            ID Target Pengguna
            <input value={targetUser} maxLength={120} onChange={(e) => setTargetUser(e.target.value)} className="mt-1" />
          </label>
          <label className="text-xs font-medium">
            ID Usaha
            <input value={workspace} maxLength={120} onChange={(e) => setWorkspace(e.target.value)} className="mt-1" placeholder="ws_..." />
          </label>
          <label className="text-xs font-medium">
            Kategori
            <select value={category} onChange={(e) => setCategory(e.target.value)} className="mt-1">
              <option value="">Semua audit</option>
              <option value="security">Keamanan &amp; autentikasi</option>
              <option value="ai">AI tercatat</option>
              <option value="activity">Aktivitas pengguna</option>
              <option value="system">Sistem</option>
              <option value="audit">Perubahan izin &amp; pengaturan</option>
            </select>
          </label>
          <label className="text-xs font-medium">
            Tingkat
            <select value={severity} onChange={(e) => setSeverity(e.target.value)} className="mt-1">
              <option value="">Semua</option>
              <option value="info">Info</option>
              <option value="warning">Peringatan</option>
            </select>
          </label>
          <label className="text-xs font-medium">
            Status AI
            <input value={outcome} maxLength={120} onChange={(e) => setOutcome(e.target.value)} className="mt-1" />
          </label>
          <label className="text-xs font-medium">
            Request ID
            <input value={requestId} maxLength={120} onChange={(e) => setRequestId(e.target.value)} className="mt-1" />
          </label>
          <label className="text-xs font-medium">
            Aksi
            <input value={action} maxLength={120} onChange={(e) => setAction(e.target.value)} className="mt-1" />
          </label>
          <label className="text-xs font-medium">
            Mulai
            <input type="datetime-local" value={fromTime} onChange={(e) => setFromTime(e.target.value)} className="mt-1" />
          </label>
          <label className="text-xs font-medium">
            Sampai
            <input type="datetime-local" value={toTime} onChange={(e) => setToTime(e.target.value)} className="mt-1" />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <span className="text-[11px] text-[var(--text-muted)]">
            Waktu menggunakan zona perangkat. Klik baris untuk meninjau rincian payload audit.
          </span>
          <button type="submit" className="btn-primary text-xs">
            Terapkan Filter
          </button>
        </div>
      </form>

      <div className={`ms-split-layout${selectedEvent ? " has-inspector" : ""}`}>
        <div className="ms-list-column grid gap-3">
          {result ? (
            <>
              <p role="status" className="m-0 text-xs text-[var(--text-muted)] tabular-nums">
                {result.total} peristiwa audit
              </p>

              <div className="ms-sheet overflow-x-auto">
                <table className="ms-ledger">
                  <thead>
                    <tr>
                      <th className="w-40">Waktu</th>
                      <th>Pelaku</th>
                      <th>Usaha</th>
                      <th>Aksi</th>
                      <th>Objek</th>
                      <th className="num w-24">Detail</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.items.map((ev) => {
                      const isSel = selectedEvent?.event_id === ev.event_id;
                      return (
                        <tr
                          key={ev.event_id}
                          className={`cursor-pointer${isSel ? " is-inspected" : ""}`}
                          onClick={() => setSelectedEvent(isSel ? null : ev)}
                        >
                          <td className="text-xs tabular-nums text-[var(--text-muted)] whitespace-nowrap">
                            {ev.created_at}
                          </td>
                          <td className="text-xs"><code>{ev.actor}</code></td>
                          <td className="text-xs"><code>{ev.workspace_id}</code></td>
                          <td className="text-xs font-semibold">{ev.action}</td>
                          <td className="text-xs text-[var(--text-secondary)]">
                            {ev.entity_type}: <code>{ev.entity_id}</code>
                          </td>
                          <td className="num">
                            <button
                              type="button"
                              className="ms-row-action-link inline-flex items-center gap-1"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedEvent(isSel ? null : ev);
                              }}
                            >
                              <Eye size={13} aria-hidden /> Detail
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="flex gap-2">
                <button
                  type="button"
                  className="btn-secondary !min-h-[34px] text-xs"
                  disabled={offset === 0}
                  onClick={() => setOffset(Math.max(0, offset - 20))}
                >
                  Sebelumnya
                </button>
                <button
                  type="button"
                  className="btn-secondary !min-h-[34px] text-xs"
                  disabled={offset + 20 >= result.total}
                  onClick={() => setOffset(offset + 20)}
                >
                  Berikutnya
                </button>
              </div>
            </>
          ) : (
            <div className="ms-sheet p-5 grid gap-2" aria-busy="true">
              <p role="status" className="sr-only">Memuat audit…</p>
              <div className="skeleton h-9 w-full" />
              <div className="skeleton h-9 w-full" />
            </div>
          )}
        </div>

        {selectedEvent && (
          <>
            <div className="ms-inspector-backdrop" onClick={() => setSelectedEvent(null)} aria-hidden />
            <aside className="ms-inspector" aria-label={`Detail audit ${selectedEvent.action}`}>
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="m-0 text-sm font-bold text-[var(--text-primary)] truncate">
                    {selectedEvent.action}
                  </h2>
                  <p className="m-0 text-xs text-[var(--text-muted)] tabular-nums">
                    {selectedEvent.created_at}
                  </p>
                </div>
                <button
                  type="button"
                  className="ms-row-more-btn shrink-0"
                  aria-label="Tutup detail audit"
                  onClick={() => setSelectedEvent(null)}
                >
                  <X size={16} aria-hidden />
                </button>
              </div>

              <div className="grid gap-2 text-xs border-t border-[var(--border)] pt-3">
                <div className="flex justify-between py-1 border-b border-[var(--border)]">
                  <span className="text-[var(--text-muted)]">Event ID</span>
                  <code>{selectedEvent.event_id}</code>
                </div>
                <div className="flex justify-between py-1 border-b border-[var(--border)]">
                  <span className="text-[var(--text-muted)]">Pelaku</span>
                  <code>{selectedEvent.actor}</code>
                </div>
                <div className="flex justify-between py-1 border-b border-[var(--border)]">
                  <span className="text-[var(--text-muted)]">Usaha</span>
                  <code>{selectedEvent.workspace_id}</code>
                </div>
                <div className="flex justify-between py-1 border-b border-[var(--border)]">
                  <span className="text-[var(--text-muted)]">Objek</span>
                  <span>
                    {selectedEvent.entity_type}: <code>{selectedEvent.entity_id}</code>
                  </span>
                </div>

                {selectedEvent.ai_event && (
                  <div className="p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] grid gap-1">
                    <div className="font-bold text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                      Detail Aktivitas AI
                    </div>
                    <div>Operasi: <strong>{selectedEvent.ai_event.operation}</strong> ({selectedEvent.ai_event.outcome})</div>
                    {selectedEvent.ai_event.classification && <div>Klasifikasi: {selectedEvent.ai_event.classification}</div>}
                    {selectedEvent.ai_event.model && <div>Model: <code>{selectedEvent.ai_event.model}</code></div>}
                    {selectedEvent.ai_event.latency_ms != null && <div>Latensi: {selectedEvent.ai_event.latency_ms} ms</div>}
                    {selectedEvent.ai_event.reported_tokens != null && <div>Token dilaporkan: {selectedEvent.ai_event.reported_tokens}</div>}
                    {!!selectedEvent.ai_event.rejected_tools && <div>Tool gagal/ditolak: {selectedEvent.ai_event.rejected_tools}</div>}
                    {!!selectedEvent.ai_event.suspected?.length && <div>Dugaan: {selectedEvent.ai_event.suspected.join(", ")}</div>}
                    <div>Request ID: <code>{selectedEvent.ai_event.request_id}</code></div>
                  </div>
                )}

                {selectedEvent.setting_change && (
                  <div className="p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] grid gap-1">
                    <div className="font-bold text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                      Perubahan Pengaturan Runtime
                    </div>
                    <div>Kunci: <code>{selectedEvent.setting_change.key}</code></div>
                    <div>
                      Nilai: {selectedEvent.setting_change.previous ? "Aktif" : "Nonaktif"} &rarr;{" "}
                      <strong>{selectedEvent.setting_change.enabled ? "Aktif" : "Nonaktif"}</strong>
                    </div>
                    <div>Alasan: {selectedEvent.setting_change.reason}</div>
                    <div>Request ID: <code>{selectedEvent.setting_change.request_id}</code></div>
                  </div>
                )}

                {selectedEvent.entitlement_change && (
                  <div className="p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] grid gap-1">
                    <div className="font-bold text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                      Perubahan Hak Akses
                    </div>
                    <div>Fitur: <code>{selectedEvent.entitlement_change.feature}</code></div>
                    <div>
                      Sebelumnya:{" "}
                      {selectedEvent.entitlement_change.previous === null
                        ? "Tidak disetel"
                        : selectedEvent.entitlement_change.previous
                          ? "Diizinkan"
                          : "Ditolak"}
                    </div>
                    <div>
                      Sekarang:{" "}
                      <strong>{selectedEvent.entitlement_change.enabled ? "Diizinkan" : "Ditolak"}</strong>
                    </div>
                    <div>Request ID: <code>{selectedEvent.entitlement_change.request_id ?? "Tidak tersedia"}</code></div>
                  </div>
                )}
              </div>
            </aside>
          </>
        )}
      </div>
    </main>
  );
}
