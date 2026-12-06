"use client";

import type { AiPreferences } from "./intelligence-chat-sse";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Calculator,
  Check,
  ExternalLink,
  Globe,
  Monitor,
  Moon,
  Palette,
  Share2,
  SlidersHorizontal,
  Sparkles,
  Store,
  Sun,
} from "lucide-react";
import {
  api,
  formatUserError,
  type AIReviewItem,
  type Offering,
  type Workspace,
  type WorkspaceProfile,
} from "./client";
import { ActionForm, idr } from "./business-submenus";
import { CreativeImageStudio } from "./creative-image-studio";
import { IntelligenceWorkspace } from "./intelligence/intelligence-workspace";
import { HelpTip } from "./glossary";
import { Panel } from "./panel";
import { THEME_PRESETS, type ThemeMode, useTheme } from "./theme";

export type StudioId =
  | "business"
  | "intelligence"
  | "worksheet"
  | "creative"
  | "settings";

export function IntelligenceStudioView({
  submenu,
  workspace,
  actorId,
  token,
  offerings,
  aiEnabled = true,
  aiConsent = false,
  aiPreferences,
  aiReview,
  loadingReview,
  reviewError,
  onRunAiReview,
  hasReport,
}: {
  submenu: "ai-review" | "simulasi" | "benchmark";
  workspace: Workspace;
  actorId: string;
  token: string;
  offerings: Offering[];
  aiEnabled?: boolean;
  aiConsent?: boolean;
  aiPreferences?: AiPreferences;
  aiReview?: AIReviewItem;
  loadingReview: boolean;
  reviewError: string;
  onRunAiReview: () => void;
  hasReport: boolean;
}) {
  const path = `workspaces/${workspace.workspace_id}`;
  const [simOfferingId, setSimOfferingId] = useState(offerings[0]?.offering_id ?? "");
  const [simPrice, setSimPrice] = useState("15000");
  const [simDiscount, setSimDiscount] = useState("0");
  const [fixedCost, setFixedCost] = useState("500000");
  const [simResult, setSimResult] = useState<{
    selling_price_idr: number;
    net_price_idr: number;
    unit_cost_idr: number | null;
    gross_delta_idr: number | null;
    margin_percent: number | null;
    markup_percent: number | null;
    simulation_note: string;
  } | null>(null);
  const [simBusy, setSimBusy] = useState(false);
  const [simError, setSimError] = useState("");
  const simRunning = useRef(false);

  const [snapshots, setSnapshots] = useState<{ snapshot_id: string; commodity_label: string; price_idr: number; unit: string; source_label: string; observed_at: string }[]>([]);
  const [benchOfferingId, setBenchOfferingId] = useState(offerings[0]?.offering_id ?? "");
  const [benchSnapId, setBenchSnapId] = useState("");
  const [benchResult, setBenchResult] = useState<{
    offering_price_idr: number;
    benchmark_price_idr: number;
    delta_idr: number;
    delta_percent: number;
    position: string;
    source_label: string;
  } | null>(null);
  const [benchBusy, setBenchBusy] = useState(false);
  const [benchError, setBenchError] = useState("");
  const benchRunning = useRef(false);

  useEffect(() => {
    if (offerings.length && !simOfferingId) setSimOfferingId(offerings[0].offering_id);
    if (offerings.length && !benchOfferingId) setBenchOfferingId(offerings[0].offering_id);
  }, [offerings, simOfferingId, benchOfferingId]);

  const effectiveSubmenu = submenu;

  useEffect(() => {
    if (effectiveSubmenu !== "benchmark") return;
    api<{ items: typeof snapshots }>(`${path}/price-benchmarks/snapshots`, token)
      .then((res) => {
        setSnapshots(res.items);
        setBenchSnapId((prev) => prev || res.items[0]?.snapshot_id || "");
      })
      .catch((err) => setBenchError(formatUserError(err)));
  }, [submenu, path, token]);

  async function runSimulation(e: FormEvent) {
    e.preventDefault();
    if (simRunning.current) return;
    simRunning.current = true;
    setSimBusy(true);
    setSimError("");
    try {
      const res = await api<{ item: typeof simResult }>(`${path}/simulations`, token, {
        ...(simOfferingId ? { offering_id: simOfferingId } : {}),
        simulated_price_idr: Number(simPrice),
        discount_percent: Number(simDiscount),
      });
      setSimResult(res.item);
    } catch (err) {
      setSimError(formatUserError(err));
    } finally {
      simRunning.current = false;
      setSimBusy(false);
    }
  }

  async function runBenchmark(e: FormEvent) {
    e.preventDefault();
    if (benchRunning.current) return;
    benchRunning.current = true;
    setBenchBusy(true);
    setBenchError("");
    try {
      const res = await api<{ item: typeof benchResult }>(`${path}/price-benchmarks/compare`, token, {
        offering_id: benchOfferingId,
        source_kind: "transcribed_official",
        snapshot_id: benchSnapId,
      });
      setBenchResult(res.item);
    } catch (err) {
      setBenchError(formatUserError(err));
    } finally {
      benchRunning.current = false;
      setBenchBusy(false);
    }
  }

  const cm = simResult && simResult.gross_delta_idr !== null ? simResult.gross_delta_idr : null;
  const fixedNum = Number(fixedCost) || 0;
  const bepUnits = cm && cm > 0 ? Math.ceil(fixedNum / cm) : null;

  return (
    <div className="grid gap-5">
      {!aiEnabled && effectiveSubmenu === "ai-review" && (
        <p role="status" className="text-sm text-[var(--text-muted)]">AI belum tersedia pada lingkungan ini.</p>
      )}

      {aiEnabled && effectiveSubmenu === "ai-review" && (
        <IntelligenceWorkspace
          workspace={workspace}
          actorId={actorId}
          token={token}
          aiConsent={aiConsent}
            aiPreferences={aiPreferences}
          offerings={offerings}
          aiReview={aiReview}
          loadingReview={loadingReview}
          reviewError={reviewError}
          onRunAiReview={onRunAiReview}
          hasReport={hasReport}
        />
      )}

      {effectiveSubmenu === "simulasi" && (
        <div className="bento-grid-12">
          <div className="col-span-5">
            <Panel title="Simulasi Harga &amp; BEP">
              <p className="text-xs text-[var(--text-muted)] mb-3">
                Hasil simulasi tidak mengubah harga katalog maupun catatan penjualan aktual.{" "}
                <HelpTip term="BEP" /> <HelpTip term="Margin" />
              </p>
              <form onSubmit={runSimulation} className="grid gap-3">
                <label>
                  Produk Referensi (opsional)
                  <select value={simOfferingId} onChange={(e) => setSimOfferingId(e.target.value)}>
                    <option value="">Tanpa produk (simulasi manual)</option>
                    {offerings.map((o) => (
                      <option key={o.offering_id} value={o.offering_id}>
                        {o.name} (Harga saat ini {idr(o.unit_price_idr)})
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Simulasi Harga Jual (Rp)
                  <input type="number" min="0" step="1" required value={simPrice} onChange={(e) => setSimPrice(e.target.value)} />
                </label>
                <label>
                  Simulasi Diskon (%)
                  <input type="number" min="0" max="100" step="0.1" value={simDiscount} onChange={(e) => setSimDiscount(e.target.value)} />
                </label>
                <label>
                  Estimasi Biaya Tetap Periode / Sewa &amp; Gaji (Rp)
                  <input type="number" min="0" step="1" value={fixedCost} onChange={(e) => setFixedCost(e.target.value)} />
                </label>
                <button type="submit" disabled={simBusy}>
                  <Calculator size={16} aria-hidden />
                  {simBusy ? "Menghitung…" : "Hitung Simulasi"}
                </button>
              </form>
              {simError && <p role="alert" className="text-sm mt-2">{simError}</p>}
            </Panel>
          </div>

          <div className="col-span-7">
            <Panel title="Hasil Simulasi (Non-Ledger)">
              {!simResult ? (
                <div className="state-box empty">
                  <p className="text-sm font-medium">Belum ada simulasi dijalankan.</p>
                  <p className="text-xs text-[var(--text-muted)]">Masukkan harga dan diskon simulasi untuk melihat margin, markup, dan titik impas (BEP).</p>
                </div>
              ) : (
                <div className="grid gap-4">
                  <div className="flex items-center gap-2">
                    <span className="status-pill info">Mode Simulasi — Tidak Mengubah Ledger</span>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                    <div className="kpi-card">
                      <span className="text-xs text-[var(--text-muted)]">Harga Bersih</span>
                      <span className="kpi-value tabular-nums">{idr(simResult.net_price_idr)}</span>
                    </div>
                    <div className="kpi-card">
                      <span className="text-xs text-[var(--text-muted)]">Margin <HelpTip term="Margin" /></span>
                      <span className="kpi-value tabular-nums">
                        {simResult.margin_percent !== null ? `${simResult.margin_percent}%` : "Belum dinilai"}
                      </span>
                    </div>
                    <div className="kpi-card">
                      <span className="text-xs text-[var(--text-muted)]">Markup</span>
                      <span className="kpi-value tabular-nums">
                        {simResult.markup_percent !== null ? `${simResult.markup_percent}%` : "Belum dinilai"}
                      </span>
                    </div>
                  </div>
                  <div className="p-3 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)]">
                    <div className="text-xs font-semibold flex items-center gap-1.5">
                      Estimasi Titik Impas (BEP) <HelpTip term="BEP" />
                    </div>
                    <p className="text-sm font-bold tabular-nums mt-1 m-0">
                      {bepUnits !== null
                        ? `${bepUnits.toLocaleString("id-ID")} unit terjual untuk menutup biaya tetap ${idr(fixedNum)}`
                        : "Margin kontribusi belum tersedia atau ≤ Rp0 (tidak ada BEP terhingga)."}
                    </p>
                  </div>
                  <p className="text-xs text-[var(--text-muted)] m-0">{simResult.simulation_note}</p>
                </div>
              )}
            </Panel>
          </div>
        </div>
      )}

      {effectiveSubmenu === "benchmark" && (
        <div className="bento-grid-12">
          <div className="col-span-5">
            <Panel title="Bandingkan Harga Pasar">
              {!offerings.length ? (
                <p className="text-xs text-[var(--text-muted)]">Tambahkan produk terlebih dahulu di Business Studio.</p>
              ) : (
                <form onSubmit={runBenchmark} className="grid gap-3">
                  <label>
                    Produk Anda
                    <select value={benchOfferingId} onChange={(e) => setBenchOfferingId(e.target.value)}>
                      {offerings.map((o) => (
                        <option key={o.offering_id} value={o.offering_id}>
                          {o.name} ({idr(o.unit_price_idr)}/{o.unit})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Referensi Harga Pasar
                    <select value={benchSnapId} onChange={(e) => setBenchSnapId(e.target.value)}>
                      {snapshots.map((s) => (
                        <option key={s.snapshot_id} value={s.snapshot_id}>
                          {s.commodity_label} — {idr(s.price_idr)}/{s.unit} ({s.source_label})
                        </option>
                      ))}
                    </select>
                  </label>
                  <button type="submit" disabled={benchBusy || !benchOfferingId || !benchSnapId}>
                    {benchBusy ? "Membandingkan…" : "Bandingkan Harga"}
                  </button>
                </form>
              )}
              {benchError && <p role="alert" className="text-sm mt-2">{benchError}</p>}
            </Panel>
          </div>
          <div className="col-span-7">
            <Panel title="Hasil Perbandingan Harga">
              {!benchResult ? (
                <div className="state-box empty">
                  <p className="text-xs text-[var(--text-muted)]">Pilih produk dan snapshot referensi pasar untuk melihat selisih harga.</p>
                </div>
              ) : (
                <div className="grid gap-3">
                  <div className="grid grid-cols-3 gap-3">
                    <div className="kpi-card">
                      <span className="text-xs text-[var(--text-muted)]">Harga Anda</span>
                      <span className="kpi-value tabular-nums">{idr(benchResult.offering_price_idr)}</span>
                    </div>
                    <div className="kpi-card">
                      <span className="text-xs text-[var(--text-muted)]">Referensi Pasar</span>
                      <span className="kpi-value tabular-nums">{idr(benchResult.benchmark_price_idr)}</span>
                    </div>
                    <div className="kpi-card">
                      <span className="text-xs text-[var(--text-muted)]">Selisih</span>
                      <span className="kpi-value tabular-nums">{benchResult.delta_percent}%</span>
                    </div>
                  </div>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Sumber: <strong>{benchResult.source_label}</strong> · Posisi: <strong>{benchResult.position}</strong>
                  </p>
                </div>
              )}
            </Panel>
          </div>
        </div>
      )}
    </div>
  );
}

export function CreativeStudioView({
  submenu,
  workspace,
  actorId,
  token,
  offerings,
  aiEnabled = true,
  aiConsent = false,
  canWrite,
}: {
  submenu: "aset" | "draft";
  workspace: Workspace;
  actorId: string;
  token: string;
  offerings: Offering[];
  aiEnabled?: boolean;
  aiConsent?: boolean;
  canWrite: boolean;
}) {
  const path = `workspaces/${workspace.workspace_id}`;
  const [assets, setAssets] = useState<{ asset_id: string; title: string; license_status: string; origin: string }[]>([]);
  const [drafts, setDrafts] = useState<{ draft_id: string; title: string; headline: string; caption: string; status: string; version: number }[]>([]);
  const [previewUrl, setPreviewUrl] = useState("");
  const [draftQuery, setDraftQuery] = useState("");
  const [draftFilter, setDraftFilter] = useState("draft");
  const [draftAction, setDraftAction] = useState<{ id: string; action: "edit" | "archive" | "restore" } | null>(null);
  const activeDraft = drafts.find((draft) => draft.draft_id === draftAction?.id);
  const [copyStatus, setCopyStatus] = useState("");
  const visibleDrafts = drafts.filter(({ title, headline, caption, status }) =>
    status === draftFilter && `${title} ${headline} ${caption}`.toLocaleLowerCase().includes(draftQuery.trim().toLocaleLowerCase()),
  );
  const [previewBusyId, setPreviewBusyId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [rev, setRev] = useState(0);
  const previewRunning = useRef(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      api<{ items: typeof assets }>(`${path}/creative-assets`, token),
      api<{ items: typeof drafts }>(`${path}/creative-drafts`, token),
    ])
      .then(([a, d]) => {
        if (!active) return;
        setAssets(a.items);
        setDrafts(d.items);
        setError("");
      })
      .catch((err) => {
        if (active) setError(formatUserError(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [path, token, rev]);

  async function previewDraft(draftId: string) {
    if (previewRunning.current) return;
    previewRunning.current = true;
    setPreviewBusyId(draftId);
    setError("");
    try {
      const res = await api<{ item: { preview_data_url: string } }>(
        `${path}/creative-drafts/${draftId}/preview`,
        token,
        { format: "svg" },
      );
      setPreviewUrl(res.item.preview_data_url);
    } catch (err) {
      setError(formatUserError(err));
    } finally {
      previewRunning.current = false;
      setPreviewBusyId("");
    }
  }

  return (
    <div className="grid gap-5">
      {error && <p role="alert" className="auth-alert error">{error}</p>}

      {submenu === "aset" ? (
        <Panel title="Aset Visual Berlisensi">
          {loading ? (
            <div className="grid gap-3 sm:grid-cols-3" aria-busy="true">
              <div className="skeleton h-24 rounded-xl" />
              <div className="skeleton h-24 rounded-xl" />
              <div className="skeleton h-24 rounded-xl" />
            </div>
          ) : error ? (
            <div className="state-box error">
              <p className="text-sm">{error}</p>
              <button type="button" className="btn-secondary" onClick={() => setRev((n) => n + 1)}>
                Coba lagi
              </button>
            </div>
          ) : !assets.length ? (
            <div className="state-box empty"><p className="text-xs">Belum ada aset visual tersedia.</p></div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-3">
              {assets.map((a) => (
                <div key={a.asset_id} className="kpi-card">
                  <div className="flex items-center justify-between gap-2">
                    <Palette size={16} className="text-[var(--brand)]" aria-hidden />
                    <span className="status-pill ok">{a.license_status}</span>
                  </div>
                  <strong className="text-sm">{a.title}</strong>
                  <span className="text-xs text-[var(--text-muted)]">Sumber: {a.origin}</span>
                </div>
              ))}
            </div>
          )}
        </Panel>
      ) : (
        <div className="grid gap-5">
          {aiEnabled && (
            <CreativeImageStudio workspaceId={workspace.workspace_id} accountId={actorId} token={token} offerings={offerings} aiConsent={aiConsent} />
          )}

          <div className="bento-grid-12">
          {canWrite && <div className="col-span-5">
            <Panel title="Buat Draft Poster Promosi">
              {loading ? (
                <p role="status" className="text-xs text-[var(--text-muted)]">Memuat aset visual…</p>
              ) : error ? (
                <div className="state-box error">
                  <p className="text-xs">{error}</p>
                  <button type="button" className="btn-secondary" onClick={() => setRev((n) => n + 1)}>
                    Muat ulang aset
                  </button>
                </div>
              ) : !assets.length ? (
                <div className="state-box empty">
                  <p className="text-xs text-[var(--text-muted)]">Belum ada aset visual berlisensi yang tersedia.</p>
                </div>
              ) : (
                <ActionForm
                  label="Simpan Draft Poster"
                  onSubmit={async (fd) => {
                    await api(`${path}/creative-drafts`, token, {
                      title: String(fd.get("title") ?? ""),
                      headline: String(fd.get("headline") ?? ""),
                      caption: String(fd.get("caption") ?? ""),
                      asset_id: String(fd.get("asset_id") ?? assets[0]?.asset_id),
                      ...(fd.get("offering_id") ? { offering_id: String(fd.get("offering_id")) } : {}),
                    }, crypto.randomUUID());
                    setRev((n) => n + 1);
                  }}
                >
                  <label>Judul Draft<input name="title" required placeholder="Promo Akhir Pekan" /></label>
                  <label>Headline Poster<input name="headline" required placeholder="Hemat 20% Menu Favorit" /></label>
                  <label>
                    Aset Visual
                    <select name="asset_id">
                      {assets.map((a) => (
                        <option key={a.asset_id} value={a.asset_id}>{a.title}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Produk Terkait (opsional)
                    <select name="offering_id" defaultValue="">
                      <option value="">Umum</option>
                      {offerings.map((o) => (
                        <option key={o.offering_id} value={o.offering_id}>{o.name}</option>
                      ))}
                    </select>
                  </label>
                  <label>Caption Promosi<textarea name="caption" rows={3} placeholder="Tulis caption singkat..." /></label>
                </ActionForm>
              )}
            </Panel>
            {aiEnabled && !!offerings.length && !!assets.length && (
              <Panel title="Caption AI">
                <ActionForm label="Buat caption AI" onSubmit={async (fields) => {
                  await api(`${path}/creative-drafts/caption`, token, {
                    offering_id: String(fields.get("offering_id")),
                    asset_id: String(fields.get("asset_id")),
                    tone: String(fields.get("tone")),
                  }, crypto.randomUUID(), "POST", { aiConsent });
                  setRev((value) => value + 1);
                }}>
                  <label>Produk untuk caption
                    <select name="offering_id">{offerings.map((item) => <option key={item.offering_id} value={item.offering_id}>{item.name}</option>)}</select>
                  </label>
                  <label>Aset untuk caption
                    <select name="asset_id">{assets.map((item) => <option key={item.asset_id} value={item.asset_id}>{item.title}</option>)}</select>
                  </label>
                  <label>Gaya caption
                    <select name="tone"><option value="friendly">Ramah</option><option value="direct">Langsung</option></select>
                  </label>
                </ActionForm>
              </Panel>
            )}
          </div>}

          <div className="col-span-7 grid gap-4 content-start">
            <Panel title="Daftar Draft Creative">
              <label>Cari draft<input type="search" value={draftQuery} onChange={(event) => setDraftQuery(event.target.value)} /></label>
              <label>Status draft<select value={draftFilter} onChange={(event) => setDraftFilter(event.target.value)}><option value="draft">Aktif</option><option value="archived">Arsip</option></select></label>
              {activeDraft && draftAction && (
                <ActionForm key={`${draftAction.id}:${draftAction.action}`} label="Simpan perubahan draft" onSubmit={async (fields) => {
                  const base = `${path}/creative-drafts/${activeDraft.draft_id}`;
                  if (draftAction.action === "edit") {
                    await api(base, token, { caption: String(fields.get("caption")), expected_version: activeDraft.version }, undefined, "PUT");
                  } else {
                    await api(`${base}/${draftAction.action}`, token, { reason: String(fields.get("reason")) });
                  }
                  setDraftAction(null);
                  setPreviewUrl("");
                  setRev((value) => value + 1);
                }}>
                  <strong>{activeDraft.title}</strong>
                  {draftAction.action === "edit"
                    ? <label>Ubah caption dan hashtag<textarea name="caption" rows={4} maxLength={1400} defaultValue={activeDraft.caption} /></label>
                    : <label>Alasan {draftAction.action === "archive" ? "arsip" : "pemulihan"}<textarea name="reason" required maxLength={300} /></label>}
                  <button type="button" className="btn-secondary" onClick={() => setDraftAction(null)}>Batal</button>
                </ActionForm>
              )}
              {copyStatus && <p role="status">{copyStatus}</p>}
              {!visibleDrafts.length ? (
                <div className="state-box empty"><p className="text-xs">Belum ada draft poster tersimpan.</p></div>
              ) : (
                <ul className="grid gap-2.5">
                  {visibleDrafts.map((d) => (
                    <li key={d.draft_id} className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)]">
                      <div>
                        <div className="text-sm font-semibold">{d.title}</div>
                        <div className="text-xs text-[var(--text-muted)]">{d.headline} · v{d.version}</div>
                      </div>
                      {d.caption && <button type="button" className="btn-secondary text-xs" onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(d.caption);
                          setCopyStatus("Caption disalin.");
                        } catch {
                          setCopyStatus("Caption gagal disalin.");
                        }
                      }}>Salin caption</button>}
                      {canWrite && <button type="button" className="btn-secondary text-xs" onClick={() => setDraftAction({ id: d.draft_id, action: d.status === "archived" ? "restore" : "archive" })}>{d.status === "archived" ? "Pulihkan draft" : "Arsipkan draft"}</button>}
                      {canWrite && d.status === "draft" && <button type="button" className="btn-secondary text-xs" onClick={() => setDraftAction({ id: d.draft_id, action: "edit" })}>Edit caption</button>}
                      {canWrite && d.status === "draft" && <button
                        type="button"
                        className="btn-secondary text-xs"
                        disabled={previewBusyId === d.draft_id}
                        onClick={() => previewDraft(d.draft_id)}
                      >
                        {previewBusyId === d.draft_id ? "Memuat…" : "Pratinjau SVG"}
                      </button>}
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
            {previewUrl && (
              <Panel title="Pratinjau Poster">
                <img src={previewUrl} alt="Pratinjau poster draft" className="max-w-full rounded-xl border border-[var(--border)]" />
              </Panel>
            )}
          </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function CommerceStudioView({
  submenu,
  workspace,
  token,
  offerings,
}: {
  submenu: "katalog" | "kanal";
  workspace: Workspace;
  token: string;
  offerings: Offering[];
}) {
  const path = `workspaces/${workspace.workspace_id}`;
  const [catalog, setCatalog] = useState<{
    draft: { version_id: string } | null;
    public_path: string | null;
  } | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const catalogRunning = useRef(false);

  useEffect(() => {
    api<{ item: typeof catalog }>(`${path}/catalog`, token)
      .then((res) => setCatalog(res.item))
      .catch((err) => setError(formatUserError(err)));
  }, [path, token]);

  useEffect(() => {
    if (offerings.length && !selectedIds.length) {
      setSelectedIds(offerings.slice(0, 5).map((o) => o.offering_id));
    }
  }, [offerings, selectedIds.length]);

  async function previewCatalog() {
    if (catalogRunning.current) return;
    catalogRunning.current = true;
    setBusy(true);
    setError("");
    try {
      const res = await api<{
        item: { draft: { version_id: string } | null; public_path: string | null };
      }>(`${path}/catalog/preview`, token, {
        offering_ids: selectedIds,
      });
      setCatalog({
        draft: res.item.draft ? { version_id: res.item.draft.version_id } : null,
        public_path: res.item.public_path ?? null,
      });
    } catch (err) {
      setError(formatUserError(err));
    } finally {
      catalogRunning.current = false;
      setBusy(false);
    }
  }

  async function publishCatalog() {
    if (!catalog?.draft?.version_id || catalogRunning.current) return;
    catalogRunning.current = true;
    setBusy(true);
    setError("");
    try {
      const res = await api<{ item: { public_path: string } }>(`${path}/catalog/publish`, token, {
        version_id: catalog.draft.version_id,
      });
      setCatalog((prev) => ({ draft: prev?.draft ?? null, public_path: res.item.public_path }));
    } catch (err) {
      setError(formatUserError(err));
    } finally {
      catalogRunning.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-5">
      <div>
        <h1 className="m-0">Commerce Studio</h1>
        <p className="text-sm text-[var(--text-muted)] m-0 mt-1">
          Kelola katalog publik produk/jasa dan pantau kesiapan kanal marketplace.
        </p>
      </div>
      {error && <p role="alert" className="auth-alert error">{error}</p>}

      {submenu === "katalog" ? (
        <Panel title="Publikasi Katalog Usaha">
          {!offerings.length ? (
            <div className="state-box empty">
              <p className="text-xs text-[var(--text-muted)]">Tambahkan minimal 1 produk/jasa di Business Studio untuk membuat katalog.</p>
            </div>
          ) : (
            <div className="grid gap-4">
              <p className="text-xs text-[var(--text-muted)] m-0">
                Pilih item katalog yang akan disertakan pada pratinjau katalog publik:
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                {offerings.map((o) => {
                  const checked = selectedIds.includes(o.offering_id);
                  return (
                    <label key={o.offering_id} className="capability-toggle">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setSelectedIds((prev) =>
                            e.target.checked ? [...prev, o.offering_id] : prev.filter((x) => x !== o.offering_id),
                          )
                        }
                      />
                      <span className="text-xs">
                        <strong className="block">{o.name}</strong>
                        {idr(o.unit_price_idr)}/{o.unit}
                      </span>
                    </label>
                  );
                })}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button type="button" disabled={busy || !selectedIds.length} onClick={previewCatalog}>
                  <Store size={15} aria-hidden /> Buat Pratinjau Katalog
                </button>
                {catalog?.draft?.version_id && (
                  <button type="button" className="btn-secondary" disabled={busy} onClick={publishCatalog}>
                    <Globe size={15} aria-hidden /> Terbitkan Katalog
                  </button>
                )}
              </div>
              {catalog?.public_path && (
                <div className="p-3 rounded-xl bg-[var(--success-bg)] border border-[var(--success-border)] text-xs text-[var(--success-text)] flex items-center gap-2">
                  <Check size={15} aria-hidden />
                  <span>Path katalog aktif: <code>{catalog.public_path}</code></span>
                </div>
              )}
            </div>
          )}
        </Panel>
      ) : (
        <Panel title="Status Kanal Marketplace">
          <div className="grid gap-3 sm:grid-cols-3">
            {["Shopee", "Tokopedia", "TikTok Shop"].map((ch) => (
              <div key={ch} className="kpi-card">
                <div className="flex items-center justify-between">
                  <strong className="text-sm">{ch}</strong>
                  <span className="status-pill neutral">Belum terhubung</span>
                </div>
                <p className="text-xs text-[var(--text-muted)] m-0">
                  Integrasi API resmi membutuhkan otorisasi akun merchant dan persetujuan mitra.
                </p>
              </div>
            ))}
          </div>
        </Panel>
      )}
    </div>
  );
}

export function SocialStudioView({ workspace, token }: { workspace: Workspace; token: string }) {
  const [drafts, setDrafts] = useState<{ draft_id: string; title: string; headline: string; caption: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [rev, setRev] = useState(0);
  const [copiedId, setCopiedId] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    api<{ items: typeof drafts }>(`workspaces/${workspace.workspace_id}/creative-drafts`, token)
      .then((res) => {
        if (!active) return;
        setDrafts(res.items);
        setError("");
      })
      .catch((err) => {
        if (!active) return;
        setDrafts([]);
        setError(formatUserError(err, "Gagal memuat draft konten sosial."));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [workspace.workspace_id, token, rev]);

  return (
    <div className="grid gap-5">
      <div>
        <h1 className="m-0">Social Studio</h1>
        <p className="text-sm text-[var(--text-muted)] m-0 mt-1">
          Persiapan konten &amp; caption lintas kanal sosial. Publikasi otomatis belum aktif (human-in-the-loop).
        </p>
      </div>

      <div className="bento-card bg-[var(--info-bg)] border-[var(--info-border)]">
        <p className="text-xs text-[var(--info-text)] m-0">
          Koneksi langsung ke Instagram, TikTok, dan WhatsApp Business memerlukan izin API resmi. Anda dapat menyalin caption
          dari draft Creative Studio di bawah ini untuk distribusi manual.
        </p>
      </div>

      <Panel title="Draft Konten Siap Salin">
        {loading ? (
          <div className="grid gap-2" aria-busy="true">
            <div className="skeleton h-14 rounded-xl" />
            <div className="skeleton h-14 rounded-xl" />
          </div>
        ) : error ? (
          <div className="state-box error" role="alert">
            <p className="text-sm font-medium">{error}</p>
            <button type="button" className="btn-secondary" onClick={() => setRev((n) => n + 1)}>
              Coba lagi
            </button>
          </div>
        ) : !drafts.length ? (
          <div className="state-box empty">
            <Share2 size={20} className="text-[var(--text-muted)]" aria-hidden />
            <p className="text-sm font-medium">Belum ada draft konten.</p>
            <p className="text-xs text-[var(--text-muted)]">Buat draft poster/caption di Creative Studio terlebih dahulu.</p>
          </div>
        ) : (
          <div className="grid gap-3">
            {drafts.map((d) => (
              <div key={d.draft_id} className="p-3 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-sm font-semibold">{d.title}</div>
                  <p className="text-xs text-[var(--text-muted)] m-0 mt-0.5">{d.caption || d.headline}</p>
                </div>
                <button
                  type="button"
                  className="btn-secondary text-xs"
                  onClick={() => {
                    navigator.clipboard?.writeText(`${d.headline}\n\n${d.caption || ""}`);
                    setCopiedId(d.draft_id);
                  }}
                >
                  <ExternalLink size={14} aria-hidden />
                  {copiedId === d.draft_id ? "Tersalin!" : "Salin Teks"}
                </button>
              </div>
            ))}
          </div>
        )}
      </Panel>
    </div>
  );
}

export function PengaturanView({
  workspace,
  profile,
  token,
  onProfileUpdated,
  aiPreferences,
  onAiPreferencesUpdated,
  onCreateWorkspace,
}: {
  workspace?: Workspace;
  profile: WorkspaceProfile | null;
  token: string;
  onProfileUpdated: (p: WorkspaceProfile) => void;
  aiPreferences?: AiPreferences;
  onAiPreferencesUpdated?: (preferences: AiPreferences) => void;
  onCreateWorkspace: (data: FormData) => Promise<void>;
}) {
  const { preset, mode, resolvedMode, setPreset, setMode, primaryColor, accentColor, setCustomColors } = useTheme();
  const [draftPreset, setDraftPreset] = useState(preset);
  const [draftMode, setDraftMode] = useState(mode);
  const [draftPrimary, setDraftPrimary] = useState(primaryColor);
  const [draftAccent, setDraftAccent] = useState(accentColor);
  useEffect(() => { setDraftPreset(preset); setDraftMode(mode); setDraftPrimary(primaryColor); setDraftAccent(accentColor); }, [preset, mode, primaryColor, accentColor]);
  const themeDirty = draftPreset !== preset || draftMode !== mode || draftPrimary !== primaryColor || draftAccent !== accentColor;
  const draftPalette = THEME_PRESETS.find((item) => item.id === draftPreset)!;
  const draftSwatches = (draftMode === "system" ? resolvedMode : draftMode) === "dark" ? draftPalette.darkSwatches : draftPalette.swatches;
  const [sector, setSector] = useState(profile?.sector ?? "F&B / Perdagangan");
  const [businessModel, setBusinessModel] = useState<"goods" | "service" | "hybrid">(profile?.business_model ?? "hybrid");
  const [hasProduction, setHasProduction] = useState(profile?.has_production ?? false);
  const [hasInventory, setHasInventory] = useState(profile?.has_inventory ?? true);
  const [hasRawMaterials, setHasRawMaterials] = useState(profile?.has_raw_materials ?? false);
  const [hasExpiry, setHasExpiry] = useState(profile?.has_expiry ?? false);
  const [savingCap, setSavingCap] = useState(false);
  const [capMsg, setCapMsg] = useState("");
  const [capErr, setCapErr] = useState("");
  const capRunning = useRef(false);

  useEffect(() => {
    if (!profile) return;
    setSector(profile.sector);
    setBusinessModel(profile.business_model);
    setHasProduction(profile.has_production);
    setHasInventory(profile.has_inventory);
    setHasRawMaterials(profile.has_raw_materials);
    setHasExpiry(profile.has_expiry);
  }, [profile]);

  async function saveCapabilities(e: FormEvent) {
    e.preventDefault();
    if (!workspace || capRunning.current) return;
    capRunning.current = true;
    setSavingCap(true);
    setCapMsg("");
    setCapErr("");
    try {
      const res = await api<{ item: WorkspaceProfile }>(
        `workspaces/${workspace.workspace_id}/profile`,
        token,
        {
          sector,
          business_model: businessModel,
          has_production: hasProduction,
          has_inventory: hasInventory,
          has_raw_materials: hasRawMaterials,
          has_expiry: hasExpiry,
        },
        undefined,
        "PUT",
      );
      onProfileUpdated(res.item);
      setCapMsg("Pengaturan kapabilitas adaptif berhasil disimpan tanpa mengubah histori transaksi.");
    } catch (err) {
      setCapErr(formatUserError(err));
    } finally {
      capRunning.current = false;
      setSavingCap(false);
    }
  }

  return (
    <div className="grid gap-5">
      <div>
        <h1 className="m-0">Pengaturan Workspace &amp; Tampilan</h1>
        <p className="text-sm text-[var(--text-muted)] m-0 mt-1">
          Pilih tema warna, mode tampilan, serta sesuaikan modul adaptif usaha Anda.
        </p>
      </div>

      {aiPreferences && onAiPreferencesUpdated && (
        <Panel title="Preferensi Respons AI">
          <ActionForm label="Simpan preferensi AI" onSubmit={async (fields) => {
            const detail = fields.get("detail");
            if (detail !== "simple" && detail !== "standard" && detail !== "detailed") return;
            onAiPreferencesUpdated({ detail, instructions: String(fields.get("instructions") ?? "").trim() });
          }}>
            <label>Tingkat detail
              <select name="detail" defaultValue={aiPreferences.detail}>
                <option value="simple">Sederhana</option>
                <option value="standard">Standar</option>
                <option value="detailed">Mendetail</option>
              </select>
            </label>
            <label>Instruksi kustom
              <textarea name="instructions" rows={3} maxLength={1000} defaultValue={aiPreferences.instructions} />
            </label>
          </ActionForm>
        </Panel>
      )}
      <div className="bento-grid-12">
        <div className="col-span-6">
          <Panel title="Tema &amp; Tampilan Global">
            <div className="grid gap-4">
              <div>
                <span className="text-xs font-semibold text-[var(--text-muted)] block mb-2">Mode Warna</span>
                <div className="segmented-toggle" role="group" aria-label="Mode warna">
                  {(
                    [
                      ["light", "Terang", Sun],
                      ["dark", "Gelap", Moon],
                      ["system", "Sistem", Monitor],
                    ] as [ThemeMode, string, typeof Sun][]
                  ).map(([id, label, Icon]) => (
                    <button
                      key={id}
                      type="button"
                      className={`seg-btn ${draftMode === id ? "active" : ""}`}
                      aria-pressed={draftMode === id}
                      onClick={() => setDraftMode(id)}
                    >
                      <Icon size={13} aria-hidden /> {label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <span className="text-xs font-semibold text-[var(--text-muted)] block mb-2">Preset Tema</span>
                <div className="grid gap-3">
                  {THEME_PRESETS.map((p) => {
                    const active = draftPreset === p.id;
                    const pal = (draftMode === "system" ? resolvedMode : draftMode) === "dark" ? p.darkSwatches : p.swatches;
                    const [sidebarHex, primaryHex, canvasHex, surfaceHex, accentHex] = pal;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => setDraftPreset(p.id)}
                        aria-pressed={active}
                        className={`!flex !items-center !justify-between gap-3 !text-left !p-3 rounded-xl border transition-all ${
                          active
                            ? "!bg-[var(--selected-bg)] !border-[var(--focus-ring)] ring-2 ring-[var(--focus-ring)]/25 !text-[var(--text-primary)]"
                            : "!bg-[var(--surface-elevated)] !border-[var(--border)] !text-[var(--text-primary)] hover:!border-[var(--focus-ring)]"
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          {/* Mini Application Layout Preview */}
                          <div
                            aria-hidden="true"
                            className="w-16 h-11 rounded-lg overflow-hidden border border-[var(--border)] flex shrink-0"
                            style={{ background: canvasHex }}
                          >
                            <div className="w-4 h-full shrink-0" style={{ background: sidebarHex }} />
                            <div className="flex-1 p-1 flex flex-col gap-1">
                              <div className="h-1.5 w-8 rounded-full" style={{ background: surfaceHex }} />
                              <div className="flex gap-1 flex-1">
                                <div className="flex-1 rounded-sm" style={{ background: surfaceHex }} />
                                <div className="w-3 rounded-sm" style={{ background: accentHex }} />
                              </div>
                              <div className="h-1.5 w-5 rounded-full self-end" style={{ background: primaryHex }} />
                            </div>
                          </div>
                          <div className="min-w-0">
                            <div className="text-sm font-semibold flex items-center gap-1.5">
                              {p.label}
                              {active && <Check size={14} className="text-[var(--primary)]" aria-hidden />}
                            </div>
                            <div className="text-xs text-[var(--text-muted)] font-normal line-clamp-1">{p.desc}</div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {pal.map((hex, i) => (
                            <span
                              key={`${p.id}-${i}`}
                              className="w-3.5 h-3.5 rounded-full border border-[var(--border)]"
                              style={{ background: hex }}
                            />
                          ))}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="flex flex-wrap gap-3">
                <label>Warna utama <input aria-label="Warna utama" type="color" value={draftPrimary || draftSwatches[1]} onChange={(event) => setDraftPrimary(event.target.value)} /></label>
                <label>Warna aksen <input aria-label="Warna aksen" type="color" value={draftAccent || draftSwatches[4]} onChange={(event) => setDraftAccent(event.target.value)} /></label>
              </div>
              <div aria-label="Pratinjau tema" className="overflow-hidden rounded-md border text-xs" style={{ background: draftSwatches[2], color: draftMode === "dark" || (draftMode === "system" && resolvedMode === "dark") ? "#ffffff" : "#111111" }}>
                <div className="flex min-h-28"><div className="w-20 p-2 text-white" style={{ background: draftSwatches[0], textShadow: "0 1px 2px #000" }}>Sidebar</div><div className="grid flex-1 gap-2 p-2"><span>Tampilan workspace</span><div className="flex gap-2"><span className="rounded px-2 py-1" style={{ background: draftPrimary || draftSwatches[1], color: "#fff", textShadow: "0 1px 2px #000" }}>Tombol</span><span className="rounded border px-2 py-1" style={{ background: draftSwatches[3] }}>Input</span><span style={{ color: draftAccent || draftSwatches[4] }}>● Status</span></div><div className="rounded border p-1" style={{ background: draftSwatches[3] }}>Tabel　│　Nilai<br />Spreadsheet　│　A1</div></div></div>
              </div>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Tindakan tema">
                <button type="button" onClick={() => { setPreset(draftPreset); setMode(draftMode); setCustomColors(draftPrimary, draftAccent); }} disabled={!themeDirty}>Terapkan tema</button>
                <button type="button" onClick={() => { setDraftPreset(preset); setDraftMode(mode); setDraftPrimary(primaryColor); setDraftAccent(accentColor); }} disabled={!themeDirty}>Batalkan</button>
                <button type="button" onClick={() => { setDraftPreset("ocean-blue"); setDraftMode("light"); setDraftPrimary(""); setDraftAccent(""); }}>Reset pilihan</button>
              </div>
            </div>
          </Panel>
        </div>

        <div className="col-span-6 grid gap-4 content-start">
          {workspace && (
            <Panel title={`Modul Adaptif — ${workspace.name}`}>
              <form onSubmit={saveCapabilities} className="grid gap-3">
                <label>
                  Sektor Usaha
                  <input type="text" required value={sector} onChange={(e) => setSector(e.target.value)} />
                </label>
                <label>
                  Model Operasional
                  <select value={businessModel} onChange={(e) => setBusinessModel(e.target.value as "goods" | "service" | "hybrid")}>
                    <option value="goods">Perdagangan Barang</option>
                    <option value="service">Jasa Murni</option>
                    <option value="hybrid">Barang &amp; Jasa</option>
                  </select>
                </label>
                <div className="capability-grid">
                  <label className="capability-toggle">
                    <input type="checkbox" checked={hasProduction} onChange={(e) => setHasProduction(e.target.checked)} />
                    <span className="text-xs font-semibold">Produksi / Racikan</span>
                  </label>
                  <label className="capability-toggle">
                    <input type="checkbox" checked={hasInventory} onChange={(e) => setHasInventory(e.target.checked)} />
                    <span className="text-xs font-semibold">Pelacakan Persediaan</span>
                  </label>
                  <label className="capability-toggle">
                    <input type="checkbox" checked={hasRawMaterials} onChange={(e) => setHasRawMaterials(e.target.checked)} />
                    <span className="text-xs font-semibold">Kelola Bahan Baku</span>
                  </label>
                  <label className="capability-toggle">
                    <input type="checkbox" checked={hasExpiry} onChange={(e) => setHasExpiry(e.target.checked)} />
                    <span className="text-xs font-semibold">Kedaluwarsa (FEFO)</span>
                  </label>
                </div>
                <button type="submit" disabled={savingCap}>
                  <SlidersHorizontal size={15} aria-hidden />
                  {savingCap ? "Menyimpan…" : "Simpan Pengaturan Adaptif"}
                </button>
                {capErr && <p role="alert" className="text-xs">{capErr}</p>}
                {capMsg && <p role="status" className="text-xs font-medium text-[var(--success-text)]">{capMsg}</p>}
              </form>
            </Panel>
          )}

          <Panel title="Tambah Ruang Kerja Usaha Baru">
            <ActionForm label="Buat ruang kerja" onSubmit={onCreateWorkspace}>
              <label>Nama usaha<input name="name" required /></label>
              <label>
                Jenis usaha
                <select name="type">
                  <option value="umkm_goods">Perdagangan barang</option>
                  <option value="umkm_service">Jasa</option>
                  <option value="umkm_hybrid">Barang dan jasa</option>
                </select>
              </label>
            </ActionForm>
          </Panel>
        </div>
      </div>
    </div>
  );
}
