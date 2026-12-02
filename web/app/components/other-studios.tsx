"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import {
  ArrowRight,
  Calculator,
  CheckCircle2,
  Circle,
  ExternalLink,
  Globe,
  Monitor,
  Moon,
  Palette,
  Scale,
  Share2,
  Sheet,
  Sparkles,
  Store,
  Sun,
} from "lucide-react";
import {
  api,
  formatUnifiedError,
  idr,
  type AIReviewItem,
  type BenchmarkResult,
  type BenchmarkSnapshot,
  type CatalogState,
  type CreativeAsset,
  type DailyReport,
  type Offering,
  type PosterDraft,
  type SimulationResult,
  type SocialCampaign,
  type Workspace,
  type WorkspaceProfile,
} from "../client";
import { THEME_PRESETS, type ThemeMode, type ThemePreset } from "../theme";
import { HelpTerm } from "./help-glossary";
import { ModalShell } from "./modals";

export function BerandaView({
  workspace,
  offerings,
  dailyReport,
  aiReview,
  onOpenOffering,
  onOpenPurchase,
  onOpenSale,
  onOpenStudio,
}: {
  workspace: Workspace;
  offerings: Offering[];
  dailyReport?: DailyReport;
  aiReview?: AIReviewItem;
  onOpenOffering: () => void;
  onOpenPurchase: () => void;
  onOpenSale: () => void;
  onOpenStudio: (studio: "business" | "intelligence" | "creative" | "commerce" | "social", sub?: string) => void;
}) {
  const hasProducts = offerings.length > 0;
  const hasTx = (dailyReport?.drill_down.purchases.length ?? 0) + (dailyReport?.drill_down.sales.length ?? 0) > 0;
  const hasReview = Boolean(aiReview);

  const steps = [
    { done: true, label: "Profil usaha aktif", desc: `${workspace.name} siap digunakan.`, action: null },
    {
      done: hasProducts,
      label: "Tambahkan produk atau jasa pertama",
      desc: "Tentukan harga jual, satuan, dan jenis (barang/jasa).",
      action: { label: "Tambah Produk", onClick: onOpenOffering },
    },
    {
      done: hasTx,
      label: "Catat transaksi pembelian atau penjualan",
      desc: "Mulai pembukuan aktual yang memisahkan omzet, HPP, dan kas.",
      action: { label: hasProducts ? "Catat Penjualan" : "Catat Pembelian", onClick: hasProducts ? onOpenSale : onOpenPurchase },
    },
    {
      done: hasReview,
      label: "Jalankan AI Business Review",
      desc: "Dapatkan ringkasan objektif berbasis angka laporan aktual.",
      action: { label: "Buka Intelligence", onClick: () => onOpenStudio("intelligence", "ai-review") },
    },
  ];

  const nextStep = steps.find((s) => !s.done) ?? steps[steps.length - 1];

  return (
    <div className="grid gap-5">
      <section className="bento-card flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="ms-badge ms-badge-info mb-2">One Studio · Every Market</span>
          <h1 className="text-2xl font-bold text-[var(--text)]">Beranda — {workspace.name}</h1>
          <p className="text-sm text-[var(--muted)] mt-1">
            Satu ruang kerja terintegrasi dari pencatatan operasional hingga analisis dan distribusi pasar.
          </p>
        </div>
        {nextStep.action && (
          <button type="button" className="btn-primary" onClick={nextStep.action.onClick}>
            {nextStep.action.label} <ArrowRight size={16} aria-hidden />
          </button>
        )}
      </section>

      <section className="bento-card">
        <h2 className="bento-card-title mb-3">Urutan Kesiapan Usaha</h2>
        <div className="grid gap-3 md:grid-cols-2">
          {steps.map((step, i) => (
            <div key={i} className="ranked-row items-start">
              <div className="flex items-start gap-2.5">
                {step.done ? (
                  <CheckCircle2 size={18} className="text-[var(--sem-positive)] shrink-0 mt-0.5" aria-hidden />
                ) : (
                  <Circle size={18} className="text-[var(--muted)] shrink-0 mt-0.5" aria-hidden />
                )}
                <div>
                  <div className="font-semibold text-sm text-[var(--text)]">{step.label}</div>
                  <p className="text-xs text-[var(--muted)] mt-0.5">{step.desc}</p>
                </div>
              </div>
              {!step.done && step.action && (
                <button type="button" className="btn-secondary btn-xs shrink-0" onClick={step.action.onClick}>
                  {step.action.label}
                </button>
              )}
            </div>
          ))}
        </div>
      </section>

      <section className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
        {[
          {
            title: "Business Studio",
            desc: "Ringkasan KPI, katalog produk/jasa, pembelian, penjualan, FEFO, dan keuangan.",
            icon: Store,
            onClick: () => onOpenStudio("business", "ringkasan"),
          },
          {
            title: "Intelligence Studio",
            desc: "AI Business Review berbasis fakta, Simulasi Harga & BEP, serta Pembanding Pasar.",
            icon: Sparkles,
            onClick: () => onOpenStudio("intelligence", "ai-review"),
          },
          {
            title: "Creative Studio",
            desc: "Draft poster promosi dan pembuatan copy/caption langsung dari data produk.",
            icon: Palette,
            onClick: () => onOpenStudio("creative", "drafts"),
          },
          {
            title: "Commerce Studio",
            desc: "Susun dan publikasikan katalog usaha online Anda dalam satu tautan.",
            icon: Globe,
            onClick: () => onOpenStudio("commerce", "catalog"),
          },
          {
            title: "Social Studio",
            desc: "Rancang draf kampanye Instagram, TikTok, WhatsApp, dan Facebook.",
            icon: Share2,
            onClick: () => onOpenStudio("social", "campaigns"),
          },
        ].map((card) => {
          const Icon = card.icon;
          return (
            <button key={card.title} type="button" className="bento-card text-left studio-hub-card" onClick={card.onClick}>
              <div className="bento-icon-badge mb-2.5" aria-hidden="true">
                <Icon size={18} />
              </div>
              <div className="font-bold text-[15px] text-[var(--text)] flex items-center justify-between">
                {card.title}
                <ArrowRight size={15} className="text-[var(--muted)]" aria-hidden />
              </div>
              <p className="text-xs text-[var(--muted)] mt-1 leading-relaxed">{card.desc}</p>
            </button>
          );
        })}

        <Link href="/worksheet" className="bento-card text-left studio-hub-card hidden lg:block">
          <div className="bento-icon-badge mb-2.5" aria-hidden="true">
            <Sheet size={18} />
          </div>
          <div className="font-bold text-[15px] text-[var(--text)] flex items-center justify-between">
            Spreadsheet Studio
            <ArrowRight size={15} className="text-[var(--muted)]" aria-hidden />
          </div>
          <p className="text-xs text-[var(--muted)] mt-1 leading-relaxed">
            Analisis skenario dan perencanaan usaha menggunakan lembar kerja Univer (desktop).
          </p>
        </Link>
      </section>
    </div>
  );
}

