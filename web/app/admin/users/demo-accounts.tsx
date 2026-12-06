"use client";

import { useEffect, useState, type FormEvent } from "react";
import { api, ApiError } from "../../client";

type Account = {
  slot: number;
  user_id: string;
  full_name: string;
  status: string;
  assignment_status: "preparing" | "unassigned" | "expired" | "assigned";
  reviewer: string | null;
  assigned_at: string | null;
  expires_at: string | null;
  last_login: string | null;
  last_activity: string | null;
};

type Session = { id: string; created_at: string; last_activity: string | null; masked_ip: string | null; user_agent: string | null };
type Activity = { sessions: Session[]; events: { event_id: string; action: string; created_at: string }[] };
type Invitation = { email: string; invitation: string; expires_at: string };
type Action = "assign" | "end" | "enable" | "disable" | "revoke_session" | "revoke_all" | "reset";

const assignmentLabels = {
  preparing: "Dataset sedang disiapkan", unassigned: "Belum ditugaskan", expired: "Kedaluwarsa", assigned: "Ditugaskan",
};
const eventLabels: Record<string, string> = {
  "security.demo_assign": "Penugasan disimpan",
  "security.demo_end": "Penugasan dicabut",
  "security.demo_enable": "Akun diaktifkan",
  "security.demo_disable": "Akun dinonaktifkan",
  "security.demo_revoke_session": "Sesi dicabut",
  "security.demo_revoke_all": "Semua sesi dicabut",
  "security.demo_reset": "Undangan dibuat",
};
const dateFormat = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Jakarta" });
const dateLabel = (value: string | null) => value ? `${dateFormat.format(new Date(value))} WIB` : "—";
const message = (error: unknown, fallback: string) => error instanceof ApiError ? error.message : fallback;

function DemoAccount({ account, onChanged, onClose }: {
  account: Account;
  onChanged: () => void;
  onClose: () => void;
}) {
  const path = `admin/demo-accounts/${encodeURIComponent(account.user_id)}`;
  const [revision, setRevision] = useState(0);
  const [activity, setActivity] = useState<Activity | null>(null);
  const [reviewer, setReviewer] = useState(account.reviewer ?? "");
  const [expiration, setExpiration] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [activityError, setActivityError] = useState("");
  const [notice, setNotice] = useState("");
  const [invitation, setInvitation] = useState<Invitation | null>(null);
  const [fullIp, setFullIp] = useState<{ sessionId: string; value: string } | null>(null);
  const active = account.status === "active" && account.assignment_status === "assigned";

  useEffect(() => {
    let current = true;
    api<{ item: Activity }>(path).then(({ item }) => {
      if (current) { setActivity(item); setActivityError(""); }
    }).catch((failure) => {
      if (current) setActivityError(message(failure, "Sesi demo tidak dapat dimuat."));
    });
    return () => { current = false; };
  }, [path, revision]);

  async function manage(action: Action, fields: Record<string, string> = {}) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    setInvitation(null);
    setFullIp(null);
    try {
      const { item } = await api<{ item: { ok: boolean } & Partial<Invitation> }>(path, "", { action, ...fields });
      if (item.invitation && item.email && item.expires_at) {
        setInvitation({ invitation: item.invitation, email: item.email, expires_at: item.expires_at });
      }
      setNotice("Perubahan akun demo disimpan.");
      setActivity(null);
      onChanged();
      setRevision((value) => value + 1);
    } catch (failure) {
      setError(message(failure, "Perubahan akun demo gagal."));
    } finally {
      setBusy(false);
    }
  }

  function assign(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    // The form labels its wall clock as Jakarta time, independent of browser time zone.
    const expires = new Date(`${expiration}:00+07:00`);
    if (!Number.isFinite(expires.getTime())) {
      setError("Masukkan waktu berakhir yang valid.");
      return;
    }
    void manage("assign", { reviewer: reviewer.trim(), expires_at: expires.toISOString() });
  }

  async function reveal(sessionId: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setFullIp(null);
    try {
      const { item } = await api<{ item: { ip: string } }>(`${path}/ip`, "", { session_id: sessionId });
      setFullIp({ sessionId, value: item.ip });
    } catch (failure) {
      setError(message(failure, "Alamat IP tidak dapat dibuka."));
    } finally {
      setBusy(false);
    }
  }

  return <section aria-label={account.full_name} className="grid gap-3 rounded-md border border-[var(--border)] p-3">
    <header className="flex justify-between gap-2">
      <h3>{account.full_name}</h3>
      <button type="button" onClick={onClose}>Tutup detail</button>
    </header>
    <dl>
      <dt>Reviewer</dt><dd>{account.reviewer ?? "—"}</dd>
      <dt>Ditugaskan pada</dt><dd>{dateLabel(account.assigned_at)}</dd>
      <dt>Akses berakhir</dt><dd>{dateLabel(account.expires_at)}</dd>
      <dt>Login terakhir</dt><dd>{dateLabel(account.last_login)}</dd>
      <dt>Aktivitas terakhir</dt><dd>{dateLabel(account.last_activity)}</dd>
    </dl>
    {account.assignment_status !== "preparing" && <>
      <form onSubmit={assign} className="flex flex-wrap items-end gap-2">
        <label>Nama atau ID reviewer<input required maxLength={120} value={reviewer} onChange={(event) => setReviewer(event.target.value)} /></label>
        <label>Akhir akses (WIB)<input required type="datetime-local" value={expiration} onChange={(event) => setExpiration(event.target.value)} /></label>
        <button type="submit" disabled={busy || !reviewer.trim()}>{account.reviewer ? "Perbarui penugasan" : "Tugaskan reviewer"}</button>
      </form>
      {account.reviewer && <p>Penugasan ulang mencabut sesi dan kredensial sebelumnya.</p>}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => void manage(account.status === "active" ? "disable" : "enable")}>
          {account.status === "active" ? "Nonaktifkan akun" : "Aktifkan akun"}
        </button>
        <button type="button" disabled={busy || !account.reviewer} onClick={() => void manage("end")}>Cabut penugasan</button>
        <button type="button" disabled={busy || !active} onClick={() => void manage("reset")}>Buat undangan sekali pakai</button>
        <button type="button" disabled={busy || !activity?.sessions.length} onClick={() => void manage("revoke_all")}>Cabut semua sesi</button>
      </div>
    </>}
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {invitation && <section className="grid gap-2" aria-label="Undangan sekali pakai">
      <p>Product Owner menyampaikan alamat masuk, email akun, dan kode kepada reviewer melalui kanal privat. Kode berlaku hingga {dateLabel(invitation.expires_at)} dan ditampilkan hanya sekarang.</p>
      <p>Alamat penerimaan <code>/terima-demo</code></p>
      <div>Email akun <code>{invitation.email}</code></div>
      <label>Kode undangan <input readOnly value={invitation.invitation} autoComplete="off" spellCheck={false} /></label>
      <button type="button" onClick={() => setInvitation(null)}>Sembunyikan undangan</button>
    </section>}
    <h4>Sesi aktif</h4>
    {activityError ? <p role="alert">{activityError}</p> : !activity ? <p role="status">Memuat sesi…</p> : !activity.sessions.length ? <p>Tidak ada sesi aktif.</p> :
      <div className="overflow-x-auto"><table>
        <thead><tr><th>Login</th><th>Aktivitas</th><th>Browser dan perangkat</th><th>Alamat IP</th><th>Aksi</th></tr></thead>
        <tbody>{activity.sessions.map((session) => <tr key={session.id}>
          <td>{dateLabel(session.created_at)}</td><td>{dateLabel(session.last_activity)}</td><td>{session.user_agent ?? "—"}</td>
          <td>{fullIp?.sessionId === session.id ? fullIp.value : session.masked_ip ?? "—"}</td>
          <td><div className="flex gap-2">
            {session.masked_ip && (fullIp?.sessionId === session.id
              ? <button type="button" onClick={() => setFullIp(null)}>Sembunyikan IP</button>
              : <button type="button" disabled={busy} onClick={() => void reveal(session.id)}>Buka IP lengkap</button>)}
            <button type="button" disabled={busy} onClick={() => void manage("revoke_session", { session_id: session.id })}>Cabut sesi</button>
          </div></td>
        </tr>)}</tbody>
      </table></div>}
    {activity?.events.length ? <details>
      <summary>Riwayat pengelolaan</summary>
      <ul>{activity.events.map((event) => <li key={event.event_id}>
        {dateLabel(event.created_at)} · {eventLabels[event.action] ?? event.action}
      </li>)}</ul>
    </details> : null}
  </section>;
}

