"use client";

import Image from "next/image";
import { useState } from "react";
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  Calculator,
  Calendar,
  Download,
  Layers,
  Package,
  Plus,
  Receipt,
  RefreshCw,
  ShoppingCart,
  Sparkles,
  Tag,
  TrendingUp,
  Trophy,
  Wallet,
} from "lucide-react";
import {
  api,
  formatQty,
  formatShortDateTime,
  formatUnifiedError,
  idr,
  type AIReviewItem,
  type BatchItem,
  type DailyReport,
  type Offering,
  type PurchaseRecord,
  type RangeReport,
  type SaleRecord,
  type StockMovementItem,
  type Workspace,
  type WorkspaceProfile,
} from "../client";
import { CashflowBarChart, SalesTrendChart, SparklineChart } from "./charts";
import { HelpTerm } from "./help-glossary";

export type BusinessSubmenu =
  | "ringkasan"
  | "produk"
  | "pembelian"
  | "penjualan"
  | "persediaan"
  | "keuangan";

function greetingByHour(): string {
  const hr = new Date().getHours();
  if (hr < 11) return "Selamat pagi";
  if (hr < 15) return "Selamat siang";
  if (hr < 18) return "Selamat sore";
  return "Selamat malam";
}

function deltaBadge(current: number | null, previous: number | null, suffix = "%") {
  if (current === null || previous === null) return { text: "Belum dinilai", tone: "neutral" as const };
  if (previous === 0) {
    return current === 0
      ? { text: "Belum ada transaksi pembanding", tone: "neutral" as const }
      : { text: "Periode aktif baru", tone: "info" as const };
  }
  if (suffix === "pp") {
    const diff = current - previous;
    const sign = diff > 0 ? "+" : "";
    return {
      text: `${sign}${diff.toFixed(1).replace(".", ",")} pp vs periode lalu`,
      tone: diff > 0 ? ("positive" as const) : diff < 0 ? ("negative" as const) : ("neutral" as const),
    };
  }
  const pct = ((current - previous) / Math.abs(previous)) * 100;
  const sign = pct > 0 ? "+" : "";
  return {
    text: `${sign}${pct.toFixed(1).replace(".", ",")}% vs periode lalu`,
    tone: pct > 0 ? ("positive" as const) : pct < 0 ? ("negative" as const) : ("neutral" as const),
  };
}

function StockBadge({ status }: { status: string }) {
  const map: Record<string, { label: string; cls: string }> = {
    aman: { label: "Aman", cls: "ms-badge ms-badge-ok" },
    menipis: { label: "Menipis", cls: "ms-badge ms-badge-warn" },
    hampir_habis: { label: "Hampir Habis", cls: "ms-badge ms-badge-danger" },
    habis: { label: "Habis", cls: "ms-badge ms-badge-danger" },
    hampir_kedaluwarsa: { label: "Hampir Kedaluwarsa", cls: "ms-badge ms-badge-warn" },
    kedaluwarsa: { label: "Kedaluwarsa", cls: "ms-badge ms-badge-danger" },
  };
  const cfg = map[status] ?? { label: status, cls: "ms-badge" };
  return <span className={cfg.cls}>{cfg.label}</span>;
}