export type IntelligenceSubmenu = "ai-review" | "simulasi" | "benchmark";

export function IntelligenceStudioView({
  submenu,
  setSubmenu,
  workspace,
  token,
  offerings,
  dailyReport,
  aiReview,
  loadingReview,
  reviewError,
  onRunAiReview,
  initialSimOfferingId,
}: {
  submenu: IntelligenceSubmenu;
  setSubmenu: (s: IntelligenceSubmenu) => void;
  workspace: Workspace;
  token: string;
  offerings: Offering[];
  dailyReport?: DailyReport;
  aiReview?: AIReviewItem;
  loadingReview: boolean;
  reviewError: string;
  onRunAiReview: () => void;
  initialSimOfferingId?: string;
}) {
  const [simOfferingId, setSimOfferingId] = useState(initialSimOfferingId ?? "");
  const [simPrice, setSimPrice] = useState("15000");
  const [simCost, setSimCost] = useState("10000");
  const [simDiscount, setSimDiscount] = useState("0");
  const [fixedCost, setFixedCost] = useState("500000");
  const [simResult, setSimResult] = useState<SimulationResult | null>(null);
  const [simError, setSimError] = useState("");
  const [simBusy, setSimBusy] = useState(false);

  const [snapshots, setSnapshots] = useState<BenchmarkSnapshot[]>([]);
  const [benchOfferingId, setBenchOfferingId] = useState("");
  const [benchSnapshotId, setBenchSnapshotId] = useState("");
  const [benchResult, setBenchResult] = useState<BenchmarkResult | null>(null);
  const [benchError, setBenchError] = useState("");

  useEffect(() => {
    if (initialSimOfferingId) {
      setSimOfferingId(initialSimOfferingId);
      const found = offerings.find((o) => o.offering_id === initialSimOfferingId);
      if (found) {
        setSimPrice(String(found.unit_price_idr));
        if (found.unit_cost_idr !== null) setSimCost(String(found.unit_cost_idr));
      }
    }
  }, [initialSimOfferingId, offerings]);

  useEffect(() => {
    api<{ items: BenchmarkSnapshot[] }>(`workspaces/${workspace.workspace_id}/price-benchmarks/snapshots`, token)
      .then((res) => {
        setSnapshots(res.items);
        if (res.items[0] && !benchSnapshotId) setBenchSnapshotId(res.items[0].snapshot_id);
      })
      .catch(() => {});
  }, [workspace.workspace_id, token, benchSnapshotId]);

  useEffect(() => {
    if (!benchOfferingId && offerings[0]) setBenchOfferingId(offerings[0].offering_id);
  }, [offerings, benchOfferingId]);

  async function runSimulation(e: FormEvent) {
    e.preventDefault();
    setSimBusy(true);
    setSimError("");
    try {
      const payload: Record<string, unknown> = {
        selling_price_idr: Number(simPrice),
        discount_percent: simDiscount,
      };
      if (simOfferingId) payload.offering_id = simOfferingId;
      if (simCost.trim() !== "") payload.unit_cost_idr = Number(simCost);
      const res = await api<{ item: SimulationResult }>(
        `workspaces/${workspace.workspace_id}/simulations`,
        token,
        payload,
      );
      setSimResult(res.item);
    } catch (failure) {
      setSimError(formatUnifiedError(failure));
    } finally {
      setSimBusy(false);
    }
  }

  async function runBenchmark(e: FormEvent) {
    e.preventDefault();
    setBenchError("");
    const snap = snapshots.find((s) => s.snapshot_id === benchSnapshotId);
    if (!snap || !benchOfferingId) return;
    try {
      const res = await api<{ item: BenchmarkResult }>(
        `workspaces/${workspace.workspace_id}/price-benchmarks/compare`,
        token,
        {
          offering_id: benchOfferingId,
          source_kind: snap.source_kind,
          snapshot_id: snap.snapshot_id,
        },
      );
      setBenchResult(res.item);
    } catch (failure) {
      setBenchError(formatUnifiedError(failure));
    }
  }

  const fixedNum = Number(fixedCost) || 0;
  const cm = simResult?.gross_delta_idr ?? null;
  const bepUnits = cm !== null && cm > 0 ? Math.ceil(fixedNum / cm) : null;

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[var(--text)]">Intelligence Studio</h1>
          <p className="text-sm text-[var(--muted)]">
            Analisis berbasis bukti aktual, simulasi harga &amp; BEP read-only, serta pembanding harga pasar.
          </p>
        </div>
        <div className="segmented-control">
          {(
            [
              ["ai-review", "AI Business Review"],
              ["simulasi", "Simulasi Harga & BEP"],
              ["benchmark", "Pembanding Pasar"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              className={`seg-btn ${submenu === id ? "active" : ""}`}
              onClick={() => setSubmenu(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {submenu === "ai-review" && (
        <section className="bento-card ai-bento-card grid gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="bento-card-title flex items-center gap-2">
                <Sparkles size={17} className="text-[var(--accent)]" aria-hidden />
                AI Business Review ({dailyReport?.period.date ?? "Hari ini"})
              </h2>
              <p className="text-sm text-[var(--muted)]">
                Menghasilkan ringkasan keputusan dengan verifikasi angka riil tanpa mengubah transaksi atau pembukuan.
              </p>
            </div>
            <button
              type="button"
              className="btn-primary"
              onClick={onRunAiReview}
              disabled={loadingReview || !dailyReport}
            >
              <Sparkles size={15} aria-hidden />
              {loadingReview ? "Menganalisis…" : aiReview ? "Perbarui Analisis" : "Jalankan AI Review"}
            </button>
          </div>

          {reviewError && (
            <div className="ms-alert ms-alert-error" role="alert">
              {reviewError}
            </div>
          )}

          {!aiReview && !loadingReview && (
            <div className="empty-state-box">
              <p className="text-sm text-[var(--muted)]">
                Klik &ldquo;Jalankan AI Review&rdquo; untuk mengevaluasi omzet, HPP, arus kas, dan stok periode aktif.
              </p>
            </div>
          )}

          {aiReview && (
            <article className="grid gap-4 bg-[var(--surface)] border border-[var(--border)] rounded-xl p-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`provenance-badge ${aiReview.provider_mode === "live_provider" ? "live" : "fallback"}`}>
                  {aiReview.provider_mode === "live_provider"
                    ? `AI Terhubung (${aiReview.config_status.model ?? "Gemini"})`
                    : `Fallback Deterministik Lokal${aiReview.fallback_reason ? ` (${aiReview.fallback_reason})` : ""}`}
                </span>
                <span className="ms-badge ms-badge-info">Read-only · Ledger Utuh</span>
              </div>

              <div>
                <h3 className="font-semibold text-sm mb-1">Ringkasan Analisis</h3>
                <p className="text-sm leading-relaxed text-[var(--text)]">{aiReview.review.summary}</p>
              </div>

              {aiReview.review.highlights.length > 0 && (
                <div>
                  <h3 className="font-semibold text-sm mb-1">Temuan Kunci</h3>
                  <ul className="list-disc pl-5 space-y-1 text-sm text-[var(--text)]">
                    {aiReview.review.highlights.map((h, i) => (
                      <li key={i}>{h}</li>
                    ))}
                  </ul>
                </div>
              )}

              {aiReview.review.missing_data.length > 0 && (
                <div className="bg-[var(--canvas)] border border-[var(--border)] rounded-lg p-3 text-xs text-[var(--muted)]">
                  <strong className="text-[var(--text)] block mb-1">Catatan Data &amp; Batasan:</strong>
                  <ul className="list-disc pl-4 space-y-0.5">
                    {aiReview.review.missing_data.map((m, i) => (
                      <li key={i}>{m}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="text-xs text-[var(--muted)] border-t border-[var(--border)] pt-2 flex flex-wrap gap-4 tabular-nums">
                <span>Snapshot: <code>{aiReview.review.citations.snapshot_id}</code></span>
                <span>Periode: {aiReview.review.citations.period_date}</span>
                <span>{aiReview.review.citations.source_ids.length} ID transaksi diverifikasi</span>
              </div>
            </article>
          )}
        </section>
      )}

      {submenu === "simulasi" && (
        <div className="grid gap-4 lg:grid-cols-2">
          <section className="bento-card">
            <h2 className="bento-card-title flex items-center gap-2 mb-3">
              <Calculator size={17} className="text-[var(--accent)]" aria-hidden />
              Simulasi Harga, Diskon &amp; BEP <HelpTerm term="BEP" compact />
            </h2>
            <form onSubmit={runSimulation} className="grid gap-3">
              {simError && (
                <div className="ms-alert ms-alert-error" role="alert">
                  {simError}
                </div>
              )}
              <label className="ms-field">
                <span>Pilih produk katalog (opsional)</span>
                <select
                  value={simOfferingId}
                  onChange={(e) => {
                    const oid = e.target.value;
                    setSimOfferingId(oid);
                    const found = offerings.find((o) => o.offering_id === oid);
                    if (found) {
                      setSimPrice(String(found.unit_price_idr));
                      setSimCost(found.unit_cost_idr !== null ? String(found.unit_cost_idr) : "");
                    }
                  }}
                >
                  <option value="">Input manual bebas</option>
                  {offerings.map((o) => (
                    <option key={o.offering_id} value={o.offering_id}>
                      {o.name} ({idr(o.unit_price_idr)}/{o.unit})
                    </option>
                  ))}
                </select>
              </label>

              <div className="grid grid-cols-2 gap-3">
                <label className="ms-field">
                  <span>Harga jual simulasi (Rp)</span>
                  <input type="number" min={0} required value={simPrice} onChange={(e) => setSimPrice(e.target.value)} />
                </label>
                <label className="ms-field">
                  <span>Diskon (%)</span>
                  <input type="number" min={0} max={100} step="0.1" value={simDiscount} onChange={(e) => setSimDiscount(e.target.value)} />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <label className="ms-field">
                  <span>Biaya variabel / modal per unit (Rp)</span>
                  <input type="number" min={0} value={simCost} onChange={(e) => setSimCost(e.target.value)} />
                </label>
                <label className="ms-field">
                  <span>Biaya tetap periode untuk BEP (Rp)</span>
                  <input type="number" min={0} value={fixedCost} onChange={(e) => setFixedCost(e.target.value)} />
                </label>
              </div>

              <button type="submit" className="btn-primary justify-self-start" disabled={simBusy}>
                {simBusy ? "Menghitung…" : "Hitung Simulasi"}
              </button>
            </form>
          </section>

          <section className="bento-card">
            <h2 className="bento-card-title mb-3">Hasil Simulasi (Read-only)</h2>
            {!simResult ? (
              <div className="empty-state-box">
                <p className="text-sm text-[var(--muted)]">
                  Masukkan skenario harga dan klik &ldquo;Hitung Simulasi&rdquo; untuk melihat margin, markup, dan titik impas (BEP).
                </p>
              </div>
            ) : (
              <div className="grid gap-3 tabular-nums">
                <div className="grid grid-cols-2 gap-3">
                  <div className="metric-box">
                    <dt>Harga bersih setelah diskon</dt>
                    <dd>{idr(simResult.net_price_idr)}</dd>
                  </div>
                  <div className="metric-box">
                    <dt>Laba kotor per unit</dt>
                    <dd>{idr(simResult.gross_delta_idr)}</dd>
                  </div>
                  <div className="metric-box">
                    <dt>Margin kotor</dt>
                    <dd>{simResult.margin_percent ? `${simResult.margin_percent}%` : "Belum dinilai"}</dd>
                  </div>
                  <div className="metric-box">
                    <dt>Markup dari modal</dt>
                    <dd>{simResult.markup_percent ? `${simResult.markup_percent}%` : "Belum dinilai"}</dd>
                  </div>
                </div>
                <div className="preview-summary-box">
                  <span>Titik Impas (BEP):</span>
                  <strong>
                    {bepUnits !== null
                      ? `${bepUnits.toLocaleString("id-ID")} unit terjual`
                      : "Margin per unit <= 0 (BEP tidak tercapai)"}
                  </strong>
                </div>
                <p className="text-xs text-[var(--muted)]">{simResult.simulation_note}</p>
              </div>
            )}
          </section>
        </div>
      )}

      {submenu === "benchmark" && (
        <div className="grid gap-4 lg:grid-cols-2">
          <section className="bento-card">
            <h2 className="bento-card-title flex items-center gap-2 mb-3">
              <Scale size={17} className="text-[var(--accent)]" aria-hidden />
              Pembanding Harga Pasar
            </h2>
            {offerings.length === 0 ? (
              <p className="text-sm text-[var(--muted)]">Tambahkan produk di Business Studio terlebih dahulu.</p>
            ) : (
              <form onSubmit={runBenchmark} className="grid gap-3">
                {benchError && (
                  <div className="ms-alert ms-alert-error" role="alert">
                    {benchError}
                  </div>
                )}
                <label className="ms-field">
                  <span>Produk Anda</span>
                  <select value={benchOfferingId} onChange={(e) => setBenchOfferingId(e.target.value)}>
                    {offerings.map((o) => (
                      <option key={o.offering_id} value={o.offering_id}>
                        {o.name} ({idr(o.unit_price_idr)}/{o.unit})
                      </option>
                    ))}
                  </select>
                </label>
                <label className="ms-field">
                  <span>Referensi harga pasar</span>
                  <select value={benchSnapshotId} onChange={(e) => setBenchSnapshotId(e.target.value)}>
                    {snapshots.map((s) => (
                      <option key={s.snapshot_id} value={s.snapshot_id}>
                        {s.commodity_name} — {idr(s.observed_price_idr)}/{s.unit} ({s.source_kind === "transcribed_official" ? "Bapanas Resmi" : "Demo Sintetis"})
                      </option>
                    ))}
                  </select>
                </label>
                <button type="submit" className="btn-primary justify-self-start">
                  Bandingkan Harga
                </button>
              </form>
            )}
          </section>

          <section className="bento-card">
            <h2 className="bento-card-title mb-3">Hasil Perbandingan</h2>
            {!benchResult ? (
              <p className="text-sm text-[var(--muted)]">Pilih produk dengan satuan yang sepadan (misal kg/g) untuk melihat selisih harga.</p>
            ) : (
              <div className="grid gap-3 tabular-nums">
                <div className="grid grid-cols-2 gap-3">
                  <div className="metric-box">
                    <dt>Harga jual Anda</dt>
                    <dd>{idr(benchResult.offering_unit_price_idr)}/{benchResult.offering_unit}</dd>
                  </div>
                  <div className="metric-box">
                    <dt>Harga acuan pasar</dt>
                    <dd>{idr(benchResult.normalized_benchmark_price_idr)}/{benchResult.offering_unit}</dd>
                  </div>
                </div>
                <div className="preview-summary-box">
                  <span>Selisih terhadap pasar:</span>
                  <strong>
                    {idr(benchResult.price_delta_idr)} ({benchResult.price_delta_percent ?? "0"}%)
                  </strong>
                </div>
                <p className="text-xs text-[var(--muted)]">{benchResult.benchmark_note}</p>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

export function CreativeStudioView({
  workspace,
  token,
  offerings,
}: {
  workspace: Workspace;
  token: string;
  offerings: Offering[];
}) {
  const [assets, setAssets] = useState<CreativeAsset[]>([]);
  const [drafts, setDrafts] = useState<PosterDraft[]>([]);
  const [title, setTitle] = useState("");
  const [headline, setHeadline] = useState("");
  const [caption, setCaption] = useState("");
  const [ctaText, setCtaText] = useState("Pesan Sekarang");
  const [offeringId, setOfferingId] = useState("");
  const [assetId, setAssetId] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function loadCreative() {
    try {
      const [aRes, dRes] = await Promise.all([
        api<{ items: CreativeAsset[] }>(`workspaces/${workspace.workspace_id}/creative-assets`, token),
        api<{ items: PosterDraft[] }>(`workspaces/${workspace.workspace_id}/creative-drafts`, token),
      ]);
      setAssets(aRes.items);
      setDrafts(dRes.items);
      if (aRes.items[0] && !assetId) setAssetId(aRes.items[0].asset_id);
      if (offerings[0] && !offeringId) setOfferingId(offerings[0].offering_id);
    } catch (failure) {
      setError(formatUnifiedError(failure));
    }
  }

  useEffect(() => {
    loadCreative();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace.workspace_id]);

  async function handleGenerateCaption() {
    if (!offeringId) return;
    setError("");
    try {
      const res = await api<{ item: { headline?: string; caption: string; cta_text?: string } }>(
        `workspaces/${workspace.workspace_id}/creative-drafts/caption`,
        token,
        { offering_id: offeringId, tone: "ramah_informatif" },
      );
      if (res.item.headline) setHeadline(res.item.headline);
      if (res.item.caption) setCaption(res.item.caption);
      if (res.item.cta_text) setCtaText(res.item.cta_text);
    } catch (failure) {
      setError(formatUnifiedError(failure));
    }
  }

  async function handleCreateDraft(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api(
        `workspaces/${workspace.workspace_id}/creative-drafts`,
        token,
        {
          title: title.trim(),
          headline: headline.trim(),
          caption: caption.trim(),
          cta_text: ctaText.trim(),
          offering_id: offeringId || null,
          asset_id: assetId,
        },
        crypto.randomUUID(),
      );
      setTitle("");
      setHeadline("");
      setCaption("");
      await loadCreative();
    } catch (failure) {
      setError(formatUnifiedError(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4">
      <div>
        <h1 className="text-xl font-bold text-[var(--text)]">Creative Studio</h1>
        <p className="text-sm text-[var(--muted)]">
          Buat draf materi promosi dan copywriting berbasis fakta produk dari katalog usaha Anda.
        </p>
      </div>

      {error && (
        <div className="ms-alert ms-alert-error" role="alert">
          {error}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="bento-card">
          <h2 className="bento-card-title mb-3">Buat Draft Poster &amp; Copy</h2>
          <form onSubmit={handleCreateDraft} className="grid gap-3">
            <label className="ms-field">
              <span>Produk terkait</span>
              <select value={offeringId} onChange={(e) => setOfferingId(e.target.value)}>
                <option value="">Umum (tanpa produk spesifik)</option>
                {offerings.map((o) => (
                  <option key={o.offering_id} value={o.offering_id}>
                    {o.name} ({idr(o.unit_price_idr)}/{o.unit})
                  </option>
                ))}
              </select>
            </label>
            <label className="ms-field">
              <span>Aset visual terverifikasi</span>
              <select value={assetId} onChange={(e) => setAssetId(e.target.value)}>
                {assets.map((a) => (
                  <option key={a.asset_id} value={a.asset_id}>
                    {a.title} ({a.asset_license})
                  </option>
                ))}
              </select>
            </label>
            <label className="ms-field">
              <span>Judul draft</span>
              <input type="text" required placeholder="Promo Akhir Pekan" value={title} onChange={(e) => setTitle(e.target.value)} />
            </label>
            <label className="ms-field">
              <span>Headline poster</span>
              <input type="text" required placeholder="Kualitas Terbaik untuk Keluarga" value={headline} onChange={(e) => setHeadline(e.target.value)} />
            </label>
            <label className="ms-field">
              <span>Caption / teks promosi</span>
              <textarea
                rows={3}
                className="ms-textarea"
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
                placeholder="Tulis caption atau klik Bantu Buat Copy dari Produk…"
              />
            </label>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className="btn-secondary"
                onClick={handleGenerateCaption}
                disabled={!offeringId}
              >
                <Sparkles size={15} aria-hidden /> Buat Copy dari Produk
              </button>
              <button type="submit" className="btn-primary" disabled={busy || !assetId}>
                {busy ? "Menyimpan…" : "Simpan Draft Poster"}
              </button>
            </div>
          </form>
        </section>

        <section className="bento-card">
          <h2 className="bento-card-title mb-3">Daftar Draft Tersimpan ({drafts.length})</h2>
          {drafts.length === 0 ? (
            <p className="text-sm text-[var(--muted)]">Belum ada draft poster tersimpan di ruang kerja ini.</p>
          ) : (
            <ul className="grid gap-2.5">
              {drafts.map((d) => (
                <li key={d.draft_id} className="ranked-row flex-col items-start gap-1">
                  <div className="flex w-full items-center justify-between gap-2">
                    <strong className="text-sm">{d.title}</strong>
                    <span className="ms-badge ms-badge-info">v{d.version} · {d.status}</span>
                  </div>
                  <div className="text-xs font-medium text-[var(--text)]">{d.headline}</div>
                  {d.caption && <p className="text-xs text-[var(--muted)]">{d.caption}</p>}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

export function CommerceStudioView({
  workspace,
  token,
  offerings,
}: {
  workspace: Workspace;
  token: string;
  offerings: Offering[];
}) {
  const [catalog, setCatalog] = useState<CatalogState | null>(null);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function loadCatalog() {
    try {
      const res = await api<{ item: CatalogState }>(`workspaces/${workspace.workspace_id}/catalog`, token);
      setCatalog(res.item);
      const existing = res.item.draft_version?.selection_ids ?? res.item.active_version?.selection_ids ?? [];
      if (existing.length) setSelectedIds(existing);
    } catch (failure) {
      setError(formatUnifiedError(failure));
    }
  }

  useEffect(() => {
    loadCatalog();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace.workspace_id]);

  async function previewAndPublish() {
    setBusy(true);
    setError("");
    try {
      const ids = selectedIds.length ? selectedIds : offerings.filter((o) => !o.is_archived).map((o) => o.offering_id);
      const prev = await api<{ item: { version_id: string } }>(
        `workspaces/${workspace.workspace_id}/catalog/preview`,
        token,
        { offering_ids: ids },
      );
      await api(`workspaces/${workspace.workspace_id}/catalog/publish`, token, {
        version_id: prev.item.version_id,
      });
      await loadCatalog();
    } catch (failure) {
      setError(formatUnifiedError(failure));
    } finally {
      setBusy(false);
    }
  }

  async function unpublish() {
    if (!catalog?.active_version?.public_token) return;
    setBusy(true);
    try {
      await api(`workspaces/${workspace.workspace_id}/catalog/unpublish`, token, {
        token: catalog.active_version.public_token,
      });
      await loadCatalog();
    } catch (failure) {
      setError(formatUnifiedError(failure));
    } finally {
      setBusy(false);
    }
  }

  const activeOfferings = offerings.filter((o) => !o.is_archived);

  return (
    <div className="grid gap-4">
      <div>
        <h1 className="text-xl font-bold text-[var(--text)]">Commerce Studio — Katalog Publik</h1>
        <p className="text-sm text-[var(--muted)]">
          Pilih produk/jasa untuk ditampilkan di halaman katalog publik usaha Anda.
        </p>
      </div>

      {error && (
        <div className="ms-alert ms-alert-error" role="alert">
          {error}
        </div>
      )}

      <section className="bento-card grid gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="bento-card-title">Pilih Produk Katalog ({activeOfferings.length} aktif)</h2>
            <p className="text-xs text-[var(--muted)]">Status publikasi: {catalog?.active_version ? "Aktif / Terbit" : "Belum diterbitkan"}</p>
          </div>
          <div className="flex gap-2">
            {catalog?.active_version && (
              <button type="button" className="btn-secondary" onClick={unpublish} disabled={busy}>
                Tarik Publikasi
              </button>
            )}
            <button type="button" className="btn-primary" onClick={previewAndPublish} disabled={busy || !activeOfferings.length}>
              {busy ? "Memproses…" : "Terbitkan Katalog"}
            </button>
          </div>
        </div>

        {catalog?.active_version && (
          <div className="preview-summary-box">
            <span>Token Katalog Aktif: <code>{catalog.active_version.public_token}</code></span>
            <span className="inline-flex items-center gap-1 text-xs text-[var(--accent)]">
              <ExternalLink size={13} aria-hidden /> Siap dibagikan
            </span>
          </div>
        )}

        {activeOfferings.length === 0 ? (
          <p className="text-sm text-[var(--muted)]">Tambahkan produk di Business Studio sebelum menerbitkan katalog.</p>
        ) : (
          <div className="grid gap-2 sm:grid-cols-2">
            {activeOfferings.map((o) => {
              const checked = selectedIds.length === 0 || selectedIds.includes(o.offering_id);
              return (
                <label key={o.offering_id} className="ranked-row cursor-pointer">
                  <div className="flex items-center gap-2.5">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) => {
                        const base = selectedIds.length ? selectedIds : activeOfferings.map((x) => x.offering_id);
                        setSelectedIds(
                          e.target.checked ? [...new Set([...base, o.offering_id])] : base.filter((id) => id !== o.offering_id),
                        );
                      }}
                      className="w-4 h-4"
                    />
                    <span className="text-sm font-medium">{o.name}</span>
                  </div>
                  <span className="text-xs tabular-nums text-[var(--muted)]">{idr(o.unit_price_idr)}/{o.unit}</span>
                </label>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

export function SocialStudioView({
  workspace,
  token,
  offerings,
}: {
  workspace: Workspace;
  token: string;
  offerings: Offering[];
}) {
  const [campaigns, setCampaigns] = useState<SocialCampaign[]>([]);
  const [title, setTitle] = useState("");
  const [channel, setChannel] = useState<"instagram" | "tiktok" | "whatsapp" | "facebook">("instagram");
  const [offeringId, setOfferingId] = useState("");
  const [caption, setCaption] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function loadCampaigns() {
    try {
      const res = await api<{ items: SocialCampaign[] }>(`workspaces/${workspace.workspace_id}/social-campaigns`, token);
      setCampaigns(res.items);
    } catch (failure) {
      setError(formatUnifiedError(failure));
    }
  }

  useEffect(() => {
    loadCampaigns();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace.workspace_id]);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const ratioMap = { instagram: "4:5", tiktok: "9:16", whatsapp: "1:1", facebook: "1.91:1" };
    try {
      await api(`workspaces/${workspace.workspace_id}/social-campaigns`, token, {
        title: title.trim(),
        channel,
        offering_id: offeringId || null,
        caption: caption.trim(),
        aspect_ratio: ratioMap[channel],
      });
      setTitle("");
      setCaption("");
      await loadCampaigns();
    } catch (failure) {
      setError(formatUnifiedError(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-4">
      <div>
        <h1 className="text-xl font-bold text-[var(--text)]">Social Studio — Draf Kampanye</h1>
        <p className="text-sm text-[var(--muted)]">
          Siapkan kampanye lintas kanal dengan adaptasi rasio dan pesan produk. Pengiriman otomatis ke API kanal eksternal memerlukan persetujuan koneksi resmi.
        </p>
      </div>

      {error && (
        <div className="ms-alert ms-alert-error" role="alert">
          {error}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="bento-card">
          <h2 className="bento-card-title mb-3">Rancang Draf Kampanye</h2>
          <form onSubmit={handleSave} className="grid gap-3">
            <label className="ms-field">
              <span>Judul kampanye</span>
              <input type="text" required placeholder="Promo Menu Hemat" value={title} onChange={(e) => setTitle(e.target.value)} />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="ms-field">
                <span>Kanal sosial</span>
                <select value={channel} onChange={(e) => setChannel(e.target.value as SocialCampaign["channel"])}>
                  <option value="instagram">Instagram Feed (4:5)</option>
                  <option value="tiktok">TikTok Video/Slide (9:16)</option>
                  <option value="whatsapp">WhatsApp Status/Broadcast (1:1)</option>
                  <option value="facebook">Facebook Page (1.91:1)</option>
                </select>
              </label>
              <label className="ms-field">
                <span>Produk (opsional)</span>
                <select value={offeringId} onChange={(e) => setOfferingId(e.target.value)}>
                  <option value="">Umum</option>
                  {offerings.map((o) => (
                    <option key={o.offering_id} value={o.offering_id}>
                      {o.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="ms-field">
              <span>Naskah / caption kampanye</span>
              <textarea
                rows={3}
                required
                className="ms-textarea"
                placeholder="Tulis ajakan promosi untuk pelanggan…"
                value={caption}
                onChange={(e) => setCaption(e.target.value)}
              />
            </label>
            <button type="submit" className="btn-primary justify-self-start" disabled={busy}>
              {busy ? "Menyimpan…" : "Simpan Draf Kampanye"}
            </button>
          </form>
        </section>

        <section className="bento-card">
          <h2 className="bento-card-title mb-3">Daftar Kampanye ({campaigns.length})</h2>
          {campaigns.length === 0 ? (
            <p className="text-sm text-[var(--muted)]">Belum ada draf kampanye sosial tersimpan.</p>
          ) : (
            <ul className="grid gap-2.5">
              {campaigns.map((c) => (
                <li key={c.campaign_id} className="ranked-row flex-col items-start gap-1">
                  <div className="flex w-full items-center justify-between gap-2">
                    <strong className="text-sm">{c.title}</strong>
                    <span className="ms-badge ms-badge-info uppercase">{c.channel} · {c.aspect_ratio}</span>
                  </div>
                  <p className="text-xs text-[var(--muted)]">{c.caption}</p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

export function SettingsModal({
  open,
  onClose,
  preset,
  setPreset,
  mode,
  setMode,
  workspace,
  profile,
  token,
  onProfileSaved,
  onWorkspaceCreated,
}: {
  open: boolean;
  onClose: () => void;
  preset: ThemePreset;
  setPreset: (p: ThemePreset) => void;
  mode: ThemeMode;
  setMode: (m: ThemeMode) => void;
  workspace?: Workspace;
  profile?: WorkspaceProfile;
  token: string;
  onProfileSaved: (p: WorkspaceProfile) => void;
  onWorkspaceCreated: () => void;
}) {
  const [sector, setSector] = useState(profile?.sector ?? "F&B / Kuliner");
  const [hasProduction, setHasProduction] = useState(profile?.has_production ?? false);
  const [tracksInventory, setTracksInventory] = useState(profile?.tracks_inventory ?? true);
  const [usesRawMaterials, setUsesRawMaterials] = useState(profile?.uses_raw_materials ?? false);
  const [tracksExpiry, setTracksExpiry] = useState(profile?.tracks_expiry ?? false);
  const [newWsName, setNewWsName] = useState("");
  const [newWsType, setNewWsType] = useState("umkm_hybrid");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (profile) {
      setSector(profile.sector);
      setHasProduction(profile.has_production);
      setTracksInventory(profile.tracks_inventory);
      setUsesRawMaterials(profile.uses_raw_materials);
      setTracksExpiry(profile.tracks_expiry);
    }
  }, [profile]);

  async function saveCapabilities(e: FormEvent) {
    e.preventDefault();
    if (!workspace) return;
    setBusy(true);
    setMsg("");
    setErr("");
    try {
      const res = await api<{ item: WorkspaceProfile }>(
        `workspaces/${workspace.workspace_id}/profile`,
        token,
        {
          sector,
          has_production: hasProduction,
          tracks_inventory: tracksInventory,
          uses_raw_materials: usesRawMaterials,
          tracks_expiry: tracksInventory ? tracksExpiry : false,
        },
        undefined,
        "PUT",
      );
      onProfileSaved(res.item);
      setMsg("Profil kapabilitas usaha diperbarui.");
    } catch (failure) {
      setErr(formatUnifiedError(failure));
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateWorkspace(e: FormEvent) {
    e.preventDefault();
    if (!newWsName.trim()) return;
    setBusy(true);
    setMsg("");
    setErr("");
    try {
      await api("workspaces", token, {
        name: newWsName.trim(),
        business_type: newWsType,
        timezone: "Asia/Jakarta",
      });
      setNewWsName("");
      setMsg("Ruang kerja usaha baru berhasil dibuat.");
      onWorkspaceCreated();
    } catch (failure) {
      setErr(formatUnifiedError(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title="Pengaturan Tampilan & Usaha"
      subtitle="Sesuaikan tema visual, mode terang/gelap, serta kapabilitas operasional ruang kerja."
      size="lg"
    >
      <div className="grid gap-5">
        {err && <div className="ms-alert ms-alert-error" role="alert">{err}</div>}
        {msg && <div className="ms-alert ms-alert-success" role="status">{msg}</div>}

        {/* Theme Mode */}
        <div>
          <h3 className="text-sm font-semibold text-[var(--text)] mb-2">Mode Tampilan</h3>
          <div className="grid grid-cols-3 gap-2.5">
            {(
              [
                ["light", "Terang (Light)", Sun],
                ["dark", "Gelap (Dark)", Moon],
                ["system", "Ikuti Sistem", Monitor],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                type="button"
                className={`theme-choice-card ${mode === id ? "active" : ""}`}
                onClick={() => setMode(id)}
              >
                <Icon size={16} aria-hidden />
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* 3 Theme Presets */}
        <div>
          <h3 className="text-sm font-semibold text-[var(--text)] mb-2">Preset Tema MarketStudio</h3>
          <div className="grid gap-2.5 sm:grid-cols-3">
            {THEME_PRESETS.map((tp) => (
              <button
                key={tp.id}
                type="button"
                className={`theme-preset-card ${preset === tp.id ? "active" : ""}`}
                onClick={() => setPreset(tp.id)}
              >
                <div className="flex items-center gap-1.5 mb-2">
                  <span className="w-4 h-4 rounded-full border border-black/15" style={{ background: tp.swatchSidebar }} />
                  <span className="w-4 h-4 rounded-full border border-black/15" style={{ background: tp.swatchAccent }} />
                  <span className="w-4 h-4 rounded-full border border-black/15" style={{ background: tp.swatchSurface }} />
                </div>
                <strong className="text-xs text-[var(--text)] block">{tp.name}</strong>
                <span className="text-[11px] text-[var(--muted)] leading-snug block mt-0.5">{tp.desc}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Adaptive Capabilities */}
        {workspace && (
          <form onSubmit={saveCapabilities} className="border-t border-[var(--border)] pt-4 grid gap-3">
            <h3 className="text-sm font-semibold text-[var(--text)]">Kapabilitas Adaptif — {workspace.name}</h3>
            <label className="ms-field">
              <span>Sektor usaha</span>
              <input type="text" value={sector} onChange={(e) => setSector(e.target.value)} />
            </label>
            <div className="grid gap-2 sm:grid-cols-2 text-xs">
              <label className="ranked-row cursor-pointer">
                <span>Memiliki proses produksi / racik</span>
                <input type="checkbox" checked={hasProduction} onChange={(e) => setHasProduction(e.target.checked)} className="w-4 h-4" />
              </label>
              <label className="ranked-row cursor-pointer">
                <span>Melacak stok persediaan</span>
                <input type="checkbox" checked={tracksInventory} onChange={(e) => setTracksInventory(e.target.checked)} className="w-4 h-4" />
              </label>
              <label className="ranked-row cursor-pointer">
                <span>Mengelola bahan baku</span>
                <input type="checkbox" checked={usesRawMaterials} onChange={(e) => setUsesRawMaterials(e.target.checked)} className="w-4 h-4" />
              </label>
              <label className="ranked-row cursor-pointer">
                <span>Lacak tanggal kedaluwarsa (FEFO)</span>
                <input
                  type="checkbox"
                  disabled={!tracksInventory}
                  checked={tracksInventory && tracksExpiry}
                  onChange={(e) => setTracksExpiry(e.target.checked)}
                  className="w-4 h-4"
                />
              </label>
            </div>
            <button type="submit" className="btn-secondary justify-self-start" disabled={busy}>
              Simpan Kapabilitas Usaha
            </button>
          </form>
        )}

        {/* Create Additional Workspace */}
        <form onSubmit={handleCreateWorkspace} className="border-t border-[var(--border)] pt-4 grid gap-3">
          <h3 className="text-sm font-semibold text-[var(--text)]">Tambah Unit Usaha Baru</h3>
          <div className="grid gap-2 sm:grid-cols-[1fr_180px_auto]">
            <input
              type="text"
              className="ms-input-sm"
              placeholder="Nama usaha baru"
              value={newWsName}
              onChange={(e) => setNewWsName(e.target.value)}
            />
            <select className="ms-input-sm" value={newWsType} onChange={(e) => setNewWsType(e.target.value)}>
              <option value="umkm_goods">Perdagangan barang</option>
              <option value="umkm_service">Jasa murni</option>
              <option value="umkm_hybrid">Barang &amp; jasa</option>
            </select>
            <button type="submit" className="btn-primary btn-sm" disabled={busy}>
              Buat
            </button>
          </div>
        </form>
      </div>
    </ModalShell>
  );
}
