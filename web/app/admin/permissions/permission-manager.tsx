"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Info, Plus, RotateCcw, Save, ShieldCheck, Trash2 } from "lucide-react";
import { api, ApiError } from "../../client";
import { useToast } from "../../notifications/notification-store";
import {
  getFeatureMeta,
  KNOWN_FEATURES,
  loadPermissionTemplates,
  savePermissionTemplates,
  type PermissionTemplate,
} from "./feature-catalog";

type AdminUser = {
  user_id: string;
  full_name: string;
  email_masked: string;
  status: string;
  global_role: string;
  workspace_count: number;
};

type EntitlementRow = { feature: string; enabled: boolean | null };

interface DiffItem {
  userId: string;
  fullName: string;
  changes: Array<{ feature: string; before: boolean; after: boolean }>;
}

export default function PermissionManager() {
  const { pushToast } = useToast();
  const [templates, setTemplates] = useState<PermissionTemplate[]>([]);
  const [selectedTplId, setSelectedTplId] = useState<string>("");
  const [tplName, setTplName] = useState("");
  const [tplDesc, setTplDesc] = useState("");
  const [tplGrants, setTplGrants] = useState<Record<string, boolean>>({});

  const [users, setUsers] = useState<AdminUser[]>([]);
  const [loadingUsers, setLoadingUsers] = useState(true);
  const [authError, setAuthError] = useState("");
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [userSearch, setUserSearch] = useState("");
  const [reason, setReason] = useState("");

  const [diffRows, setDiffRows] = useState<DiffItem[] | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [applyBusy, setApplyBusy] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [applyNotice, setApplyNotice] = useState("");

  useEffect(() => {
    const loaded = loadPermissionTemplates();
    setTemplates(loaded);
    if (loaded[0]) {
      setSelectedTplId(loaded[0].id);
      setTplName(loaded[0].name);
      setTplDesc(loaded[0].description);
      setTplGrants(loaded[0].grants);
    }

    if (typeof window !== "undefined") {
      const param = new URLSearchParams(window.location.search).get("users");
      if (param) {
        setSelectedUserIds(param.split(",").map((s) => s.trim()).filter(Boolean));
      }
    }
  }, []);

  useEffect(() => {
    let active = true;
    setLoadingUsers(true);
    api<{ item: { items: AdminUser[] } }>("admin/users?limit=50&offset=0")
      .then((res) => {
        if (active) {
          setUsers(res.item.items);
          setAuthError("");
        }
      })
      .catch((failure) => {
        if (active) {
          setAuthError(
            failure instanceof ApiError && failure.status === 403
              ? "Akses administrasi ditolak."
              : failure instanceof ApiError && failure.status === 401
                ? "Masuk untuk mengakses administrasi."
                : "Daftar pengguna tidak dapat dimuat.",
          );
        }
      })
      .finally(() => {
        if (active) setLoadingUsers(false);
      });
    return () => {
      active = false;
    };
  }, []);

  function selectTemplate(id: string) {
    setSelectedTplId(id);
    const tpl = templates.find((t) => t.id === id);
    if (tpl) {
      setTplName(tpl.name);
      setTplDesc(tpl.description);
      setTplGrants({ ...tpl.grants });
      setDiffRows(null);
    }
  }

  function createNewTemplate() {
    const newTpl: PermissionTemplate = {
      id: `tpl_${Date.now()}`,
      name: "Template Hak Akses Baru",
      description: "Preset salinan khusus.",
      grants: Object.fromEntries(KNOWN_FEATURES.map((f) => [f.key, false])),
      updatedAt: new Date().toISOString(),
    };
    const next = [...templates, newTpl];
    setTemplates(next);
    savePermissionTemplates(next);
    setSelectedTplId(newTpl.id);
    setTplName(newTpl.name);
    setTplDesc(newTpl.description);
    setTplGrants({ ...newTpl.grants });
    setDiffRows(null);
    pushToast("Template baru dibuat.", "success");
  }

  function handleSaveTemplate() {
    if (!tplName.trim() || !selectedTplId) return;
    const next = templates.map((t) =>
      t.id === selectedTplId
        ? {
            ...t,
            name: tplName.trim(),
            description: tplDesc.trim(),
            grants: { ...tplGrants },
            updatedAt: new Date().toISOString(),
          }
        : t,
    );
    setTemplates(next);
    savePermissionTemplates(next);
    setDiffRows(null);
    pushToast(`Template "${tplName.trim()}" disimpan.`, "success");
  }

  function handleDeleteTemplate() {
    if (templates.length <= 1) return;
    const next = templates.filter((t) => t.id !== selectedTplId);
    setTemplates(next);
    savePermissionTemplates(next);
    if (next[0]) selectTemplate(next[0].id);
    pushToast("Template dihapus.", "info");
  }

  async function buildDiffPreview(mode: "template" | "reset") {
    if (!selectedUserIds.length) return;
    setPreviewBusy(true);
    setApplyNotice("");
    const previews: DiffItem[] = [];
    try {
      for (const uid of selectedUserIds) {
        const u = users.find((x) => x.user_id === uid);
        const res = await api<{ item: { items: EntitlementRow[] } }>(
          `admin/users/${encodeURIComponent(uid)}/entitlements`,
        );
        const currentItems = res.item.items;
        const changes: DiffItem["changes"] = [];
        for (const item of currentItems) {
          const before = item.enabled === true;
          const after = mode === "reset" ? false : Boolean(tplGrants[item.feature]);
          if (before !== after) {
            changes.push({ feature: item.feature, before, after });
          }
        }
        previews.push({
          userId: uid,
          fullName: u?.full_name ?? uid,
          changes,
        });
      }
      setDiffRows(previews);
    } catch {
      pushToast("Gagal memuat hak akses pengguna untuk pratinjau.", "error");
    } finally {
      setPreviewBusy(false);
    }
  }

  async function applyDiffRows() {
    if (!diffRows || applyBusy || !reason.trim()) return;
    const allOps = diffRows.flatMap((row) =>
      row.changes.map((c) => ({ userId: row.userId, ...c })),
    );
    if (allOps.length === 0) {
      setApplyNotice("Tidak ada perbedaan hak akses yang perlu diterapkan.");
      return;
    }
    setApplyBusy(true);
    setApplyNotice("");
    setProgress({ done: 0, total: allOps.length });
    let ok = 0;
    let fail = 0;
    for (let i = 0; i < allOps.length; i++) {
      const op = allOps[i];
      try {
        await api(
          `admin/users/${encodeURIComponent(op.userId)}/entitlements`,
          "",
          { feature: op.feature, enabled: op.after, reason: reason.trim() },
          undefined,
          "PUT",
        );
        ok++;
      } catch {
        fail++;
      }
      setProgress({ done: i + 1, total: allOps.length });
    }
    setApplyBusy(false);
    const summary = `Selesai: ${ok} perubahan izin berhasil${fail ? `, ${fail} gagal` : ""}.`;
    setApplyNotice(summary);
    pushToast(summary, fail ? "warning" : "success");
    if (fail === 0) setDiffRows(null);
  }

  if (authError) {
    return (
      <main className="grid gap-3">
        <div className="state-box error" role="alert">
          <p className="m-0 text-sm font-medium">{authError}</p>
          <Link href="/login" className="btn-secondary text-xs no-underline">
            Masuk
          </Link>
        </div>
      </main>
    );
  }

  const filteredUsers = users.filter((u) => {
    if (!userSearch.trim()) return true;
    const hay = `${u.full_name} ${u.user_id} ${u.email_masked}`.toLowerCase();
    return hay.includes(userSearch.trim().toLowerCase());
  });

  const groups = Array.from(new Set(KNOWN_FEATURES.map((f) => f.group)));

  return (
    <main className="grid content-start gap-5">
      <header className="ms-header-band">
        <div className="ms-header-inner pb-4">
          <div className="ms-title-row">
            <div>
              <h1 className="m-0">Manajer Hak Akses</h1>
              <p className="text-sm text-[var(--text-muted)] m-0 mt-1">
                Buat preset template hak akses, pilih banyak pengguna sekaligus, tinjau pratinjau perubahan, atau pulihkan ke default.
              </p>
            </div>
            <Link href="/admin/users" className="btn-secondary text-xs no-underline">
              Kembali ke Daftar Pengguna
            </Link>
          </div>
        </div>
      </header>

      <div className="p-3.5 rounded-xl bg-[var(--info-bg)] border border-[var(--info-border)] text-xs text-[var(--info-text)] flex items-start gap-2">
        <Info size={16} className="shrink-0 mt-0.5" aria-hidden />
        <span>
          <strong>Model Preset Salinan (Browser Lokal):</strong> Template disimpan di browser ini dan disalin ke tiap pengguna
          saat Anda menekan Terapkan. Mengubah template di kemudian hari tidak otomatis mengubah hak akses pengguna yang sudah diterapkan sebelumnya.
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Template Builder */}
        <section className="lg:col-span-6 ms-sheet p-5 grid gap-4" aria-label="Pengelola template hak akses">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="m-0 text-sm font-bold flex items-center gap-2">
              <ShieldCheck size={16} className="text-[var(--primary)]" aria-hidden />
              Template Preset Hak Akses
            </h2>
            <button type="button" className="btn-secondary !min-h-[32px] text-xs" onClick={createNewTemplate}>
              <Plus size={13} aria-hidden /> Template Baru
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {templates.map((t) => (
              <button
                key={t.id}
                type="button"
                className={`ms-seg-btn border border-[var(--border)] ${selectedTplId === t.id ? "active !border-[var(--primary)]" : ""}`}
                onClick={() => selectTemplate(t.id)}
              >
                {t.name}
              </button>
            ))}
          </div>

          <div className="grid gap-3 border-t border-[var(--border)] pt-3">
            <label className="text-xs font-medium">
              Nama Template
              <input value={tplName} onChange={(e) => setTplName(e.target.value)} maxLength={80} className="mt-1" />
            </label>
            <label className="text-xs font-medium">
              Deskripsi Singkat
              <input value={tplDesc} onChange={(e) => setTplDesc(e.target.value)} maxLength={180} className="mt-1" />
            </label>

            <div className="grid gap-3 max-h-[340px] overflow-y-auto pr-1">
              {groups.map((grp) => (
                <div key={grp} className="grid gap-1.5">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                    {grp}
                  </div>
                  {KNOWN_FEATURES.filter((f) => f.group === grp).map((feat) => (
                    <label
                      key={feat.key}
                      className="flex items-start gap-2.5 p-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-elevated)] cursor-pointer text-xs"
                    >
                      <input
                        type="checkbox"
                        className="!w-4 !h-4 !min-h-0 mt-0.5 shrink-0"
                        checked={Boolean(tplGrants[feat.key])}
                        onChange={(e) => {
                          setTplGrants((prev) => ({ ...prev, [feat.key]: e.target.checked }));
                          setDiffRows(null);
                        }}
                      />
                      <div className="min-w-0">
                        <div className="font-semibold text-[var(--text-primary)]">{feat.label}</div>
                        <div className="text-[11px] text-[var(--text-muted)]">{feat.description}</div>
                      </div>
                    </label>
                  ))}
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                className="btn-secondary text-xs text-[var(--danger-text)]"
                disabled={templates.length <= 1}
                onClick={handleDeleteTemplate}
              >
                <Trash2 size={13} aria-hidden /> Hapus
              </button>
              <button type="button" className="btn-primary text-xs" onClick={handleSaveTemplate}>
                <Save size={13} aria-hidden /> Simpan Template
              </button>
            </div>
          </div>
        </section>

        {/* Right: Multi-user Apply & Diff Preview */}
        <section className="lg:col-span-6 ms-sheet p-5 grid gap-4" aria-label="Penerapan massal hak akses">
          <div className="flex items-center justify-between gap-2">
            <h2 className="m-0 text-sm font-bold">Pilih Pengguna Sasaran ({selectedUserIds.length})</h2>
            <button
              type="button"
              className="ms-row-action-link"
              onClick={() => {
                setSelectedUserIds(
                  selectedUserIds.length === filteredUsers.length
                    ? []
                    : filteredUsers.map((u) => u.user_id),
                );
                setDiffRows(null);
              }}
            >
              {selectedUserIds.length === filteredUsers.length ? "Batal Semua" : "Pilih Semua"}
            </button>
          </div>

          <input
            type="search"
            placeholder="Cari pengguna sasaran..."
            aria-label="Cari pengguna sasaran"
            value={userSearch}
            onChange={(e) => setUserSearch(e.target.value)}
            className="text-xs"
          />

          <div className="max-h-56 overflow-y-auto border border-[var(--border)] rounded-xl divide-y divide-[var(--border)]">
            {loadingUsers ? (
              <p className="p-4 text-xs text-[var(--text-muted)] m-0">Memuat daftar pengguna…</p>
            ) : !filteredUsers.length ? (
              <p className="p-4 text-xs text-[var(--text-muted)] m-0">Tidak ada pengguna cocok.</p>
            ) : (
              filteredUsers.map((u) => (
                <label
                  key={u.user_id}
                  className="flex items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-[var(--surface-elevated)] cursor-pointer"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <input
                      type="checkbox"
                      className="!w-4 !h-4 !min-h-0 shrink-0"
                      checked={selectedUserIds.includes(u.user_id)}
                      onChange={(e) => {
                        setDiffRows(null);
                        if (e.target.checked) setSelectedUserIds((p) => Array.from(new Set([...p, u.user_id])));
                        else setSelectedUserIds((p) => p.filter((x) => x !== u.user_id));
                      }}
                    />
                    <span className="font-semibold truncate">{u.full_name}</span>
                  </span>
                  <span className="text-[11px] text-[var(--text-muted)] shrink-0">{u.email_masked}</span>
                </label>
              ))
            )}
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="btn-primary text-xs"
              disabled={!selectedUserIds.length || previewBusy || applyBusy}
              onClick={() => void buildDiffPreview("template")}
            >
              {previewBusy ? "Memeriksa…" : "Pratinjau Terapkan Template"}
            </button>
            <button
              type="button"
              className="btn-secondary text-xs"
              disabled={!selectedUserIds.length || previewBusy || applyBusy}
              onClick={() => void buildDiffPreview("reset")}
            >
              <RotateCcw size={13} aria-hidden /> Pratinjau Pulihkan Default
            </button>
          </div>

          {diffRows && (
            <div className="p-3.5 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] grid gap-3">
              <div className="text-xs font-bold">Pratinjau Perbedaan (Sebelum &rarr; Sesudah)</div>
              <div className="max-h-52 overflow-y-auto grid gap-2 text-xs">
                {diffRows.map((row) => (
                  <div key={row.userId} className="p-2.5 rounded-lg bg-[var(--surface)] border border-[var(--border)]">
                    <div className="font-semibold">{row.fullName}</div>
                    {row.changes.length === 0 ? (
                      <div className="text-[11px] text-[var(--text-muted)] mt-0.5">Tidak ada perubahan izin.</div>
                    ) : (
                      <ul className="m-0 mt-1 pl-4 grid gap-0.5 text-[11px]">
                        {row.changes.map((c) => (
                          <li key={c.feature}>
                            <strong>{getFeatureMeta(c.feature).label}</strong>:{" "}
                            <span className="text-[var(--text-muted)]">{c.before ? "Diizinkan" : "Ditolak"}</span> &rarr;{" "}
                            <span className={c.after ? "text-[var(--success-text)] font-semibold" : "text-[var(--danger-text)] font-semibold"}>
                              {c.after ? "Diizinkan" : "Ditolak"}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                ))}
              </div>

              <label className="text-xs font-medium">
                Alasan Audit Massal (wajib)
                <input
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  maxLength={500}
                  placeholder="Contoh: Aktivasi paket operasional UMKM"
                />
              </label>

              {applyBusy && (
                <div className="text-xs text-[var(--text-muted)] tabular-nums">
                  Menerapkan {progress.done} / {progress.total}…
                </div>
              )}

              <button
                type="button"
                className="btn-primary text-xs w-fit"
                disabled={applyBusy || !reason.trim()}
                onClick={() => void applyDiffRows()}
              >
                {applyBusy ? "Menerapkan…" : `Terapkan ke ${selectedUserIds.length} Pengguna`}
              </button>
            </div>
          )}

          {applyNotice && (
            <p role="status" className="text-xs font-medium text-[var(--success-text)] m-0">
              {applyNotice}
            </p>
          )}
        </section>
      </div>
    </main>
  );
}
