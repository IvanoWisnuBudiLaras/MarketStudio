"use client";

import Link from "next/link";
import DemoAccounts from "./demo-accounts";
import { useEffect, useState, type FormEvent } from "react";
import { Lock, RotateCcw, Search, ShieldCheck, X } from "lucide-react";
import { api, ApiError } from "../../client";
import { useToast } from "../../notifications/notification-store";
import { getFeatureMeta } from "../permissions/feature-catalog";

type User = {
  user_id: string;
  full_name: string;
  email_masked: string;
  status: string;
  global_role: string;
  workspace_count: number;
};
type Result = { items: User[]; total: number; limit: number; offset: number };
type EntitlementItem = { feature: string; enabled: boolean | null };
type MembershipItem = { workspace_id: string; name: string; business_type: string; role: string };

const GROUPS: Array<ReturnType<typeof getFeatureMeta>["group"]> = [
  "Operasional Usaha",
  "Spreadsheet & Data",
  "AI & Asisten",
  "Desain & Promosi",
];

function EntitlementDrawer({
  user,
  onClose,
}: {
  user: User;
  onClose: () => void;
}) {
  const { pushToast } = useToast();
  const [items, setItems] = useState<EntitlementItem[] | null>(null);
  const [draftMap, setDraftMap] = useState<Record<string, boolean>>({});
  const [memberships, setMemberships] = useState<MembershipItem[]>([]);
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    setItems(null);
    setError("");
    api<{ item: { items: EntitlementItem[]; memberships: MembershipItem[] } }>(
      `admin/users/${encodeURIComponent(user.user_id)}/entitlements`,
    )
      .then((response) => {
        if (!active) return;
        setItems(response.item.items);
        setMemberships(response.item.memberships);
        const map: Record<string, boolean> = {};
        for (const it of response.item.items) {
          map[it.feature] = it.enabled === true;
        }
        setDraftMap(map);
      })
      .catch(() => {
        if (active) setError("Hak akses tidak dapat dimuat.");
      });
    return () => {
      active = false;
    };
  }, [user.user_id, revision]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const changedFeatures = (items ?? []).filter(
    (it) => (it.enabled === true) !== Boolean(draftMap[it.feature]),
  );

  async function saveChanges(event: FormEvent) {
    event.preventDefault();
    if (busy || !items || !reason.trim()) return;
    if (changedFeatures.length === 0) {
      setNotice("Tidak ada perubahan hak akses yang perlu disimpan.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      for (const ch of changedFeatures) {
        await api(
          `admin/users/${encodeURIComponent(user.user_id)}/entitlements`,
          "",
          { feature: ch.feature, enabled: Boolean(draftMap[ch.feature]), reason: reason.trim() },
          undefined,
          "PUT",
        );
      }
      setReason("");
      const msg = `${changedFeatures.length} perubahan hak akses disimpan dan dicatat dalam audit.`;
      setNotice(msg);
      pushToast(msg, "success");
      setRevision((v) => v + 1);
    } catch {
      setError("Hak akses gagal disimpan. Periksa alasan dan coba lagi.");
    } finally {
      setBusy(false);
    }
  }

  async function restoreDefaults() {
    if (busy || !items) return;
    const enabledList = items.filter((it) => it.enabled === true);
    if (enabledList.length === 0) {
      setNotice("Pengguna sudah berada pada hak akses bawaan.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    const auditReason = reason.trim() || "Pulihkan hak akses default pengguna";
    try {
      for (const it of enabledList) {
        await api(
          `admin/users/${encodeURIComponent(user.user_id)}/entitlements`,
          "",
          { feature: it.feature, enabled: false, reason: auditReason },
          undefined,
          "PUT",
        );
      }
      setReason("");
      const msg = "Hak akses berhasil dipulihkan ke bawaan (default).";
      setNotice(msg);
      pushToast(msg, "success");
      setRevision((v) => v + 1);
    } catch {
      setError("Gagal memulihkan hak akses default.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="ms-inspector-backdrop" onClick={() => !busy && onClose()} aria-hidden />
      <aside className="ms-inspector" aria-label={`Hak akses ${user.full_name}`}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="m-0 text-base font-bold text-[var(--text-primary)] truncate">
              Hak akses: {user.full_name}
            </h2>
            <p className="m-0 text-xs text-[var(--text-muted)] truncate">
              {user.email_masked} · {user.global_role}
            </p>
          </div>
          <button
            type="button"
            className="ms-row-more-btn shrink-0"
            aria-label="Tutup panel hak akses"
            onClick={() => !busy && onClose()}
          >
            <X size={16} aria-hidden />
          </button>
        </div>

        <div className="grid gap-1.5 border-t border-[var(--border)] pt-3">
          <h3 className="m-0 text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
            Usaha Aktif ({memberships.length})
          </h3>
          {items &&
            (memberships.length ? (
              <ul className="m-0 pl-0 list-none grid gap-1.5 text-xs">
                {memberships.map((m) => (
                  <li
                    key={m.workspace_id}
                    className="p-2 rounded-lg bg-[var(--surface-elevated)] border border-[var(--border)] flex items-center justify-between gap-2"
                  >
                    <span className="font-semibold truncate">{m.name}</span>
                    <span className="status-pill neutral shrink-0">{m.role}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="m-0 text-xs text-[var(--text-muted)]">Tidak ada usaha aktif.</p>
            ))}
        </div>

        <p className="m-0 text-[11px] text-[var(--text-muted)]">
          Fitur yang belum disetel atau bernilai nonaktif mengikuti aturan bawaan (ditolak). Kebijakan AI publik deployment tetap berlaku.
        </p>

        {!items ? (
          <p role="status" className="text-xs text-[var(--text-muted)] m-0">
            Memuat hak akses…
          </p>
        ) : (
          <form onSubmit={saveChanges} className="grid gap-3">
            <div className="grid gap-3 max-h-[340px] overflow-y-auto pr-1">
              {GROUPS.map((group) => {
                const groupItems = items.filter((it) => getFeatureMeta(it.feature).group === group);
                if (!groupItems.length) return null;
                return (
                  <div key={group} className="grid gap-1.5">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                      {group}
                    </div>
                    {groupItems.map((it) => {
                      const meta = getFeatureMeta(it.feature);
                      const checked = Boolean(draftMap[it.feature]);
                      const isOverride = it.enabled === true;
                      return (
                        <label
                          key={it.feature}
                          className="flex items-start justify-between gap-2 p-2 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] cursor-pointer text-xs"
                        >
                          <div className="flex items-start gap-2 min-w-0">
                            <input
                              type="checkbox"
                              className="!w-4 !h-4 !min-h-0 mt-0.5 shrink-0"
                              checked={checked}
                              onChange={(e) =>
                                setDraftMap((prev) => ({ ...prev, [it.feature]: e.target.checked }))
                              }
                            />
                            <div className="min-w-0">
                              <div className="font-semibold text-[var(--text-primary)]">{meta.label}</div>
                              <div className="text-[11px] text-[var(--text-muted)]">{it.feature}</div>
                            </div>
                          </div>
                          <span className={`status-pill shrink-0 ${isOverride ? "info" : "neutral"}`}>
                            {isOverride ? "Override" : "Default"}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                );
              })}
            </div>

            <label className="text-xs font-medium">
              Alasan Audit Perubahan (wajib)
              <input
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                required
                maxLength={500}
                placeholder="Contoh: Aktifkan fitur AI untuk uji operasional pemilik"
              />
            </label>

            {error && (
              <p role="alert" className="auth-alert error text-xs m-0">
                {error}
              </p>
            )}
            {notice && (
              <p role="status" className="text-xs font-medium text-[var(--success-text)] m-0">
                {notice}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                className="btn-secondary text-xs"
                disabled={busy}
                onClick={() => void restoreDefaults()}
              >
                <RotateCcw size={13} aria-hidden /> Pulihkan Default
              </button>
              <button
                type="submit"
                className="btn-primary text-xs"
                disabled={busy || !reason.trim() || changedFeatures.length === 0}
              >
                {busy ? "Menyimpan…" : `Simpan (${changedFeatures.length} perubahan)`}
              </button>
            </div>
          </form>
        )}
      </aside>
    </>
  );
}

export default function UserList() {
  const [tab, setTab] = useState<"users" | "demo">("users");
  const [draft, setDraft] = useState("");
  const [query, setQuery] = useState("");
  const [statusDraft, setStatusDraft] = useState("");
  const [roleDraft, setRoleDraft] = useState("");
  const [status, setStatus] = useState("");
  const [role, setRole] = useState("");
  const [offset, setOffset] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const [selectedUser, setSelectedUser] = useState<User | null>(null);
  const [checkedIds, setCheckedIds] = useState<string[]>([]);

  useEffect(() => {
    let active = true;
    setResult(null);
    setError("");
    api<{ item: Result }>(
      `admin/users?q=${encodeURIComponent(query)}&status=${encodeURIComponent(status)}&global_role=${encodeURIComponent(role)}&limit=20&offset=${offset}`,
    )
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
                : "Daftar pengguna tidak tersedia.",
          );
        }
      });
    return () => {
      active = false;
    };
  }, [query, offset, status, role]);

  function search(event: FormEvent) {
    event.preventDefault();
    setOffset(0);
    setQuery(draft.trim());
    setStatus(statusDraft);
    setRole(roleDraft);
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
        <div className="ms-header-inner">
          <div className="ms-title-row">
            <div>
              <h1 className="m-0">Pengguna &amp; Hak Akses</h1>
              <p className="text-sm text-[var(--text-muted)] m-0 mt-1">
                Kelola daftar pengguna platform, atur checklist izin fitur per akun, atau kelola slot akun demo privat.
              </p>
            </div>
            <Link href="/admin/permissions" className="btn-secondary text-xs no-underline">
              <ShieldCheck size={14} aria-hidden /> Manajer Hak Akses Massal
            </Link>
          </div>

          <div className="ms-tabs-row">
            <div className="ms-tabs" role="tablist" aria-label="Kategori pengelolaan pengguna">
              <button
                type="button"
                role="tab"
                aria-selected={tab === "users"}
                className={`ms-tab${tab === "users" ? " active" : ""}`}
                onClick={() => setTab("users")}
              >
                <span>Daftar Pengguna</span>
                {result && <span className="ms-tab-count">{result.total}</span>}
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={tab === "demo"}
                className={`ms-tab${tab === "demo" ? " active" : ""}`}
                onClick={() => setTab("demo")}
              >
                <span>Akun Demo Privat</span>
              </button>
            </div>
          </div>
        </div>
      </header>

      {tab === "demo" ? (
        <div className="ms-sheet p-5">
          <DemoAccounts />
        </div>
      ) : (
        <div className="grid gap-4">
          <form onSubmit={search} className="ms-sheet p-4 flex flex-wrap items-end gap-3">
            <label className="text-xs font-medium flex-1 min-w-[200px]">
              Cari nama atau ID pengguna
              <div className="relative mt-1">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" aria-hidden />
                <input
                  value={draft}
                  maxLength={120}
                  onChange={(e) => setDraft(e.target.value)}
                  className="!pl-8"
                  placeholder="Nama lengkap atau usr_..."
                />
              </div>
            </label>
            <label className="text-xs font-medium w-40">
              Status
              <select value={statusDraft} onChange={(e) => setStatusDraft(e.target.value)} className="mt-1">
                <option value="">Semua Status</option>
                <option value="active">Aktif</option>
                <option value="suspended">Ditangguhkan</option>
              </select>
            </label>
            <label className="text-xs font-medium w-44">
              Peran Sistem
              <select value={roleDraft} onChange={(e) => setRoleDraft(e.target.value)} className="mt-1">
                <option value="">Semua Peran</option>
                <option value="USER">User</option>
                <option value="SUPER_ADMIN">Super Admin</option>
              </select>
            </label>
            <button type="submit" className="btn-primary text-xs">
              Terapkan Filter
            </button>
          </form>

          {checkedIds.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 rounded-xl bg-[var(--selected-bg)] border border-[var(--primary)] text-xs">
              <span className="font-semibold tabular-nums">{checkedIds.length} pengguna dipilih</span>
              <div className="flex items-center gap-2">
                <Link
                  href={`/admin/permissions?users=${encodeURIComponent(checkedIds.join(","))}`}
                  className="btn-primary !min-h-[34px] text-xs no-underline"
                >
                  Terapkan Template Hak Akses
                </Link>
                <button type="button" className="btn-secondary !min-h-[34px] text-xs" onClick={() => setCheckedIds([])}>
                  Batal
                </button>
              </div>
            </div>
          )}

          {result ? (
            <>
              <div className="flex items-center justify-between">
                <p role="status" className="m-0 text-xs text-[var(--text-muted)] tabular-nums">
                  {result.total} pengguna ditemukan
                </p>
              </div>

              <div className="ms-sheet overflow-x-auto">
                <table className="ms-ledger">
                  <thead>
                    <tr>
                      <th className="w-10">
                        <input
                          type="checkbox"
                          aria-label="Pilih semua pengguna di halaman ini"
                          className="!w-4 !h-4 !min-h-0"
                          checked={result.items.length > 0 && result.items.every((u) => checkedIds.includes(u.user_id))}
                          onChange={(e) => {
                            if (e.target.checked) {
                              setCheckedIds(Array.from(new Set([...checkedIds, ...result.items.map((u) => u.user_id)])));
                            } else {
                              const setPage = new Set(result.items.map((u) => u.user_id));
                              setCheckedIds(checkedIds.filter((id) => !setPage.has(id)));
                            }
                          }}
                        />
                      </th>
                      <th>Pengguna</th>
                      <th>Email Tersamar</th>
                      <th className="w-32">Peran</th>
                      <th className="w-28">Status</th>
                      <th className="num w-24">Usaha</th>
                      <th className="num w-52">Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.items.map((user) => (
                      <tr key={user.user_id} className={selectedUser?.user_id === user.user_id ? "is-inspected" : ""}>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`Pilih ${user.full_name}`}
                            className="!w-4 !h-4 !min-h-0"
                            checked={checkedIds.includes(user.user_id)}
                            onChange={(e) => {
                              if (e.target.checked) setCheckedIds((prev) => Array.from(new Set([...prev, user.user_id])));
                              else setCheckedIds((prev) => prev.filter((id) => id !== user.user_id));
                            }}
                          />
                        </td>
                        <td>
                          <div className="font-semibold text-[var(--text-primary)]">{user.full_name}</div>
                          <code className="text-[11px] text-[var(--text-muted)]">{user.user_id}</code>
                        </td>
                        <td className="text-xs text-[var(--text-secondary)]">{user.email_masked}</td>
                        <td>
                          <span className={`status-pill ${user.global_role === "SUPER_ADMIN" ? "info" : "neutral"}`}>
                            {user.global_role === "SUPER_ADMIN" ? "Super Admin" : "Pengguna"}
                          </span>
                        </td>
                        <td>
                          <span className={`status-pill ${user.status === "active" ? "ok" : "warn"}`}>
                            {user.status === "active" ? "Aktif" : user.status}
                          </span>
                        </td>
                        <td className="num tabular-nums text-xs font-semibold">{user.workspace_count}</td>
                        <td className="num">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              className="ms-row-action-link"
                              onClick={() => setSelectedUser(user)}
                            >
                              Hak akses {user.full_name}
                            </button>
                            <button
                              type="button"
                              className="ms-row-more-btn opacity-50 cursor-not-allowed"
                              disabled
                              title="Tindakan blokir/buka blokir akun menunggu endpoint backend"
                              aria-label={`Blokir ${user.full_name} (menunggu dukungan backend)`}
                            >
                              <Lock size={14} aria-hidden />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="text-[var(--text-muted)] tabular-nums">
                  Menampilkan {offset + 1}–{Math.min(offset + 20, result.total)} dari {result.total}
                </span>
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
              </div>
            </>
          ) : (
            <div className="ms-sheet p-5 grid gap-2" aria-busy="true">
              <p role="status" className="sr-only">Memuat pengguna…</p>
              <div className="skeleton h-9 w-full" />
              <div className="skeleton h-9 w-full" />
              <div className="skeleton h-9 w-full" />
            </div>
          )}

          {selectedUser && (
            <EntitlementDrawer key={selectedUser.user_id} user={selectedUser} onClose={() => setSelectedUser(null)} />
          )}
        </div>
      )}
    </main>
  );
}
