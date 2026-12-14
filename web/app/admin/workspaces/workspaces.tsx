"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { Search, Users, X } from "lucide-react";
import { api, ApiError } from "../../client";

type Workspace = {
  workspace_id: string;
  name: string;
  business_type: string;
  owner_id: string | null;
  member_count: number;
  created_at: string;
};
type Result = { items: Workspace[]; total: number; limit: number; offset: number };
type Member = { actor_id: string; full_name: string | null; role: string; status: string | null };

function businessTypeLabel(t: string): string {
  if (t === "umkm_goods") return "Barang";
  if (t === "umkm_service") return "Jasa";
  if (t === "umkm_hybrid") return "Kombinasi";
  return t;
}

function WorkspaceMembersDrawer({
  workspace,
  onClose,
}: {
  workspace: Workspace;
  onClose: () => void;
}) {
  const [result, setResult] = useState<{ items: Member[]; total: number } | null>(null);
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState(false);

  useEffect(() => {
    let active = true;
    setResult(null);
    setError(false);
    api<{ item: { items: Member[]; total: number } }>(
      `admin/workspaces/${encodeURIComponent(workspace.workspace_id)}/members?offset=${offset}`,
    )
      .then((response) => {
        if (active) setResult(response.item);
      })
      .catch(() => {
        if (active) setError(true);
      });
    return () => {
      active = false;
    };
  }, [workspace.workspace_id, offset]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <>
      <div className="ms-inspector-backdrop" onClick={onClose} aria-hidden />
      <aside className="ms-inspector" aria-label={`Anggota ${workspace.name}`}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 className="m-0 text-base font-bold text-[var(--text-primary)] truncate">
              Anggota {workspace.name}
            </h2>
            <p className="m-0 text-xs text-[var(--text-muted)]">
              {businessTypeLabel(workspace.business_type)} · <code>{workspace.workspace_id}</code>
            </p>
          </div>
          <button
            type="button"
            className="ms-row-more-btn shrink-0"
            aria-label="Tutup panel anggota"
            onClick={onClose}
          >
            <X size={16} aria-hidden />
          </button>
        </div>

        <div className="grid gap-2 text-xs border-t border-[var(--border)] pt-3">
          {error ? (
            <p role="alert" className="auth-alert error m-0">
              Anggota tidak dapat dimuat.
            </p>
          ) : result ? (
            <>
              <p role="status" className="m-0 font-semibold text-[var(--text-secondary)]">
                {result.total} anggota terdaftar
              </p>
              <ul className="m-0 pl-0 list-none grid gap-2">
                {result.items.map((member) => (
                  <li
                    key={member.actor_id}
                    className="p-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold text-[var(--text-primary)] truncate">
                        {member.full_name ?? member.actor_id}
                      </div>
                      <code className="text-[11px] text-[var(--text-muted)]">{member.actor_id}</code>
                    </div>
                    <div className="flex flex-col items-end gap-1 shrink-0">
                      <span className="status-pill neutral">{member.role}</span>
                      <span className="text-[11px] text-[var(--text-muted)]">
                        {member.status ?? "Status tidak tersedia"}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
              <div className="flex items-center justify-between gap-2 pt-1">
                <button
                  type="button"
                  className="btn-secondary !min-h-[32px] text-xs"
                  disabled={offset === 0}
                  onClick={() => setOffset(Math.max(0, offset - 20))}
                >
                  Sebelumnya
                </button>
                <button
                  type="button"
                  className="btn-secondary !min-h-[32px] text-xs"
                  disabled={offset + 20 >= result.total}
                  onClick={() => setOffset(offset + 20)}
                >
                  Berikutnya
                </button>
              </div>
            </>
          ) : (
            <p role="status" className="m-0 text-[var(--text-muted)]">
              Memuat anggota…
            </p>
          )}
        </div>
      </aside>
    </>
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
    setResult(null);
    setError("");
    api<{ item: Result }>(`admin/workspaces?q=${encodeURIComponent(query)}&limit=20&offset=${offset}`)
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
                : "Daftar usaha tidak tersedia.",
          );
        }
      });
    return () => {
      active = false;
    };
  }, [query, offset]);

  function search(event: FormEvent) {
    event.preventDefault();
    setOffset(0);
    setQuery(draft.trim());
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
              <h1 className="m-0">Manajemen Usaha</h1>
              <p className="text-sm text-[var(--text-muted)] m-0 mt-1">
                Pantau seluruh ruang kerja usaha terdaftar, kategori model operasional, pemilik, dan keanggotaan aktif.
              </p>
            </div>
          </div>
        </div>
      </header>

      <form onSubmit={search} className="ms-sheet p-4 flex flex-wrap items-end gap-3">
        <label className="text-xs font-medium flex-1 min-w-[220px] max-w-md">
          Cari nama atau ID usaha
          <div className="relative mt-1">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" aria-hidden />
            <input
              value={draft}
              maxLength={120}
              onChange={(e) => setDraft(e.target.value)}
              className="!pl-8"
              placeholder="Nama usaha atau ws_..."
            />
          </div>
        </label>
        <button type="submit" className="btn-primary text-xs">
          Cari Usaha
        </button>
      </form>

      {result ? (
        <>
          <p role="status" className="m-0 text-xs text-[var(--text-muted)] tabular-nums">
            {result.total} usaha terdaftar
          </p>

          <div className="ms-sheet overflow-x-auto">
            <table className="ms-ledger">
              <thead>
                <tr>
                  <th>Usaha</th>
                  <th className="w-32">Jenis Usaha</th>
                  <th>Pemilik Utama</th>
                  <th className="num w-28">Anggota</th>
                  <th className="w-36">Dibuat</th>
                  <th className="num w-40">Relasi</th>
                </tr>
              </thead>
              <tbody>
                {result.items.map((item) => (
                  <tr key={item.workspace_id} className={selected?.workspace_id === item.workspace_id ? "is-inspected" : ""}>
                    <td>
                      <div className="font-semibold text-[var(--text-primary)]">{item.name}</div>
                      <code className="text-[11px] text-[var(--text-muted)]">{item.workspace_id}</code>
                    </td>
                    <td>
                      <span className="status-pill neutral">{businessTypeLabel(item.business_type)}</span>
                    </td>
                    <td className="text-xs text-[var(--text-secondary)]">
                      <code>{item.owner_id ?? "Tidak tersedia"}</code>
                    </td>
                    <td className="num tabular-nums text-xs font-semibold">{item.member_count}</td>
                    <td className="text-xs text-[var(--text-muted)] tabular-nums">{item.created_at.slice(0, 10)}</td>
                    <td className="num">
                      <button
                        type="button"
                        className="ms-row-action-link inline-flex items-center gap-1"
                        onClick={() => setSelected(item)}
                      >
                        <Users size={13} aria-hidden />
                        <span>Anggota {item.name}</span>
                      </button>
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
          <p role="status" className="sr-only">Memuat usaha…</p>
          <div className="skeleton h-9 w-full" />
          <div className="skeleton h-9 w-full" />
        </div>
      )}

      {selected && <WorkspaceMembersDrawer key={selected.workspace_id} workspace={selected} onClose={() => setSelected(null)} />}
    </main>
  );
}
