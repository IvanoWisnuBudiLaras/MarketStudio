"use client";

import type { AiPreferences } from "./intelligence-chat-sse";
import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Calculator,
  Check,
  ExternalLink,
  Globe,
  Layers,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  Share2,
  Sparkles,
  Store,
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
import {
  LAYER_DEFAULTS,
  LAYER_LABELS,
  PosterDraftLayers,
  type LayerEntry,
  type LayerLayout,
  type LayerName,
} from "./poster-photo-layout";
import { PosterBackground } from "./poster-background";
import { IntelligenceWorkspace } from "./intelligence/intelligence-workspace";
import { HelpTip } from "./glossary";
import { Panel } from "./panel";
import { SettingsHub } from "./settings/SettingsHub";

export type StudioId =
  | "business"
  | "intelligence"
  | "worksheet"
  | "creative"
  | "settings"
  | "help";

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

  const [calcTab, setCalcTab] = useState<"simulasi" | "benchmark">(
    submenu === "benchmark" ? "benchmark" : "simulasi",
  );
  useEffect(() => {
    if (submenu === "simulasi" || submenu === "benchmark") {
      setCalcTab(submenu);
    }
  }, [submenu]);

  const effectiveSubmenu = submenu === "ai-review" ? "ai-review" : calcTab;

  useEffect(() => {
    if (effectiveSubmenu !== "benchmark") return;
    api<{ items: typeof snapshots }>(`${path}/price-benchmarks/snapshots`, token)
      .then((res) => {
        setSnapshots(res.items);
        setBenchSnapId((prev) => prev || res.items[0]?.snapshot_id || "");
      })
      .catch((err) => setBenchError(formatUserError(err)));
  }, [effectiveSubmenu, path, token]);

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
      {effectiveSubmenu !== "ai-review" && (
        <header className="ms-header-band">
          <div className="ms-header-inner">
            <div className="ms-title-row">
              <div>
                <h1 className="m-0">HPP &amp; BEP</h1>
                <p className="text-sm text-[var(--text-muted)] m-0 mt-1">
                  Simulasikan harga jual, margin, titik impas (BEP), serta bandingkan dengan referensi harga pasar tanpa mengubah catatan penjualan aktual.
                </p>
              </div>
            </div>
            <div className="ms-tabs-row">
              <div className="ms-tabs" role="tablist" aria-label="Analisis harga dan BEP">
                <button
                  type="button"
                  role="tab"
                  aria-selected={effectiveSubmenu === "simulasi"}
                  className={`ms-tab${effectiveSubmenu === "simulasi" ? " active" : ""}`}
                  onClick={() => setCalcTab("simulasi")}
                >
                  Simulasi Harga &amp; BEP
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={effectiveSubmenu === "benchmark"}
                  className={`ms-tab${effectiveSubmenu === "benchmark" ? " active" : ""}`}
                  onClick={() => setCalcTab("benchmark")}
                >
                  Pembanding Harga Pasar
                </button>
              </div>
            </div>
          </div>
        </header>
      )}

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
                <p className="text-xs text-[var(--text-muted)]">Tambahkan produk terlebih dahulu pada menu Produk &amp; Jasa.</p>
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
  const [assets, setAssets] = useState<{ asset_id: string; title: string; license_status: string; origin: string; asset_provenance?: { purpose?: string; offering_id?: string } }[]>([]);
  const [drafts, setDrafts] = useState<{ draft_id: string; title: string; headline: string; caption: string; status: string; version: number; price_label?: string; cta_text?: string; asset_source?: string; offering_id?: string; background_asset_id?: string; photo_layout?: { position: string; scale: number; x?: number; y?: number }; layer_layout?: Partial<Record<"title" | "headline" | "caption" | "price" | "cta" | "background" | "photo", { x: number; y: number; scale: number }>> | null }[]>([]);
  const [preview, setPreview] = useState<{
    path: string; id: string; url: string; format: "svg" | "png"; version: number; revision: string; sha256: string; temporary?: boolean;
  }>();
  const [exporting, setExporting] = useState(false);
  const activePath = useRef(path);
  activePath.current = path;
  const currentPreview = preview?.path === path ? preview : undefined;
  const [draftQuery, setDraftQuery] = useState("");
  const [draftFilter, setDraftFilter] = useState("draft");
  const [draftAction, setDraftAction] = useState<{ id: string; action: "edit" | "archive" | "restore" } | null>(null);
  const draftActionRef = useRef(draftAction);
  draftActionRef.current = draftAction;
  const activeDraft = drafts.find((draft) => draft.draft_id === draftAction?.id);
  const [copyStatus, setCopyStatus] = useState("");
  const [toolPanelOpen, setToolPanelOpen] = useState(true);
  const [toolTab, setToolTab] = useState<"poster" | "caption" | "aset">("poster");
  const [posterStep, setPosterStep] = useState<1 | 2>(1);
  const [canvasPreset, setCanvasPreset] = useState<"4:5" | "1:1" | "3:2" | "9:16" | "16:9">("4:5");
  const [selectedEditLayer, setSelectedEditLayer] = useState<LayerName>("headline");
  const [liveLayers, setLiveLayers] = useState<LayerLayout>({});
  const [externalLayerUpdate, setExternalLayerUpdate] = useState<{ seq: number; layer: LayerName; entry: LayerEntry } | null>(null);
  const [dragPreview, setDragPreview] = useState<{ layer: LayerName; entry: Required<LayerEntry> } | null>(null);
  const stageOverlayRef = useRef<HTMLDivElement | null>(null);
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

  async function previewDraft(draftId: string, format: "svg" | "png") {
    if (previewRunning.current) return;
    previewRunning.current = true;
    setPreviewBusyId(draftId);
    setPreview(undefined);
    setError("");
    try {
      const { item } = await api<{ item: {
        preview_data_url: string;
        preview_sha256: string;
        draft: { version: number; revision_hash: string };
      } }>(`${path}/creative-drafts/${draftId}/preview`, token, { format });
      if (activePath.current === path) setPreview({
        path, id: draftId, url: item.preview_data_url, format, version: item.draft.version,
        revision: item.draft.revision_hash, sha256: item.preview_sha256,
      });
    } catch (err) {
      setError(formatUserError(err));
    } finally {
      previewRunning.current = false;
      setPreviewBusyId("");
    }
  }

  async function previewChanges(draftId: string, version: number, changes: Record<string, unknown>) {
    if (previewRunning.current) return;
    const editSession = draftActionRef.current;
    previewRunning.current = true;
    setPreviewBusyId(draftId);
    setError("");
    try {
      const { item } = await api<{ item: { preview_data_url: string; preview_sha256: string;
        draft: { version: number; revision_hash: string } } }>(`${path}/creative-drafts/${draftId}/preview`, token,
        { format: "png", changes: { ...changes, expected_version: version } });
      if (activePath.current === path && draftActionRef.current === editSession && editSession?.id === draftId && editSession.action === "edit") setPreview({ path, id: draftId, url: item.preview_data_url,
        format: "png", version: item.draft.version, revision: item.draft.revision_hash,
        sha256: item.preview_sha256, temporary: true });
    } catch (err) {
      setError(formatUserError(err));
    } finally {
      previewRunning.current = false;
      setPreviewBusyId("");
    }
  }

  async function downloadPreview() {
    if (!currentPreview || currentPreview.temporary || exporting || previewRunning.current) return;
    setExporting(true);
    setError("");
    try {
      const headers = new Headers({ "Content-Type": "application/json" });
      if (token) headers.set("Authorization", `Bearer ${token}`);
      const response = await fetch(`/api/${path}/creative-drafts/${currentPreview.id}/export`, {
        method: "POST", headers, credentials: "same-origin", cache: "no-store",
        body: JSON.stringify({
          format: currentPreview.format, expected_version: currentPreview.version,
          expected_revision_hash: currentPreview.revision, preview_sha256: currentPreview.sha256,
        }),
      });
      if (!response.ok) {
        const details = await response.json().catch(() => null);
        throw new Error(details?.message ?? "Gagal mengekspor poster.");
      }
      const blob = await response.blob();
      if (activePath.current !== path) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `poster-${currentPreview.id}-v${currentPreview.version}.${currentPreview.format}`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      if (activePath.current === path) setError(formatUserError(err));
    } finally {
      setExporting(false);
    }
  }

  const aspectClass =
    canvasPreset === "4:5"
      ? "aspect-[4/5] max-w-[440px]"
      : canvasPreset === "1:1"
        ? "aspect-square max-w-[380px]"
        : canvasPreset === "3:2"
          ? "aspect-[3/2] max-w-[460px]"
          : canvasPreset === "9:16"
            ? "aspect-[9/16] max-h-[380px]"
            : "aspect-[16/9] max-w-[480px]";

  return (
    <div className="grid gap-3 lg:h-[calc(100dvh-104px)] min-h-[560px] flex flex-col">
      {error && (
        <div role="alert" className="auth-alert error m-0 flex flex-wrap items-center justify-between gap-2">
          <span>{error}</span>
          <div className="flex items-center gap-1.5">
            <button type="button" className="btn-secondary !px-2.5 !py-1 text-xs" onClick={() => { setError(""); setRev((r) => r + 1); }}>Coba lagi</button>
            <button type="button" className="link-btn text-xs" onClick={() => setError("")}>Tutup</button>
          </div>
        </div>
      )}

      {/* Top Canva-style Toolbar */}
      <div className="bento-card !py-2.5 !px-3.5 flex flex-wrap items-center justify-between gap-2 shrink-0">
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="m-0 text-sm font-bold text-[var(--text-primary)] mr-1">Desain &amp; Promosi</h1>
          <button
            type="button"
            className="btn-secondary text-xs"
            onClick={() => setToolPanelOpen((v) => !v)}
          >
            {toolPanelOpen ? <PanelLeftClose size={14} aria-hidden /> : <PanelLeftOpen size={14} aria-hidden />}
            <span>{toolPanelOpen ? "Tutup Panel Alat" : "Buka Panel Alat"}</span>
          </button>
          <div className="segmented-toggle" role="group" aria-label="Bingkai pratinjau">
            {(["4:5", "1:1", "3:2", "9:16", "16:9"] as const).map((ratio) => (
              <button
                key={ratio}
                type="button"
                className={`seg-btn ${canvasPreset === ratio ? "active" : ""}`}
                onClick={() => setCanvasPreset(ratio)}
              >
                {ratio}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
          <Layers size={14} aria-hidden />
          <span>Ruang Desain Promosi · {drafts.length} Draft · {assets.length} Aset</span>
        </div>
      </div>

      {/* 3-Pane Equal-Height Bento Body */}
      <div
        className={`grid flex-1 min-h-0 gap-3 items-stretch ${
          toolPanelOpen
            ? "grid-cols-1 lg:grid-cols-[300px_minmax(0,1fr)_320px]"
            : "grid-cols-1 lg:grid-cols-[minmax(0,1fr)_320px]"
        }`}
      >
        {/* Left Collapsible Tool Panel */}
        {toolPanelOpen && (
          <aside className="bento-card h-full flex flex-col min-h-0 overflow-hidden" aria-label="Panel Alat Creative">
            <div className="segmented-toggle mb-3 shrink-0" role="tablist" aria-label="Alat Creative">
              <button type="button" role="tab" aria-selected={toolTab === "poster"} className={`seg-btn ${toolTab === "poster" ? "active" : ""}`} onClick={() => setToolTab("poster")}>
                Poster
              </button>
              {aiEnabled && (
                <button type="button" role="tab" aria-selected={toolTab === "caption"} className={`seg-btn ${toolTab === "caption" ? "active" : ""}`} onClick={() => setToolTab("caption")}>
                  Caption AI
                </button>
              )}
              <button type="button" role="tab" aria-selected={toolTab === "aset"} className={`seg-btn ${toolTab === "aset" ? "active" : ""}`} onClick={() => setToolTab("aset")}>
                Aset ({assets.length})
              </button>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto pr-1">
              {toolTab === "poster" && canWrite && (
                !assets.length ? (
                  <div className="state-box empty">
                    <p className="text-xs text-[var(--text-muted)]">Belum ada aset visual berlisensi.</p>
                  </div>
                ) : (
                  <div className="grid gap-3">
                    <div className="grid gap-1">
                      <div className="flex items-center justify-between text-[11px] font-semibold text-[var(--text-secondary)]">
                        <span>Langkah {posterStep} dari 2</span>
                        <span>{posterStep === 1 ? "Judul & Aset" : "Produk & Caption"}</span>
                      </div>
                      <div className="h-1.5 w-full rounded-full bg-[var(--surface-muted)] overflow-hidden">
                        <div className="h-full rounded-full bg-[var(--primary)] transition-all" style={{ width: `${(posterStep / 2) * 100}%` }} />
                      </div>
                    </div>
                    <ActionForm
                      label="Simpan Draft Poster"
                      onSubmit={async (fd) => {
                        await api(`${path}/creative-drafts`, token, {
                          title: String(fd.get("title") ?? ""),
                          headline: String(fd.get("headline") ?? ""),
                          caption: String(fd.get("caption") ?? ""),
                          ...(fd.get("asset_id") === "catalog_photo"
                            ? { use_product_photo: true }
                            : { asset_id: String(fd.get("asset_id") ?? assets[0]?.asset_id) }),
                          price_label: String(fd.get("price_label") ?? ""),
                          cta_text: String(fd.get("cta_text") ?? ""),
                          ...(fd.get("offering_id") ? { offering_id: String(fd.get("offering_id")) } : {}),
                        }, crypto.randomUUID());
                        setPosterStep(1);
                        setRev((n) => n + 1);
                      }}
                    >
                      <div className={posterStep === 1 ? "grid gap-2.5" : "hidden"}>
                        <label>Judul Draft<input name="title" required placeholder="Promo Akhir Pekan" /></label>
                        <label>Headline Poster<input name="headline" required placeholder="Hemat 20% Menu Favorit" /></label>
                        <label>
                          Aset Visual
                          <select name="asset_id">
                            {offerings.length > 0 && <option value="catalog_photo">Foto asli produk dari katalog</option>}
                            {assets.filter((asset) => asset.asset_provenance?.purpose !== "poster_background").map((a) => (
                              <option key={a.asset_id} value={a.asset_id}>{a.title}</option>
                            ))}
                          </select>
                        </label>
                        <button type="button" className="btn-primary text-xs mt-1" onClick={() => setPosterStep(2)}>
                          Selanjutnya
                        </button>
                      </div>
                      <div className={posterStep === 2 ? "grid gap-2.5" : "hidden"}>
                        <label>
                          Produk terkait (wajib untuk foto katalog)
                          <select name="offering_id" defaultValue="">
                            <option value="">Umum</option>
                            {offerings.map((o) => (
                              <option key={o.offering_id} value={o.offering_id}>{o.name}</option>
                            ))}
                          </select>
                        </label>
                        <label>Caption Promosi<textarea name="caption" rows={3} maxLength={600} placeholder="Tulis caption singkat..." /></label>
                        <label>Harga atau diskon<input name="price_label" maxLength={60} /></label>
                        <label>Ajakan bertindak<input name="cta_text" maxLength={80} /></label>
                        <button type="button" className="btn-secondary text-xs" onClick={() => setPosterStep(1)}>
                          Kembali
                        </button>
                      </div>
                    </ActionForm>
                  </div>
                )
              )}

              {toolTab === "caption" && aiEnabled && !!offerings.length && !!assets.length && (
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
                    <select name="asset_id">{assets.filter((item) => !item.asset_id.startsWith("photo_off_")
                      && item.asset_provenance?.purpose !== "poster_background")
                      .map((item) => <option key={item.asset_id} value={item.asset_id}>{item.title}</option>)}</select>
                  </label>
                  <label>Gaya caption
                    <select name="tone"><option value="friendly">Ramah</option><option value="direct">Langsung</option></select>
                  </label>
                </ActionForm>
              )}

              {toolTab === "aset" && (
                <div className="grid gap-2.5">
                  {!assets.length ? (
                    <div className="state-box empty"><p className="text-xs">Belum ada aset visual tersedia.</p></div>
                  ) : assets.map((a) => (
                    <div key={a.asset_id} className="p-3 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] grid gap-1">
                      <div className="flex items-center justify-between gap-2">
                        <Palette size={15} className="text-[var(--brand)]" aria-hidden />
                        <span className="status-pill ok">{a.license_status}</span>
                      </div>
                      <strong className="text-xs">{a.title}</strong>
                      <span className="text-[11px] text-[var(--text-muted)]">Sumber: {a.origin}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </aside>
        )}

        {/* Center Focal Canvas Stage */}
        <section className="bento-card h-full flex flex-col min-h-0 overflow-hidden" aria-label="Kanvas Pratinjau">
          <div className="flex items-center justify-between gap-2 mb-2 shrink-0">
            <h2 className="m-0 text-sm font-bold text-[var(--text-primary)]">{currentPreview ? (currentPreview.temporary ? "Pratinjau perubahan terakhir · belum disimpan" : `Poster 4:5 · ${currentPreview.format.toUpperCase()}`) : `Kanvas Pratinjau (${canvasPreset})`}</h2>
            {currentPreview && (
              <div className="flex flex-wrap gap-2">
                {!currentPreview.temporary && <button type="button" className="btn-secondary text-xs" disabled={exporting} onClick={() => void downloadPreview()}>
                  {exporting ? "Mengekspor…" : `Unduh ${currentPreview.format.toUpperCase()}`}
                </button>}
                <button type="button" className="link-btn text-xs" onClick={() => setPreview(undefined)}>Bersihkan kanvas</button>
              </div>
            )}
          </div>
          <div className="ms-checkerboard flex-1 min-h-0 rounded-xl border border-dashed border-[var(--border)] flex items-center justify-center p-4 overflow-auto">
            {currentPreview ? (
              <div ref={stageOverlayRef} className={`relative ${aspectClass} w-full rounded-xl overflow-hidden border border-[var(--border)] shadow-sm`}>
                <img
                  src={currentPreview.url}
                  alt="Pratinjau poster draft"
                  className="w-full h-full object-contain block select-none pointer-events-none"
                />
                {draftAction?.action === "edit" && activeDraft && (
                  <div className="absolute inset-0" aria-label="Editor layer kanvas interaktif">
                    {(["title", "headline", "photo", "price", "cta", "caption", ...(activeDraft.asset_source === "catalog_photo" ? ["background"] : [])] as LayerName[]).map((layerKey) => {
                      const entry: Required<LayerEntry> =
                        dragPreview?.layer === layerKey
                          ? dragPreview.entry
                          : { ...LAYER_DEFAULTS[layerKey], ...(liveLayers[layerKey] ?? {}) };
                      const isSelected = selectedEditLayer === layerKey;
                      const startInteraction = (mode: "move" | "resize", e: React.PointerEvent<HTMLElement>) => {
                        e.stopPropagation();
                        e.preventDefault();
                        setSelectedEditLayer(layerKey);
                        const box = stageOverlayRef.current?.getBoundingClientRect();
                        if (!box || box.width <= 0 || box.height <= 0) return;
                        const startX = e.clientX;
                        const startY = e.clientY;
                        const origin = { ...entry };
                        let latest = { ...origin };
                        const onMove = (mv: PointerEvent) => {
                          const dxPct = Math.round(((mv.clientX - startX) / box.width) * 100);
                          const dyPct = Math.round(((mv.clientY - startY) / box.height) * 100);
                          latest = mode === "move"
                            ? {
                                ...origin,
                                x: Math.max(0, Math.min(100, origin.x + dxPct)),
                                y: Math.max(0, Math.min(100, origin.y + dyPct)),
                              }
                            : {
                                ...origin,
                                width: Math.max(20, Math.min(100, origin.width + dxPct)),
                                height: Math.max(10, Math.min(100, origin.height + dyPct)),
                              };
                          setDragPreview({ layer: layerKey, entry: latest });
                        };
                        const onUp = () => {
                          window.removeEventListener("pointermove", onMove);
                          window.removeEventListener("pointerup", onUp);
                          setDragPreview(null);
                          setExternalLayerUpdate({ seq: Date.now(), layer: layerKey, entry: latest });
                        };
                        window.addEventListener("pointermove", onMove);
                        window.addEventListener("pointerup", onUp);
                      };
                      return (
                        <div
                          key={layerKey}
                          role="button"
                          tabIndex={0}
                          aria-label={`Layer ${LAYER_LABELS[layerKey]} (${entry.x}%, ${entry.y}%, ${entry.width}x${entry.height}%)`}
                          onPointerDown={(e) => startInteraction("move", e)}
                          onClick={() => setSelectedEditLayer(layerKey)}
                          className={`absolute cursor-move touch-none rounded transition-colors ${
                            isSelected
                              ? "border-2 border-[var(--primary)] bg-[var(--primary)]/10 z-20"
                              : "border border-dashed border-[var(--primary)]/40 hover:border-[var(--primary)]/80 z-10"
                          }`}
                          style={{
                            left: `${entry.x}%`,
                            top: `${entry.y}%`,
                            width: `${entry.width}%`,
                            height: `${entry.height}%`,
                          }}
                        >
                          {isSelected && (
                            <>
                              <span className="absolute -top-5 left-0 px-1.5 py-0.5 rounded bg-[var(--primary)] text-white text-[10px] font-semibold whitespace-nowrap pointer-events-none">
                                {LAYER_LABELS[layerKey]} · {entry.x}%/{entry.y}% · {entry.width}×{entry.height}%
                              </span>
                              <button
                                type="button"
                                aria-label={`Ubah ukuran ${LAYER_LABELS[layerKey]}`}
                                onPointerDown={(e) => startInteraction("resize", e)}
                                className="!min-h-0 !p-0 w-3.5 h-3.5 rounded-sm !bg-[var(--primary)] border border-white absolute -right-1.5 -bottom-1.5 cursor-nwse-resize"
                              />
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <div className={`${aspectClass} w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] flex flex-col items-center justify-center text-center p-6 gap-2 shadow-xs`}>
                <Sparkles size={24} className="text-[var(--primary)]" aria-hidden />
                <div className="text-sm font-semibold text-[var(--text-primary)]">Kanvas Siap Digunakan</div>
                <p className="text-xs text-[var(--text-muted)] m-0 max-w-xs">
                  Pilih &ldquo;Pratinjau SVG&rdquo; dari Daftar Draft di kanan atau buat konten visual AI untuk menampilkannya di sini.
                </p>
              </div>
            )}
          </div>
        </section>

        {/* Right Bento Library (AI Gallery + Drafts) */}
        <aside className="bento-card h-full flex flex-col min-h-0 overflow-hidden" aria-label="Galeri & Draft Creative">
          <div className="flex-1 min-h-0 overflow-y-auto grid gap-4 pr-1 content-start">
            {aiEnabled && (
              <CreativeImageStudio workspaceId={workspace.workspace_id} accountId={actorId} token={token} offerings={offerings} aiConsent={aiConsent} />
            )}

            <div className="grid gap-2.5">
              <h3 className="m-0 text-sm font-bold text-[var(--text-primary)]">Daftar Draft Creative</h3>
              <div className="grid grid-cols-2 gap-2">
                <input type="search" aria-label="Cari draft" placeholder="Cari draft..." value={draftQuery} onChange={(event) => setDraftQuery(event.target.value)} />
                <select aria-label="Status draft" value={draftFilter} onChange={(event) => setDraftFilter(event.target.value)}>
                  <option value="draft">Aktif</option>
                  <option value="archived">Arsip</option>
                </select>
              </div>
              {activeDraft && draftAction && (
                <ActionForm key={`${draftAction.id}:${draftAction.action}`} label="Simpan perubahan draft" onSubmit={async (fields) => {
                  const base = `${path}/creative-drafts/${activeDraft.draft_id}`;
                  if (draftAction.action === "edit") {
                    await api(base, token, {
                      title: String(fields.get("title")), headline: String(fields.get("headline")),
                      caption: String(fields.get("caption")), expected_version: activeDraft.version,
                      price_label: String(fields.get("price_label") ?? ""), cta_text: String(fields.get("cta_text") ?? ""),
                      ...(fields.has("background_asset_id") ? { background_asset_id: String(fields.get("background_asset_id")) || null } : {}),
                      layer_layout: JSON.parse(String(fields.get("layer_layout") ?? "{}")),
                      photo_layout: { position: fields.get("photo_position"), scale: Number(fields.get("photo_scale")),
                        ...(fields.get("photo_position") === "free" ? { x: Number(fields.get("photo_x")), y: Number(fields.get("photo_y")) } : {}) },
                    }, undefined, "PUT");
                  } else {
                    await api(`${base}/${draftAction.action}`, token, { reason: String(fields.get("reason")) });
                  }
                  setDraftAction(null);
                  setPreview(undefined);
                  setRev((value) => value + 1);
                }}>
                  <strong className="text-xs">{activeDraft.title}</strong>
                  {draftAction.action === "edit"
                    ? <>
                        <PosterDraftLayers
                          draft={activeDraft}
                          previewBusy={previewBusyId === activeDraft.draft_id}
                          selectedLayer={selectedEditLayer}
                          onSelectLayer={setSelectedEditLayer}
                          externalLayerUpdate={externalLayerUpdate}
                          onLayerStateChange={setLiveLayers}
                          onPreview={(changes) => void previewChanges(activeDraft.draft_id, activeDraft.version, changes)}
                          backgrounds={assets.filter((asset) =>
                            asset.asset_provenance?.purpose === "poster_background"
                            && asset.asset_provenance?.offering_id === activeDraft.offering_id)}
                        />
                      </>
                    : <label>Alasan {draftAction.action === "archive" ? "arsip" : "pemulihan"}<textarea name="reason" required maxLength={300} /></label>}
                  <button type="button" className="btn-secondary text-xs" onClick={() => setDraftAction(null)}>Batal</button>
                </ActionForm>
              )}
              {aiEnabled && activeDraft?.asset_source === "catalog_photo" && activeDraft.offering_id && draftAction?.action === "edit" && (
                <PosterBackground key={activeDraft.draft_id} workspaceId={workspace.workspace_id} offeringId={activeDraft.offering_id}
                  draftId={activeDraft.draft_id} draftVersion={activeDraft.version} token={token} onReady={() => setRev((value) => value + 1)} />
              )}
              {copyStatus && <p role="status" className="text-xs text-[var(--success-text)] m-0">{copyStatus}</p>}
              {loading ? (
                <div className="grid gap-2" role="status" aria-busy="true" aria-label="Memuat draft poster">
                  <div className="skeleton h-16 rounded-xl" />
                  <div className="skeleton h-16 rounded-xl" />
                </div>
              ) : !visibleDrafts.length ? (
                <div className="state-box empty !py-4"><p className="text-xs">Belum ada draft poster tersimpan.</p></div>
              ) : (
                <ul className="grid gap-2">
                  {visibleDrafts.map((d) => (
                    <li key={d.draft_id} className="grid gap-2 p-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)]">
                      <div>
                        <div className="text-xs font-semibold truncate">{d.title}</div>
                        <div className="text-[11px] text-[var(--text-muted)] truncate">{d.headline} · v{d.version}</div>
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {canWrite && d.status === "draft" && (
                          <>
                            <button type="button" className="btn-primary !px-2.5 !py-1 text-[11px]" disabled={!!previewBusyId || exporting} onClick={() => void previewDraft(d.draft_id, "svg")}>
                              {previewBusyId === d.draft_id ? "Memuat…" : "Pratinjau SVG"}
                            </button>
                            <button type="button" className="btn-secondary !px-2.5 !py-1 text-[11px]" disabled={!!previewBusyId || exporting} onClick={() => void previewDraft(d.draft_id, "png")}>Pratinjau PNG</button>
                          </>
                        )}
                        {d.caption && (
                          <button type="button" className="btn-secondary !px-2.5 !py-1 text-[11px]" onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(d.caption);
                              setCopyStatus("Caption disalin.");
                            } catch {
                              setCopyStatus("Caption gagal disalin.");
                            }
                          }}>Salin</button>
                        )}
                        {canWrite && d.status === "draft" && (
                          <button type="button" className="btn-secondary !px-2.5 !py-1 text-[11px]" onClick={() => setDraftAction({ id: d.draft_id, action: "edit" })}>Edit</button>
                        )}
                        {canWrite && (
                          <button type="button" className="btn-secondary !px-2.5 !py-1 text-[11px]" onClick={() => setDraftAction({ id: d.draft_id, action: d.status === "archived" ? "restore" : "archive" })}>
                            {d.status === "archived" ? "Pulihkan" : "Arsipkan"}
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </aside>
      </div>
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
              <p className="text-xs text-[var(--text-muted)]">Tambahkan minimal 1 produk/jasa di menu Produk &amp; Jasa untuk membuat katalog.</p>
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

export function PengaturanView(props: {
  workspace?: Workspace;
  actorId?: string;
  profile: WorkspaceProfile | null;
  token: string;
  onProfileUpdated: (p: WorkspaceProfile) => void;
  aiPreferences?: AiPreferences;
  onAiPreferencesUpdated?: (preferences: AiPreferences) => void;
  onCreateWorkspace: (data: FormData) => Promise<void>;
}) {
  return <SettingsHub {...props} />;
}