export default function DemoAccounts() {
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const account = accounts?.find((item) => item.user_id === selected);
  useEffect(() => {
    let current = true;
    api<{ item: { accounts: Account[] } }>("admin/demo-accounts").then(({ item }) => {
      if (current) { setAccounts(item.accounts); setError(""); }
    }).catch((failure) => {
      if (current) setError(message(failure, "Akun demo tidak dapat dimuat."));
    });
    return () => { current = false; };
  }, [revision]);

  return <section aria-labelledby="private-demo-heading" className="grid gap-3">
    <h2 id="private-demo-heading">Akun demo privat</h2>
    {error ? <p role="alert">{error}</p> : !accounts ? <p role="status">Memuat akun demo…</p> : !accounts.length ? <p>Belum ada akun demo yang diprovisikan.</p> :
      <div className="overflow-x-auto"><table>
        <thead><tr><th>Akun</th><th>Status akun</th><th>Penugasan</th><th>Reviewer</th><th>Akhir akses</th><th>Aksi</th></tr></thead>
        <tbody>{accounts.map((item) => <tr key={item.user_id}>
          <td>{item.full_name}</td><td>{item.status === "active" ? "Aktif" : "Nonaktif"}</td>
          <td>{assignmentLabels[item.assignment_status]}</td><td>{item.reviewer ?? "—"}</td><td>{dateLabel(item.expires_at)}</td>
          <td><button type="button" aria-pressed={selected === item.user_id} onClick={() => setSelected(item.user_id)}>Kelola {item.full_name}</button></td>
        </tr>)}</tbody>
      </table></div>}
    {account && <DemoAccount key={account.user_id} account={account} onClose={() => setSelected(null)} onChanged={() => setRevision((value) => value + 1)} />}
  </section>;
}