export function BusinessStudioView({
  submenu,
  setSubmenu,
  workspace,
  profile,
  userDisplayName,
  token,
  offerings,
  dailyReport,
  rangeReport,
  purchases,
  sales,
  batches,
  movements,
  loadingData,
  dataError,
  days,
  setDays,
  selectedDate,
  setSelectedDate,
  aiReview,
  loadingReview,
  reviewError,
  onRunAiReview,
  onOpenAiStudio,
  onOpenSimulation,
  onOpenOfferingModal,
  onOpenPurchaseModal,
  onOpenSaleModal,
  onSelectPricingOffering,
  onRefresh,
}: {
  submenu: BusinessSubmenu;
  setSubmenu: (s: BusinessSubmenu) => void;
  workspace: Workspace;
  profile?: WorkspaceProfile;
  userDisplayName: string;
  token: string;
  offerings: Offering[];
  dailyReport?: DailyReport;
  rangeReport?: RangeReport;
  purchases: PurchaseRecord[];
  sales: SaleRecord[];
  batches: BatchItem[];
  movements: StockMovementItem[];
  loadingData: boolean;
  dataError: string;
  days: number;
  setDays: (d: number) => void;
  selectedDate: string;
  setSelectedDate: (d: string) => void;
  aiReview?: AIReviewItem;
  loadingReview: boolean;
  reviewError: string;
  onRunAiReview: () => void;
  onOpenAiStudio: () => void;
  onOpenSimulation: (offeringId?: string) => void;
  onOpenOfferingModal: () => void;
  onOpenPurchaseModal: () => void;
  onOpenSaleModal: () => void;
  onSelectPricingOffering: (o: Offering) => void;
  onRefresh: () => void;
}) {
  if (submenu === "produk") {
    return (
      <ProductsSubmenu
        workspace={workspace}
        token={token}
        offerings={offerings}
        loading={loadingData}
        onOpenCreate={onOpenOfferingModal}
        onSelectPricing={onSelectPricingOffering}
        onOpenSimulation={onOpenSimulation}
        onRefresh={onRefresh}
      />
    );
  }

  if (submenu === "pembelian") {
    return (
      <PurchasesSubmenu
        workspace={workspace}
        profile={profile}
        purchases={purchases}
        loading={loadingData}
        onOpenPurchase={onOpenPurchaseModal}
        onOpenOffering={onOpenOfferingModal}
      />
    );
  }

  if (submenu === "penjualan") {
    return (
      <SalesSubmenu
        workspace={workspace}
        sales={sales}
        loading={loadingData}
        onOpenSale={onOpenSaleModal}
        onOpenOffering={onOpenOfferingModal}
      />
    );
  }

  if (submenu === "persediaan") {
    return (
      <InventoryFefoSubmenu
        workspace={workspace}
        profile={profile}
        token={token}
        rangeReport={rangeReport}
        batches={batches}
        movements={movements}
        loading={loadingData}
        onOpenPurchase={onOpenPurchaseModal}
        onRefresh={onRefresh}
      />
    );
  }

  if (submenu === "keuangan") {
    return (
      <FinanceSubmenu
        workspace={workspace}
        dailyReport={dailyReport}
        rangeReport={rangeReport}
        selectedDate={selectedDate}
        setSelectedDate={setSelectedDate}
        loading={loadingData}
        onRefresh={onRefresh}
      />
    );
  }

  // Default: Ringkasan (Interactive Bento)
  const firstName = userDisplayName.split(/\s+/)[0] || "Pemilik Usaha";
  const series = rangeReport?.daily_series ?? [];
  const revSpark = series.map((s) => s.revenue_idr);
  const gpSpark = series.map((s) => s.gross_profit_idr ?? 0);
  const marginSpark = series.map((s) =>
    s.revenue_idr > 0 && s.gross_profit_idr !== null ? (s.gross_profit_idr / s.revenue_idr) * 100 : 0,
  );
  const cashSpark = series.map((s) => s.net_cash_flow_idr);

  const revDelta = deltaBadge(rangeReport?.revenue_idr ?? null, rangeReport?.previous_period.revenue_idr ?? null);
  const gpDelta = deltaBadge(
    rangeReport?.gross_profit_idr ?? null,
    rangeReport?.previous_period.gross_profit_idr ?? null,
  );
  const marginDelta = deltaBadge(
    rangeReport?.margin_pct ?? null,
    rangeReport?.previous_period.margin_pct ?? null,
    "pp",
  );
  const cashDelta = deltaBadge(
    rangeReport?.net_cash_flow_idr ?? null,
    rangeReport?.previous_period.net_cash_flow_idr ?? null,
  );

  const kpiCards = [
    {
      key: "Omzet",
      term: "Omzet" as const,
      icon: Wallet,
      value: loadingData ? null : idr(rangeReport?.revenue_idr ?? 0),
      delta: revDelta,
      spark: revSpark,
      sparkColor: "var(--chart-primary)",
      isNegative: false,
    },
    {
      key: "Laba Kotor",
      term: "Laba" as const,
      icon: TrendingUp,
      value: loadingData ? null : idr(rangeReport?.gross_profit_idr),
      delta: gpDelta,
      spark: gpSpark,
      sparkColor: "var(--chart-teal)",
      isNegative: (rangeReport?.gross_profit_idr ?? 0) < 0,
    },
    {
      key: "Margin Kotor",
      term: "Margin" as const,
      icon: Tag,
      value: loadingData
        ? null
        : rangeReport?.margin_pct !== null && rangeReport?.margin_pct !== undefined
        ? `${rangeReport.margin_pct.toFixed(1).replace(".", ",")}%`
        : "—",
      delta: marginDelta,
      spark: marginSpark,
      sparkColor: "var(--chart-teal)",
      isNegative: (rangeReport?.margin_pct ?? 0) < 0,
    },
    {
      key: "Arus Kas Bersih",
      term: "Arus kas" as const,
      icon: ArrowUpRight,
      value: loadingData ? null : idr(rangeReport?.net_cash_flow_idr ?? 0),
      delta: cashDelta,
      spark: cashSpark,
      sparkColor: "var(--chart-primary)",
      isNegative: (rangeReport?.net_cash_flow_idr ?? 0) < 0,
    },
  ];

  return (
    <div className="grid gap-5">
      {/* Greeting & Period Bar */}
      <section className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl overflow-hidden border border-[var(--border)] bg-[var(--surface-elevated)] shrink-0 shadow-xs">
            <Image
              src="/marketstudio-mark.png"
              width={48}
              height={48}
              alt="Maskot MarketStudio"
              className="w-full h-full object-cover"
            />
          </div>
          <div>
            <h1 className="text-[22px] sm:text-[26px] font-bold tracking-tight text-[var(--text)] leading-tight">
              {greetingByHour()}, {firstName}!
            </h1>
            <p className="text-[13.5px] text-[var(--muted)] mt-0.5">
              Berikut ringkasan performa <strong className="text-[var(--text)]">{workspace.name}</strong>{" "}
              {rangeReport ? `(${rangeReport.period.start_date} – ${rangeReport.period.end_date})` : "hari ini"}.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="period-pill-select">
            <Calendar size={15} className="text-[var(--muted)] shrink-0" aria-hidden="true" />
            <span className="sr-only">Rentang periode ringkasan</span>
            <select
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
              aria-label="Rentang periode ringkasan"
            >
              <option value={1}>Hari Ini</option>
              <option value={7}>7 Hari Terakhir</option>
              <option value={14}>14 Hari Terakhir</option>
              <option value={30}>30 Hari Terakhir</option>
            </select>
          </label>
          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={onRefresh}
            aria-label="Muat ulang ringkasan"
          >
            <RefreshCw size={14} aria-hidden />
            <span className="hidden sm:inline">Segarkan</span>
          </button>
        </div>
      </section>

      {dataError && (
        <div className="ms-alert ms-alert-error flex items-center justify-between gap-3" role="alert">
          <span>{dataError}</span>
          <button type="button" className="btn-secondary btn-sm" onClick={onRefresh}>
            Muat ulang data usaha
          </button>
        </div>
      )}

      {/* 12-Column Interactive Bento Top + Middle */}
      <div className="bento-grid-12">
        {/* Main 8 columns: 4 KPIs + 2 Charts */}
        <div className="col-span-12 xl:col-span-8 grid gap-4 content-start">
          {/* 4 KPI Stat Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {kpiCards.map((card) => {
              const Icon = card.icon;
              return (
                <article key={card.key} className="bento-card astryx-card business-panel kpi-card">
                  <div className="flex items-start justify-between gap-2 mb-2.5">
                    <div className="bento-icon-badge" aria-hidden="true">
                      <Icon size={16} />
                    </div>
                    <SparklineChart values={card.spark} color={card.sparkColor} label={card.key} />
                  </div>
                  <div className="flex items-center gap-1 text-[12.5px] font-medium text-[var(--muted)]">
                    <span>{card.key}</span>
                    <HelpTerm term={card.term} compact />
                  </div>
                  {card.value === null ? (
                    <div className="skeleton-line h-7 w-28 mt-1.5" />
                  ) : (
                    <div
                      className={`kpi-value tabular-nums mt-1 ${
                        card.isNegative ? "text-[var(--sem-negative)]" : "text-[var(--text)]"
                      }`}
                    >
                      {card.value}
                    </div>
                  )}
                  <div className={`kpi-delta mt-1.5 tone-${card.delta.tone}`}>{card.delta.text}</div>
                </article>
              );
            })}
          </div>

          {/* 2 Actual-Data Charts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <SalesTrendChart
              series={series}
              loading={loadingData}
              error={dataError}
              onRetry={onRefresh}
              onAction={onOpenSaleModal}
            />
            <CashflowBarChart
              series={series}
              loading={loadingData}
              error={dataError}
              onRetry={onRefresh}
            />
          </div>
        </div>

        {/* Right 4 columns: AI Business Review + Tindakan Cepat */}
        <div className="col-span-12 xl:col-span-4 grid gap-4 content-start">
          {/* AI Business Review Card (Ocean Blue / Teal — NO purple!) */}
          <section className="bento-card ai-bento-card" aria-label="AI Business Review">
            <div className="flex items-start justify-between gap-2 mb-3">
              <div>
                <div className="flex items-center gap-1.5">
                  <Sparkles size={16} className="text-[var(--accent)]" aria-hidden />
                  <h2 className="bento-card-title m-0">AI Business Review</h2>
                </div>
                <span className="ms-badge ms-badge-info mt-1.5">Business Studio AI</span>
              </div>
              <div className="w-11 h-11 rounded-xl overflow-hidden border border-[var(--border)] bg-[var(--surface)] shrink-0">
                <Image
                  src="/marketstudio-mark.png"
                  width={44}
                  height={44}
                  alt=""
                  className="w-full h-full object-cover"
                />
              </div>
            </div>

            {loadingReview ? (
              <div className="grid gap-2 py-2" aria-busy="true">
                <div className="skeleton-line h-4 w-full" />
                <div className="skeleton-line h-4 w-5/6" />
                <div className="skeleton-line h-4 w-2/3" />
              </div>
            ) : reviewError ? (
              <div className="ms-alert ms-alert-error text-xs mb-3" role="alert">
                {reviewError}
              </div>
            ) : aiReview ? (
              <div className="grid gap-2.5 text-[13px]" aria-label="Hasil AI Business Review">
                <div className="flex flex-wrap gap-1.5">
                  <span
                    className={`provenance-badge ${
                      aiReview.provider_mode === "live_provider" ? "live" : "fallback"
                    }`}
                  >
                    {aiReview.provider_mode === "live_provider"
                      ? `AI Terhubung (${aiReview.config_status.model ?? "Gemini"})`
                      : "Fallback Deterministik"}
                  </span>
                </div>
                <p className="text-[var(--text)] leading-relaxed">{aiReview.review.summary}</p>
                {aiReview.review.highlights.length > 0 && (
                  <div>
                    <strong className="text-xs text-[var(--text)]">Temuan &amp; Rekomendasi:</strong>
                    <ul className="list-disc pl-4 mt-1 space-y-1 text-xs text-[var(--muted)]">
                      {aiReview.review.highlights.slice(0, 3).map((h, i) => (
                        <li key={i}>{h}</li>
                      ))}
                    </ul>
                  </div>
                )}
                <p className="text-[11px] text-[var(--muted)] italic">
                  Read-only: rujukan snapshot {aiReview.review.citations.snapshot_id} ({aiReview.review.citations.period_date}).
                </p>
              </div>
            ) : (
              <p className="text-[13px] text-[var(--muted)] leading-relaxed mb-3">
                Analisis otomatis terhadap omzet, HPP, arus kas, dan stok akhir periode aktif dengan rujukan data riil.
              </p>
            )}

            <div className="grid gap-2 mt-3">
              <button
                type="button"
                className="btn-secondary w-full justify-center"
                onClick={onRunAiReview}
                disabled={loadingReview || !dailyReport}
              >
                <Sparkles size={15} aria-hidden />
                {loadingReview ? "Menganalisis laporan…" : aiReview ? "Perbarui AI Review" : "Jalankan AI Review"}
              </button>
              <button
                type="button"
                className="btn-ghost-link justify-center text-xs"
                onClick={onOpenAiStudio}
              >
                Lihat Analisis Lengkap <ArrowRight size={14} aria-hidden />
              </button>
            </div>
          </section>

          {/* Tindakan Cepat */}
          <section className="bento-card" aria-label="Tindakan Cepat">
            <div className="flex items-center gap-2 mb-3">
              <span className="text-[var(--accent)] font-bold" aria-hidden="true">⚡</span>
              <h2 className="bento-card-title m-0">Tindakan Cepat</h2>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-2 gap-2.5">
              <button type="button" className="quick-action-tile" onClick={onOpenSaleModal}>
                <div className="quick-action-icon">
                  <Plus size={18} aria-hidden />
                </div>
                <span>Catat Penjualan</span>
              </button>
              <button type="button" className="quick-action-tile" onClick={onOpenPurchaseModal}>
                <div className="quick-action-icon">
                  <ShoppingCart size={18} aria-hidden />
                </div>
                <span>Catat Pembelian</span>
              </button>
              <button type="button" className="quick-action-tile" onClick={onOpenOfferingModal}>
                <div className="quick-action-icon">
                  <Package size={18} aria-hidden />
                </div>
                <span>Tambah Produk</span>
              </button>
              <button type="button" className="quick-action-tile" onClick={() => onOpenSimulation()}>
                <div className="quick-action-icon">
                  <Calculator size={18} aria-hidden />
                </div>
                <span>Simulasi Harga</span>
              </button>
            </div>
          </section>
        </div>
      </div>

      {/* Bottom Row: 3 Equal Cards across 12 Columns */}
      <div className="bento-grid-12">
        {/* Produk/Jasa Terlaris */}
        <section className="bento-card col-span-12 lg:col-span-4" aria-label="Produk/Jasa Terlaris">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <div className="bento-icon-badge" aria-hidden="true">
                <Trophy size={16} />
              </div>
              <div>
                <h2 className="bento-card-title m-0">Produk/Jasa Terlaris</h2>
                <p className="bento-card-subtitle">Berdasarkan omzet {days} hari terakhir</p>
              </div>
            </div>
            <button type="button" className="btn-link-sm" onClick={() => setSubmenu("produk")}>
              Lihat Semua <ArrowRight size={13} aria-hidden />
            </button>
          </div>

          {loadingData ? (
            <div className="grid gap-2">
              <div className="skeleton-line h-11 w-full" />
              <div className="skeleton-line h-11 w-full" />
            </div>
          ) : !rangeReport?.top_offerings.length ? (
            <div className="mini-empty-state">
              <p>Belum ada penjualan pada periode ini.</p>
              <button type="button" className="btn-secondary btn-sm mt-2" onClick={onOpenSaleModal}>
                Catat Penjualan
              </button>
            </div>
          ) : (
            <ul className="grid gap-2">
              {rangeReport.top_offerings.slice(0, 4).map((item, idx) => (
                <li key={item.offering_id} className="ranked-row tabular-nums">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="rank-badge">{idx + 1}</span>
                    <div className="min-w-0">
                      <div className="font-semibold text-[13.5px] text-[var(--text)] truncate">
                        {item.name}
                      </div>
                      <div className="text-[12px] text-[var(--muted)]">
                        {formatQty(item.qty_sold)} {item.unit} terjual
                      </div>
                    </div>
                  </div>
                  <strong className="text-[13.5px] text-[var(--text)] shrink-0">
                    {idr(item.revenue_idr)}
                  </strong>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Transaksi Terbaru */}
        <section className="bento-card col-span-12 lg:col-span-4" aria-label="Transaksi Terbaru">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <div className="bento-icon-badge" aria-hidden="true">
                <Receipt size={16} />
              </div>
              <div>
                <h2 className="bento-card-title m-0">Transaksi Terbaru</h2>
                <p className="bento-card-subtitle">Penjualan &amp; pembelian terkini</p>
              </div>
            </div>
            <button type="button" className="btn-link-sm" onClick={() => setSubmenu("penjualan")}>
              Lihat Semua <ArrowRight size={13} aria-hidden />
            </button>
          </div>

          {loadingData ? (
            <div className="grid gap-2">
              <div className="skeleton-line h-10 w-full" />
              <div className="skeleton-line h-10 w-full" />
            </div>
          ) : !rangeReport?.recent_transactions.length ? (
            <div className="mini-empty-state">
              <p>Belum ada transaksi tercatat.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="ms-table-compact">
                <thead>
                  <tr>
                    <th>Waktu</th>
                    <th>Jenis</th>
                    <th>Keterangan</th>
                    <th className="text-right">Nominal</th>
                  </tr>
                </thead>
                <tbody>
                  {rangeReport.recent_transactions.slice(0, 5).map((tx) => (
                    <tr key={tx.tx_id}>
                      <td className="tabular-nums text-[11px] text-[var(--muted)] whitespace-nowrap">
                        {formatShortDateTime(tx.occurred_at, workspace.timezone)}
                      </td>
                      <td>
                        <span
                          className={`ms-badge ${
                            tx.kind === "sale" ? "ms-badge-ok" : "ms-badge-info"
                          }`}
                        >
                          {tx.kind === "sale" ? "Jual" : "Beli"}
                        </span>
                      </td>
                      <td className="truncate max-w-[92px] text-[12px]" title={tx.summary ?? ""}>
                        {tx.summary || "—"}
                      </td>
                      <td className="text-right font-semibold tabular-nums whitespace-nowrap text-[12px]">
                        {idr(tx.amount_idr)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Kondisi Persediaan */}
        <section className="bento-card col-span-12 lg:col-span-4" aria-label="Kondisi Persediaan">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-2">
              <div className="bento-icon-badge" aria-hidden="true">
                <Layers size={16} />
              </div>
              <div>
                <h2 className="bento-card-title m-0">Kondisi Persediaan</h2>
                <p className="bento-card-subtitle">
                  {profile && !profile.tracks_inventory
                    ? "Mode jasa (tanpa stok fisik)"
                    : "Pantauan stok & prioritas FEFO"}
                </p>
              </div>
            </div>
            <button type="button" className="btn-link-sm" onClick={() => setSubmenu("persediaan")}>
              Lihat Semua <ArrowRight size={13} aria-hidden />
            </button>
          </div>

          {profile && !profile.tracks_inventory ? (
            <div className="mini-empty-state">
              <p>Usaha Anda disetel tanpa pelacakan stok fisik. Aktifkan di Pengaturan jika mulai menjual barang.</p>
            </div>
          ) : loadingData ? (
            <div className="grid gap-2">
              <div className="skeleton-line h-10 w-full" />
              <div className="skeleton-line h-10 w-full" />
            </div>
          ) : !rangeReport?.inventory_health.length ? (
            <div className="mini-empty-state">
              <p>Belum ada barang berstok di katalog.</p>
              <button type="button" className="btn-secondary btn-sm mt-2" onClick={onOpenOfferingModal}>
                Tambah Barang
              </button>
            </div>
          ) : (
            <ul className="grid gap-2">
              {rangeReport.inventory_health.slice(0, 5).map((inv) => (
                <li key={inv.offering_id} className="ranked-row tabular-nums">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-medium text-[13px] text-[var(--text)] truncate">{inv.name}</span>
                    <StockBadge status={inv.status} />
                  </div>
                  <strong className="text-[13px] text-[var(--text)] shrink-0">
                    {formatQty(inv.qty_remaining)} {inv.unit}
                  </strong>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}

function ProductsSubmenu({
  workspace,
  token,
  offerings,
  loading,
  onOpenCreate,
  onSelectPricing,
  onOpenSimulation,
  onRefresh,
}: {
  workspace: Workspace;
  token: string;
  offerings: Offering[];
  loading: boolean;
  onOpenCreate: () => void;
  onSelectPricing: (o: Offering) => void;
  onOpenSimulation: (offeringId?: string) => void;
  onRefresh: () => void;
}) {
  const [search, setSearch] = useState("");
  const [filterType, setFilterType] = useState<"all" | "goods" | "service" | "hybrid">("all");
  const [showArchived, setShowArchived] = useState(false);
  const [actionError, setActionError] = useState("");

  async function toggleArchive(o: Offering) {
    setActionError("");
    try {
      const action = o.is_archived ? "unarchive" : "archive";
      await api(`workspaces/${workspace.workspace_id}/offerings/${o.offering_id}/${action}`, token, {});
      onRefresh();
    } catch (failure) {
      setActionError(formatUnifiedError(failure));
    }
  }

  const filtered = offerings.filter((o) => {
    if (!showArchived && o.is_archived) return false;
    if (filterType !== "all" && o.offering_type !== filterType) return false;
    if (search.trim() && !o.name.toLowerCase().includes(search.trim().toLowerCase())) return false;
    return true;
  });

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[var(--text)]">Produk &amp; Jasa</h1>
          <p className="text-sm text-[var(--muted)]">
            Kelola katalog barang, layanan jasa, harga jual, biaya satuan (WA), dan margin keuntungan.
          </p>
        </div>
        <button type="button" className="btn-primary" onClick={onOpenCreate}>
          <Plus size={16} aria-hidden /> Tambah Produk / Jasa
        </button>
      </div>

      {actionError && (
        <div className="ms-alert ms-alert-error" role="alert">
          {actionError}
        </div>
      )}

      <div className="bento-card flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              ["all", "Semua"],
              ["goods", "Barang"],
              ["service", "Jasa"],
              ["hybrid", "Kombinasi"],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              className={`filter-chip ${filterType === val ? "active" : ""}`}
              onClick={() => setFilterType(val)}
            >
              {label}
            </button>
          ))}
          <label className="inline-flex items-center gap-2 text-xs text-[var(--muted)] ml-2 cursor-pointer">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
              className="w-4 h-4"
            />
            Tampilkan arsip
          </label>
        </div>
        <input
          type="search"
          className="ms-input-sm w-full sm:w-64"
          placeholder="Cari nama produk atau jasa…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          aria-label="Cari nama produk atau jasa"
        />
      </div>

      <section className="bento-card">
        {loading ? (
          <div className="grid gap-3">
            <div className="skeleton-line h-12 w-full" />
            <div className="skeleton-line h-12 w-full" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="empty-state-box">
            <Package size={28} className="text-[var(--muted)] mx-auto mb-2" aria-hidden />
            <p className="font-semibold text-[var(--text)]">Belum ada produk atau jasa yang sesuai</p>
            <p className="text-sm text-[var(--muted)] mb-3">
              Mulai dengan menambahkan produk barang atau layanan jasa pertama Anda.
            </p>
            <button type="button" className="btn-primary" onClick={onOpenCreate}>
              <Plus size={16} aria-hidden /> Tambah Produk / Jasa
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="ms-table">
              <thead>
                <tr>
                  <th>Produk / Jasa</th>
                  <th>Tipe</th>
                  <th className="text-right">Harga Jual</th>
                  <th className="text-right">
                    <span className="inline-flex items-center gap-1">
                      Modal Satuan <HelpTerm term="Costing" compact />
                    </span>
                  </th>
                  <th className="text-right">Margin</th>
                  <th className="text-right">Stok</th>
                  <th className="text-right">Aksi</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((o) => (
                  <tr key={o.offering_id} className={o.is_archived ? "opacity-60" : ""}>
                    <td>
                      <div className="font-semibold text-[var(--text)]">{o.name}</div>
                      {o.description && <div className="text-xs text-[var(--muted)]">{o.description}</div>}
                    </td>
                    <td>
                      <span className="ms-badge ms-badge-info">
                        {o.offering_type === "goods"
                          ? "Barang"
                          : o.offering_type === "service"
                          ? "Jasa"
                          : "Kombinasi"}
                      </span>
                    </td>
                    <td className="text-right tabular-nums font-medium">
                      {idr(o.unit_price_idr)}/{o.unit}
                    </td>
                    <td className="text-right tabular-nums">
                      <div>{idr(o.unit_cost_idr)}</div>
                      {o.cost_source_label && (
                        <div className="text-[11px] text-[var(--muted)]">{o.cost_source_label}</div>
                      )}
                    </td>
                    <td className="text-right tabular-nums">
                      {o.margin_pct !== null && o.margin_pct !== undefined
                        ? `${o.margin_pct.toFixed(1).replace(".", ",")}%`
                        : "—"}
                    </td>
                    <td className="text-right tabular-nums">
                      {o.requires_stock_movement ? `${formatQty(o.qty_on_hand)} ${o.unit}` : "Non-stok"}
                    </td>
                    <td className="text-right">
                      <div className="inline-flex items-center gap-1.5 justify-end">
                        <button
                          type="button"
                          className="btn-secondary btn-xs"
                          onClick={() => onSelectPricing(o)}
                        >
                          Ubah Harga
                        </button>
                        <button
                          type="button"
                          className="btn-secondary btn-xs"
                          onClick={() => onOpenSimulation(o.offering_id)}
                        >
                          Simulasi
                        </button>
                        <button
                          type="button"
                          className="btn-secondary btn-xs"
                          onClick={() => toggleArchive(o)}
                          title={o.is_archived ? "Pulihkan" : "Arsipkan"}
                        >
                          {o.is_archived ? <ArchiveRestore size={14} /> : <Archive size={14} />}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function PurchasesSubmenu({
  workspace,
  profile,
  purchases,
  loading,
  onOpenPurchase,
  onOpenOffering,
}: {
  workspace: Workspace;
  profile?: WorkspaceProfile;
  purchases: PurchaseRecord[];
  loading: boolean;
  onOpenPurchase: () => void;
  onOpenOffering: () => void;
}) {
  const totalOut = purchases.reduce((s, p) => s + p.total_cost_idr, 0);
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[var(--text)]">Pembelian Stok &amp; Bahan</h1>
          <p className="text-sm text-[var(--muted)]">
            {profile && !profile.tracks_inventory
              ? "Mode jasa: pembelian stok fisik dinonaktifkan. Anda dapat mengaktifkan pelacakan stok di Pengaturan."
              : "Pembelian menambah saldo persediaan dan kas keluar; belum dihitung sebagai HPP sebelum produk terjual."}
          </p>
        </div>
        <button type="button" className="btn-primary" onClick={onOpenPurchase}>
          <Plus size={16} aria-hidden /> Catat Pembelian
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <div className="bento-card">
          <div className="text-xs text-[var(--muted)]">Total Transaksi Pembelian</div>
          <div className="text-2xl font-bold tabular-nums mt-1">{purchases.length}</div>
        </div>
        <div className="bento-card">
          <div className="text-xs text-[var(--muted)]">Total Nilai Pembelian Tercatat</div>
          <div className="text-2xl font-bold tabular-nums mt-1">{idr(totalOut)}</div>
        </div>
      </div>

      <section className="bento-card">
        {loading ? (
          <div className="grid gap-3">
            <div className="skeleton-line h-12 w-full" />
            <div className="skeleton-line h-12 w-full" />
          </div>
        ) : purchases.length === 0 ? (
          <div className="empty-state-box">
            <ShoppingCart size={28} className="text-[var(--muted)] mx-auto mb-2" aria-hidden />
            <p className="font-semibold text-[var(--text)]">Belum ada catatan pembelian</p>
            <p className="text-sm text-[var(--muted)] mb-3">
              Catat pembelian stok awal atau bahan baku untuk mengisi saldo persediaan dan menghitung biaya satuan WA.
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              <button type="button" className="btn-primary" onClick={onOpenPurchase}>
                Catat Pembelian Pertama
              </button>
              <button type="button" className="btn-secondary" onClick={onOpenOffering}>
                Tambah Produk Barang
              </button>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="ms-table">
              <thead>
                <tr>
                  <th>Waktu</th>
                  <th>Produk / Bahan</th>
                  <th className="text-right">Jumlah</th>
                  <th className="text-right">Total Biaya</th>
                  <th>Batch / Kedaluwarsa</th>
                </tr>
              </thead>
              <tbody>
                {purchases.map((p) => (
                  <tr key={p.purchase_id}>
                    <td className="tabular-nums text-xs text-[var(--muted)]">
                      {formatShortDateTime(p.occurred_at, workspace.timezone)}
                    </td>
                    <td className="font-medium text-[var(--text)]">{p.offering_name ?? p.offering_id}</td>
                    <td className="text-right tabular-nums">
                      {formatQty(p.qty)} {p.unit ?? ""}
                    </td>
                    <td className="text-right tabular-nums font-semibold">{idr(p.total_cost_idr)}</td>
                    <td className="text-xs text-[var(--muted)] tabular-nums">
                      {p.batch_code || p.expiry_date
                        ? `${p.batch_code || "Batch"} ${p.expiry_date ? `· Exp ${p.expiry_date}` : ""}`
                        : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function SalesSubmenu({
  workspace,
  sales,
  loading,
  onOpenSale,
  onOpenOffering,
}: {
  workspace: Workspace;
  sales: SaleRecord[];
  loading: boolean;
  onOpenSale: () => void;
  onOpenOffering: () => void;
}) {
  const totalRev = sales.reduce((s, x) => s + x.total_revenue_idr, 0);
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[var(--text)]">Penjualan</h1>
          <p className="text-sm text-[var(--muted)]">
            Riwayat penjualan aktual, rincian item, omzet, HPP (WA), dan laba kotor per transaksi.
          </p>
        </div>
        <button type="button" className="btn-primary" onClick={onOpenSale}>
          <Plus size={16} aria-hidden /> Catat Penjualan
        </button>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
        <div className="bento-card">
          <div className="text-xs text-[var(--muted)]">Jumlah Transaksi Penjualan</div>
          <div className="text-2xl font-bold tabular-nums mt-1">{sales.length}</div>
        </div>
        <div className="bento-card">
          <div className="text-xs text-[var(--muted)]">Total Omzet Tercatat</div>
          <div className="text-2xl font-bold tabular-nums mt-1">{idr(totalRev)}</div>
        </div>
      </div>

      <section className="bento-card">
        {loading ? (
          <div className="grid gap-3">
            <div className="skeleton-line h-12 w-full" />
            <div className="skeleton-line h-12 w-full" />
          </div>
        ) : sales.length === 0 ? (
          <div className="empty-state-box">
            <Receipt size={28} className="text-[var(--muted)] mx-auto mb-2" aria-hidden />
            <p className="font-semibold text-[var(--text)]">Belum ada catatan penjualan</p>
            <p className="text-sm text-[var(--muted)] mb-3">
              Catat transaksi penjualan tunai untuk menghitung omzet, HPP, dan laba kotor usaha.
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              <button type="button" className="btn-primary" onClick={onOpenSale}>
                Catat Penjualan Pertama
              </button>
              <button type="button" className="btn-secondary" onClick={onOpenOffering}>
                Kelola Produk &amp; Jasa
              </button>
            </div>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="ms-table">
              <thead>
                <tr>
                  <th>Waktu</th>
                  <th>Rincian Item</th>
                  <th className="text-right">Omzet</th>
                  <th className="text-right">HPP</th>
                  <th className="text-right">Laba Kotor</th>
                  <th>Status Pajak</th>
                </tr>
              </thead>
              <tbody>
                {sales.map((s) => {
                  const gp = s.total_cogs_idr !== null ? s.total_revenue_idr - s.total_cogs_idr : null;
                  return (
                    <tr key={s.sale_id}>
                      <td className="tabular-nums text-xs text-[var(--muted)]">
                        {formatShortDateTime(s.occurred_at, workspace.timezone)}
                      </td>
                      <td className="text-sm">
                        {s.lines.map((l) => `${l.offering_name ?? l.offering_id} (${formatQty(l.qty)} ${l.unit ?? ""})`).join(", ")}
                      </td>
                      <td className="text-right tabular-nums font-semibold">{idr(s.total_revenue_idr)}</td>
                      <td className="text-right tabular-nums">{idr(s.total_cogs_idr)}</td>
                      <td className="text-right tabular-nums font-semibold">{idr(gp)}</td>
                      <td>
                        <span className="ms-badge" title={s.tax_reason}>
                          Belum dinilai
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function InventoryFefoSubmenu({
  workspace,
  profile,
  token,
  rangeReport,
  batches,
  movements,
  loading,
  onOpenPurchase,
  onRefresh,
}: {
  workspace: Workspace;
  profile?: WorkspaceProfile;
  token: string;
  rangeReport?: RangeReport;
  batches: BatchItem[];
  movements: StockMovementItem[];
  loading: boolean;
  onOpenPurchase: () => void;
  onRefresh: () => void;
}) {
  const [editingAlertId, setEditingAlertId] = useState<string | null>(null);
  const [alertInput, setAlertInput] = useState("");
  const [alertError, setAlertError] = useState("");

  async function saveAlert(offeringId: string) {
    setAlertError("");
    try {
      await api(`workspaces/${workspace.workspace_id}/offerings/${offeringId}/stock-alert`, token, {
        min_stock_alert: alertInput,
      }, undefined, "PUT");
      setEditingAlertId(null);
      onRefresh();
    } catch (failure) {
      setAlertError(formatUnifiedError(failure));
    }
  }

  const health = rangeReport?.inventory_health ?? [];

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[var(--text)] flex items-center gap-2">
            Persediaan &amp; FEFO <HelpTerm term="FEFO" compact />
          </h1>
          <p className="text-sm text-[var(--muted)]">
            Pemantauan stok fisik berbasis prioritas kedaluwarsa (FEFO) dan penilaian biaya rata-rata tertimbang (WA).
          </p>
        </div>
        <button type="button" className="btn-primary" onClick={onOpenPurchase}>
          <Plus size={16} aria-hidden /> Tambah Stok (Pembelian)
        </button>
      </div>

      {profile && !profile.tracks_inventory && (
        <div className="ms-alert ms-alert-info">
          <AlertTriangle size={16} aria-hidden />
          <span>
            Profil usaha Anda saat ini berada dalam mode tanpa pelacakan stok. Anda tetap dapat memantau atau mengaktifkannya kembali melalui Pengaturan.
          </span>
        </div>
      )}

      {alertError && (
        <div className="ms-alert ms-alert-error" role="alert">
          {alertError}
        </div>
      )}

      {/* Ringkasan Kondisi per SKU */}
      <section className="bento-card">
        <h2 className="bento-card-title mb-3">Ringkasan Stok per Produk</h2>
        {loading ? (
          <div className="skeleton-line h-14 w-full" />
        ) : health.length === 0 ? (
          <p className="text-sm text-[var(--muted)]">Belum ada produk barang yang melacak persediaan.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="ms-table">
              <thead>
                <tr>
                  <th>Produk</th>
                  <th className="text-right">Sisa Stok</th>
                  <th className="text-right">Batas Menipis</th>
                  <th className="text-right">Nilai Stok</th>
                  <th>Kedaluwarsa Terdekat</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {health.map((item) => (
                  <tr key={item.offering_id}>
                    <td className="font-semibold text-[var(--text)]">{item.name}</td>
                    <td className="text-right tabular-nums">
                      {formatQty(item.qty_remaining)} {item.unit}
                    </td>
                    <td className="text-right tabular-nums">
                      {editingAlertId === item.offering_id ? (
                        <div className="inline-flex items-center gap-1">
                          <input
                            type="number"
                            min={0}
                            step="any"
                            className="ms-input-sm w-20"
                            value={alertInput}
                            onChange={(e) => setAlertInput(e.target.value)}
                          />
                          <button type="button" className="btn-primary btn-xs" onClick={() => saveAlert(item.offering_id)}>
                            Simpan
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="btn-link-sm tabular-nums"
                          onClick={() => {
                            setEditingAlertId(item.offering_id);
                            setAlertInput(item.min_stock_alert);
                          }}
                          title="Ubah batas stok menipis"
                        >
                          {formatQty(item.min_stock_alert)} {item.unit}
                        </button>
                      )}
                    </td>
                    <td className="text-right tabular-nums font-medium">{idr(item.value_idr)}</td>
                    <td className="tabular-nums text-xs text-[var(--muted)]">{item.earliest_expiry ?? "Tidak ada"}</td>
                    <td>
                      <StockBadge status={item.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Antrean Batch FEFO */}
      <section className="bento-card">
        <h2 className="bento-card-title mb-3">Antrean Batch FEFO (Kedaluwarsa Terdekat di Atas)</h2>
        {batches.length === 0 ? (
          <p className="text-sm text-[var(--muted)]">Belum ada batch persediaan yang masuk.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="ms-table">
              <thead>
                <tr>
                  <th>Produk</th>
                  <th>Kode Batch</th>
                  <th>Tanggal Masuk</th>
                  <th>Kedaluwarsa (FEFO)</th>
                  <th className="text-right">Awal / Sisa</th>
                </tr>
              </thead>
              <tbody>
                {batches.map((b) => (
                  <tr key={b.batch_id}>
                    <td className="font-medium text-[var(--text)]">{b.offering_name}</td>
                    <td className="text-xs text-[var(--muted)]">{b.batch_code || b.batch_id}</td>
                    <td className="text-xs tabular-nums text-[var(--muted)]">
                      {formatShortDateTime(b.occurred_at, workspace.timezone)}
                    </td>
                    <td className="text-xs tabular-nums font-medium">
                      {b.expiry_date ?? "Tanpa tanggal kedaluwarsa"}
                    </td>
                    <td className="text-right tabular-nums">
                      {formatQty(b.qty_initial)} / <strong>{formatQty(b.qty_remaining)}</strong> {b.unit}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Mutasi Stok */}
      <section className="bento-card">
        <h2 className="bento-card-title mb-3">Riwayat Mutasi Stok</h2>
        {movements.length === 0 ? (
          <p className="text-sm text-[var(--muted)]">Belum ada mutasi stok tercatat.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="ms-table">
              <thead>
                <tr>
                  <th>Waktu</th>
                  <th>Produk</th>
                  <th>Jenis</th>
                  <th className="text-right">Perubahan Qty</th>
                  <th className="text-right">Nilai</th>
                </tr>
              </thead>
              <tbody>
                {movements.slice(0, 20).map((m) => (
                  <tr key={m.movement_id}>
                    <td className="text-xs tabular-nums text-[var(--muted)]">
                      {formatShortDateTime(m.occurred_at, workspace.timezone)}
                    </td>
                    <td>{m.offering_name ?? m.offering_id}</td>
                    <td>
                      <span className={`ms-badge ${m.movement_type === "purchase_in" ? "ms-badge-info" : "ms-badge-warn"}`}>
                        {m.movement_type === "purchase_in" ? "Masuk (Beli)" : "Keluar (Jual)"}
                      </span>
                    </td>
                    <td className="text-right tabular-nums font-medium">
                      {m.qty_delta} {m.unit ?? ""}
                    </td>
                    <td className="text-right tabular-nums">{idr(m.total_cost_idr)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}

function FinanceSubmenu({
  workspace,
  dailyReport,
  rangeReport,
  selectedDate,
  setSelectedDate,
  loading,
  onRefresh,
}: {
  workspace: Workspace;
  dailyReport?: DailyReport;
  rangeReport?: RangeReport;
  selectedDate: string;
  setSelectedDate: (d: string) => void;
  loading: boolean;
  onRefresh: () => void;
}) {
  function exportCsv() {
    if (!dailyReport) return;
    const rows = [
      ["Metrik", "Nilai (IDR)", "Periode"],
      ["Omzet", String(dailyReport.revenue_idr), dailyReport.period.date],
      ["HPP", String(dailyReport.cogs_idr ?? "Belum dinilai"), dailyReport.period.date],
      ["Laba Kotor", String(dailyReport.gross_profit_idr ?? "Belum dinilai"), dailyReport.period.date],
      ["Kas Masuk", String(dailyReport.cash_in_idr), dailyReport.period.date],
      ["Kas Keluar", String(dailyReport.cash_out_idr), dailyReport.period.date],
      ["Arus Kas Bersih", String(dailyReport.net_cash_flow_idr), dailyReport.period.date],
      ["Nilai Stok Akhir", String(dailyReport.ending_inventory.total_value_idr), dailyReport.period.date],
    ];
    const csv = rows.map((r) => r.map((v) => `"${v.replaceAll('"', '""')}"`).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `laporan-keuangan-${workspace.name.toLowerCase().replace(/\s+/g, "-")}-${dailyReport.period.date}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const grossMargin =
    dailyReport && dailyReport.gross_profit_idr !== null && dailyReport.revenue_idr > 0
      ? `${((dailyReport.gross_profit_idr / dailyReport.revenue_idr) * 100).toFixed(2).replace(".", ",")}%`
      : "—";

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[var(--text)]">Keuangan &amp; Laporan Harian</h1>
          <p className="text-sm text-[var(--muted)]">
            Pemisahan tegas antara Omzet, HPP, Laba Kotor, dan Arus Kas Bersih agar keputusan usaha akurat.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="inline-flex items-center gap-2 text-xs font-medium text-[var(--muted)]">
            <span>Tanggal ({workspace.timezone}):</span>
            <input
              type="date"
              className="ms-input-sm"
              value={selectedDate}
              onChange={(e) => e.target.value && setSelectedDate(e.target.value)}
            />
          </label>
          <button type="button" className="btn-secondary btn-sm" onClick={exportCsv} disabled={!dailyReport}>
            <Download size={14} aria-hidden /> Ekspor CSV
          </button>
          <button type="button" className="btn-secondary btn-sm" onClick={onRefresh}>
            <RefreshCw size={14} aria-hidden /> Segarkan
          </button>
        </div>
      </div>

      {/* Authoritative Daily Report Split: Profit vs Cashflow */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="bento-card astryx-card business-panel">
          <h2 className="bento-card-title mb-3 flex items-center gap-1.5">
            Laba Rugi Operasional ({selectedDate}) <HelpTerm term="Laba" compact />
          </h2>
          {loading || !dailyReport ? (
            <div className="skeleton-line h-28 w-full" />
          ) : (
            <dl className="grid grid-cols-2 gap-3 tabular-nums">
              <div className="metric-box">
                <dt className="inline-flex items-center gap-1">
                  Omzet <HelpTerm term="Omzet" compact />
                </dt>
                <dd>{idr(dailyReport.revenue_idr)}</dd>
              </div>
              <div className="metric-box">
                <dt className="inline-flex items-center gap-1">
                  HPP <HelpTerm term="HPP" compact />
                </dt>
                <dd>{idr(dailyReport.cogs_idr)}</dd>
              </div>
              <div className="metric-box">
                <dt>Laba kotor</dt>
                <dd>{idr(dailyReport.gross_profit_idr)}</dd>
              </div>
              <div className="metric-box">
                <dt className="inline-flex items-center gap-1">
                  Margin kotor <HelpTerm term="Margin" compact />
                </dt>
                <dd>{grossMargin}</dd>
              </div>
            </dl>
          )}
          <p className="text-xs text-[var(--muted)] mt-3">
            Status pajak: <strong>Belum dinilai</strong> (tidak diasumsikan Rp0 secara diam-diam).
          </p>
        </section>

        <section className="bento-card astryx-card business-panel">
          <h2 className="bento-card-title mb-3 flex items-center gap-1.5">
            Arus Kas &amp; Nilai Persediaan ({selectedDate}) <HelpTerm term="Arus kas" compact />
          </h2>
          {loading || !dailyReport ? (
            <div className="skeleton-line h-28 w-full" />
          ) : (
            <dl className="grid grid-cols-2 gap-3 tabular-nums">
              <div className="metric-box">
                <dt>Kas masuk</dt>
                <dd>{idr(dailyReport.cash_in_idr)}</dd>
              </div>
              <div className="metric-box">
                <dt>Kas keluar</dt>
                <dd>{idr(dailyReport.cash_out_idr)}</dd>
              </div>
              <div className="metric-box">
                <dt>Arus kas bersih</dt>
                <dd className={dailyReport.net_cash_flow_idr < 0 ? "text-[var(--sem-negative)]" : ""}>
                  {idr(dailyReport.net_cash_flow_idr)}
                </dd>
              </div>
              <div className="metric-box">
                <dt className="inline-flex items-center gap-1">
                  Nilai stok akhir <HelpTerm term="Persediaan" compact />
                </dt>
                <dd>{idr(dailyReport.ending_inventory.total_value_idr)}</dd>
              </div>
            </dl>
          )}
          <p className="text-xs text-[var(--muted)] mt-3">
            Catatan: Arus kas bisa negatif saat Anda belanja stok baru, meskipun laba kotor penjualan bernilai positif.
          </p>
        </section>
      </div>

      {rangeReport && (
        <CashflowBarChart series={rangeReport.daily_series} loading={loading} onRetry={onRefresh} />
      )}

      {/* Mutasi Kas */}
      <section className="bento-card">
        <h2 className="bento-card-title mb-3">Mutasi Kas ({selectedDate})</h2>
        {!dailyReport?.drill_down.cash_movements?.length ? (
          <p className="text-sm text-[var(--muted)]">Belum ada mutasi kas pada tanggal {selectedDate}.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="ms-table">
              <thead>
                <tr>
                  <th>Waktu</th>
                  <th>Arah</th>
                  <th>Referensi</th>
                  <th className="text-right">Nominal</th>
                </tr>
              </thead>
              <tbody>
                {dailyReport.drill_down.cash_movements.map((c) => (
                  <tr key={c.cash_id}>
                    <td className="text-xs tabular-nums text-[var(--muted)]">
                      {formatShortDateTime(c.occurred_at, workspace.timezone)}
                    </td>
                    <td>
                      <span className={`inline-flex items-center gap-1 ms-badge ${c.direction === "in" ? "ms-badge-ok" : "ms-badge-warn"}`}>
                        {c.direction === "in" ? <ArrowDownLeft size={12} /> : <ArrowUpRight size={12} />}
                        {c.direction === "in" ? "Kas Masuk" : "Kas Keluar"}
                      </span>
                    </td>
                    <td className="text-xs text-[var(--muted)]">
                      {c.reference_type} · <code>{c.reference_id}</code>
                    </td>
                    <td className="text-right tabular-nums font-semibold">{idr(c.amount_idr)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
