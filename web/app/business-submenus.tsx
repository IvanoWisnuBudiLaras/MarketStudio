"use client";

import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import Image from "next/image";
import {
  Archive,
  ArchiveRestore,
  ArrowRight,
  Boxes,
  Calculator,
  Calendar,
  ChartNoAxesColumnIncreasing,
  Coins,
  PackagePlus,
  Percent,
  Plus,
  RefreshCw,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  Tag,
  TrendingUp,
  Wallet,
} from "lucide-react";
import {
  formatUserError,
  type AIReviewItem,
  type DailyReport,
  type InventoryBatch,
  type Offering,
  type RangeReport,
  type Workspace,
  type WorkspaceProfile,
} from "./client";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { CashflowBarChart, MiniSparkline, SalesTrendChart } from "./charts";
import { GlossarySlideButton, HelpTip, trapTabKey } from "./glossary";
import { Panel } from "./panel";

export type BusinessSubmenu =
  | "ringkasan"
  | "produk"
  | "pembelian"
  | "penjualan"
  | "persediaan"
  | "keuangan"
  | "simulasi"
  | "benchmark";

const currency = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});

export const idr = (value: number | null | undefined) =>
  value === null || value === undefined ? "Belum dinilai" : currency.format(value);

function getGreeting() {
  const h = new Date().getHours();
  if (h < 11) return "Selamat pagi";
  if (h < 15) return "Selamat siang";
  if (h < 18) return "Selamat sore";
  return "Selamat malam";
}

function formatDateTimeShort(iso: string) {
  try {
    const d = new Date(iso);
    return new Intl.DateTimeFormat("id-ID", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    }).format(d);
  } catch {
    return iso;
  }
}

export function ActionForm({
  label,
  onSubmit,
  children,
}: {
  label: string;
  onSubmit: (data: FormData) => Promise<void>;
  children: ReactNode;
}) {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    const form = event.currentTarget;
    try {
      await onSubmit(new FormData(form));
      form.reset();
      setMessage("Tersimpan.");
    } catch (failure) {
      setError(formatUserError(failure, "Koneksi terputus. Coba kembali dengan data yang sama."));
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return (
    <form className="grid gap-3" onSubmit={submit}>
      <fieldset className="grid gap-3" disabled={busy}>
        {children}
        <button className="justify-self-start" disabled={busy}>
          {busy ? "Memproses…" : label}
          <ArrowRight size={16} aria-hidden />
        </button>
      </fieldset>
      {error && <p role="alert" className="text-sm">{error}</p>}
      {message && <p role="status" className="text-sm font-medium text-[var(--success-text)]">{message}</p>}
    </form>
  );
}

function Field({
  label,
  name,
  type = "text",
  step,
  min,
  placeholder,
  required = true,
}: {
  label: string;
  name: string;
  type?: string;
  step?: string;
  min?: string;
  placeholder?: string;
  required?: boolean;
}) {
  return (
    <label>
      {label}
      <input name={name} type={type} step={step} min={min} placeholder={placeholder} required={required} />
    </label>
  );
}

function text(data: FormData, field: string) {
  return String(data.get(field) ?? "");
}

export function TransactionForm({
  kind,
  offerings,
  hasExpiry,
  save,
}: {
  kind: "purchases" | "sales";
  offerings: Offering[];
  hasExpiry?: boolean;
  save: (endpoint: string, body: object) => Promise<void>;
}) {
  const purchase = kind === "purchases";
  const [selectedId, setSelectedId] = useState(offerings[0]?.offering_id ?? "");
  const selectedOffering = offerings.find((o) => o.offering_id === selectedId) ?? offerings[0];
  const isServiceSale = !purchase && Boolean(selectedOffering && !selectedOffering.requires_stock_movement);

  return (
    <ActionForm
      label={purchase ? "Catat pembelian" : "Catat penjualan"}
      onSubmit={(data) => {
        const item = { offering_id: text(data, "product"), qty: text(data, "qty") };
        const amount = Number(data.get("amount"));
        const exp = text(data, "expires_at").trim();
        const rawDirectCost = text(data, "direct_cost_idr").trim();
        return save(
          kind,
          purchase
            ? {
                ...item,
                payment_method: "cash",
                total_cost_idr: amount,
                ...(exp ? { expires_at: exp } : {}),
              }
            : {
                lines: [
                  {
                    ...item,
                    total_price_idr: amount,
                    ...(isServiceSale && rawDirectCost !== "" ? { direct_cost_idr: Number(rawDirectCost) } : {}),
                  },
                ],
                payment_method: "cash",
              },
        );
      }}
    >
      <label>
        Produk
        <select name="product" value={selectedOffering?.offering_id ?? ""} onChange={(e) => setSelectedId(e.target.value)}>
          {offerings.map((item) => (
            <option key={item.offering_id} value={item.offering_id}>
              {item.name} ({item.unit})
            </option>
          ))}
        </select>
      </label>
      <Field label="Jumlah" name="qty" type="number" min="0" step="any" />
      <Field
        label={purchase ? "Total biaya (Rp)" : "Total penjualan (Rp)"}
        name="amount"
        type="number"
        min="0"
        step="1"
      />
      {isServiceSale && (
        <div className="space-y-1">
          <Field
            label="Total biaya langsung aktual baris ini (Rp, opsional)"
            name="direct_cost_idr"
            type="number"
            min="0"
            step="1"
            required={false}
          />
          <p className="text-xs text-[var(--text-muted)] m-0">
            Isi total biaya langsung aktual untuk seluruh kuantitas pada baris ini (bukan per unit). Kosongkan jika belum diketahui.
          </p>
        </div>
      )}
      {purchase && hasExpiry && (
        <label>
          Tanggal Kedaluwarsa (FEFO, opsional)
          <input name="expires_at" type="date" />
        </label>
      )}
    </ActionForm>
  );
}

export function AIReviewPanel({
  review,
  loading,
  error,
  onRun,
  disabled,
}: {
  review?: AIReviewItem;
  loading: boolean;
  error: string;
  onRun: () => void;
  disabled: boolean;
}) {
  return (
    <section className="ai-review-bento" aria-labelledby="ai-review-heading">
      <div className="flex items-center gap-2 mb-1">
        <Sparkles size={17} className="text-[var(--ai-accent)]" aria-hidden />
        <span className="ai-chip">Business Studio AI</span>
      </div>
      <h2 id="ai-review-heading" className="m-0 text-base font-bold text-[var(--text-primary)] mb-2">
        AI Business Review
      </h2>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <p className="text-xs text-[var(--text-secondary)] m-0">
          Analisis berbasis angka laporan aktual.
        </p>
        <button
          type="button"
          onClick={onRun}
          disabled={disabled || loading}
          aria-busy={loading}
          className="review-action-btn"
        >
          <Sparkles size={15} aria-hidden />
          {loading ? "Menganalisis laporan…" : review ? "Perbarui AI Review" : "Jalankan AI Review"}
        </button>
      </div>

      {loading && (
        <div className="grid gap-2 py-2" role="status">
          <p className="text-xs text-[var(--text-muted)]">Menghubungkan analisis AI ke snapshot laporan…</p>
          <div className="skeleton h-4 w-4/5" />
          <div className="skeleton h-4 w-3/5" />
        </div>
      )}

      {error && (
        <p role="alert" className="text-sm font-medium mt-2">
          {error}
        </p>
      )}

      {!loading && !error && !review && (
        <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
          Klik &quot;Jalankan AI Review&quot; untuk menganalisis metrik omzet, HPP, arus kas, dan stok akhir periode ini
          dengan rujukan angka riil.
        </p>
      )}

      {!loading && review && (
        <article className="ai-review-content grid gap-3 mt-2" aria-label="Hasil AI Business Review">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`provenance-badge ${
                review.provider_mode === "live_provider"
                  ? "live"
                  : review.provider_mode === "stub_test"
                  ? "stub"
                  : "fallback"
              }`}
            >
              {review.provider_mode === "live_provider"
                ? `AI Terhubung (${review.config_status.provider ?? "Provider"}: ${review.config_status.model ?? "Model"})`
                : review.provider_mode === "stub_test"
                ? "Simulasi AI (Stub Test)"
                : `Fallback Deterministik (Lokal${review.fallback_reason ? `: ${review.fallback_reason}` : ""})`}
            </span>
          </div>

          <div className="review-summary">
            <h3 className="font-semibold text-sm mb-1">Ringkasan Analisis</h3>
            <p className="text-xs leading-relaxed text-[var(--text-secondary)]">{review.review.summary}</p>
          </div>

          {review.review.highlights.length > 0 && (
            <div className="review-highlights">
              <h3 className="font-semibold text-sm mb-1">Temuan Kunci</h3>
              <ul className="list-disc pl-4 space-y-1 text-xs text-[var(--text-secondary)]">
                {review.review.highlights.map((h, i) => (
                  <li key={i}>{h}</li>
                ))}
              </ul>
            </div>
          )}

          {review.review.missing_data.length > 0 && (
            <div className="text-xs text-[var(--text-secondary)] bg-[var(--surface-elevated)] border border-[var(--border)] rounded-lg p-2.5">
              <h4 className="font-semibold text-[var(--text-primary)] mb-1">Catatan Data &amp; Batasan:</h4>
              <ul className="list-disc pl-4 space-y-0.5">
                {review.review.missing_data.map((m, i) => (
                  <li key={i}>{m}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="text-[11px] text-[var(--text-muted)] border-t border-[var(--border)] pt-2 flex flex-wrap gap-x-3 gap-y-1">
            <span>Snapshot: <code>{review.review.citations.snapshot_id}</code></span>
            <span>Periode: {review.review.citations.period_date}</span>
            <span>{review.review.citations.source_ids.length} transaksi diverifikasi</span>
            <span>Bersifat read-only dan tidak mengubah transaksi.</span>
          </div>
        </article>
      )}
    </section>
  );
}

export interface BusinessSharedProps {
  workspace: Workspace;
  profile: WorkspaceProfile | null;
  userName: string;
  date: string;
  onDateChange: (d: string) => void;
  rangeDays: number;
  onRangeDaysChange: (days: number) => void;
  offerings: Offering[];
  archivedOfferings: Offering[];
  batches: InventoryBatch[];
  report?: DailyReport;
  rangeReport?: RangeReport;
  loadingReport: boolean;
  loadingRange: boolean;
  reportError: string;
  rangeError: string;
  onRetryReport: () => void;
  onRetryRange: () => void;
  save: (endpoint: string, body: object) => Promise<void>;
  aiEnabled?: boolean;
  aiReview?: AIReviewItem;
  loadingReview: boolean;
  reviewError: string;
  onRunAiReview: () => void;
  onNavigateSubmenu: (sub: BusinessSubmenu) => void;
  onNavigateStudio: (studio: "intelligence" | "worksheet" | "creative", sub?: string) => void;
}

export function PaginationBar({
  page,
  totalItems,
  pageSize,
  onPageChange,
}: {
  page: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (p: number) => void;
}) {
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  if (totalItems <= pageSize) return null;
  const start = (page - 1) * pageSize + 1;
  const end = Math.min(totalItems, page * pageSize);
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 pt-3 mt-3 border-t border-[var(--border)] text-xs text-[var(--text-muted)]">
      <span className="tabular-nums">
        Menampilkan {start}–{end} dari {totalItems} data
      </span>
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          className="btn-secondary !px-2.5 !py-1 text-xs"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          &larr; Sebelumnya
        </button>
        <span className="px-2 font-semibold text-[var(--text-primary)] tabular-nums">
          {page} / {totalPages}
        </span>
        <button
          type="button"
          className="btn-secondary !px-2.5 !py-1 text-xs"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          Berikutnya &rarr;
        </button>
      </div>
    </div>
  );
}

export function RingkasanBentoView(props: BusinessSharedProps) {
  const {
    workspace,
    profile,
    userName,
    date,
    onDateChange,
    rangeDays,
    onRangeDaysChange,
    offerings,
    batches,
    report,
    rangeReport,
    loadingReport,
    loadingRange,
    reportError,
    rangeError,
    onRetryReport,
    onRetryRange,
    save,
    aiEnabled = true,
    aiReview,
    loadingReview,
    reviewError,
    onRunAiReview,
    onNavigateSubmenu,
    onNavigateStudio,
  } = props;

  const inventory = offerings.filter((o) => o.requires_stock_movement);
  const tracksInventory = profile ? profile.has_inventory : true;
  const tracksRawMaterials = Boolean(profile?.has_raw_materials);
  const tracksProduction = Boolean(profile?.has_production);
  const tracksExpiry = Boolean(profile?.has_expiry);
  const canPurchase = tracksInventory || tracksRawMaterials || tracksProduction;
  const grossMargin =
    report && report.gross_profit_idr !== null && report.revenue_idr > 0
      ? new Intl.NumberFormat("id-ID", { style: "percent", maximumFractionDigits: 2 }).format(
          report.gross_profit_idr / report.revenue_idr,
        )
      : "—";

  const sparkRev = rangeReport?.series.map((s) => s.revenue_idr) ?? [];
  const sparkProfit = rangeReport?.series.every((s) => s.gross_profit_idr !== null)
    ? rangeReport.series.map((s) => s.gross_profit_idr as number)
    : [];

  const [selectedOfferingId, setSelectedOfferingId] = useState<string | null>(null);
  const selectedOffering = offerings.find((o) => o.offering_id === selectedOfferingId) ?? null;

  const periodOptions = [
    { label: "Harian", days: 1 },
    { label: "Mingguan", days: 7 },
    { label: "Bulanan", days: 30 },
    { label: "Tahunan", days: 365 },
    { label: "Maks", days: 1825 },
  ];

  const [offeringTrendSeries, setOfferingTrendSeries] = useState<RangeReport["series"] | null>(null);

  useEffect(() => {
    if (!selectedOffering) {
      setOfferingTrendSeries(null);
      return;
    }
    let cancelled = false;
    const endDate = date || report?.period?.date || new Date().toISOString().slice(0, 10);
    fetch(
      `/api/workspaces/${encodeURIComponent(workspace.workspace_id)}/reports/range?end_date=${encodeURIComponent(endDate)}&days=${rangeDays}&offering_id=${encodeURIComponent(selectedOffering.offering_id)}`
    )
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("fetch failed"))))
      .then((res: { report: RangeReport }) => {
        if (!cancelled) setOfferingTrendSeries(res.report.series);
      })
      .catch(() => {
        if (!cancelled) setOfferingTrendSeries(null);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedOffering, workspace.workspace_id, rangeDays, report?.period?.date]);

  const trendSeries = selectedOffering ? (offeringTrendSeries ?? []) : (rangeReport?.series ?? []);

  return (
    <div className="grid gap-5 min-w-0">
      {/* Header: Business Studio / Ringkasan Usaha & Period Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="text-xs font-semibold uppercase tracking-wider text-[var(--brand)]">
            Business Studio
          </span>
          <h1 className="m-0 mt-0.5 text-2xl font-bold leading-tight text-[var(--text-primary)]">
            Ringkasan Usaha
          </h1>
          <p className="text-sm text-[var(--text-muted)] m-0 mt-0.5">
            {getGreeting()}, <strong className="text-[var(--text-primary)]">{userName}</strong> — pantau penjualan, biaya, persediaan, dan laba{" "}
            {workspace.name} ({profile?.sector ?? "UMKM"}).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <GlossarySlideButton />
          <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] text-xs text-[var(--text-secondary)]">
            <Calendar size={14} className="text-[var(--text-muted)] shrink-0" aria-hidden />
            <span className="sr-only">Tanggal ({workspace.timezone})</span>
            <input
              type="date"
              aria-label={`Tanggal (${workspace.timezone})`}
              value={date}
              onChange={(e) => e.target.value && onDateChange(e.target.value)}
              className="!border-0 !p-0 !min-h-[32px] !w-auto text-xs bg-transparent text-[var(--text-primary)]"
            />
          </label>
          <div className="segmented-toggle" role="group" aria-label="Rentang grafik">
            {periodOptions.map((opt) => (
              <button
                key={opt.days}
                type="button"
                className={`seg-btn ${rangeDays === opt.days ? "active" : ""}`}
                onClick={() => onRangeDaysChange(opt.days)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Daily financial metrics; the range selector above applies to trend charts. */}
      {report && !reportError && <p className="text-xs text-[var(--text-muted)] m-0">Angka harian: {report.period.date} ({report.period.timezone}). Pilihan periode berlaku untuk grafik tren.</p>}
      {loadingReport && !report ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4" aria-busy="true">
          <p role="status" className="sr-only">Memuat laporan…</p>
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="kpi-card">
              <div className="skeleton h-4 w-20" />
              <div className="skeleton h-7 w-28" />
            </div>
          ))}
        </div>
      ) : reportError ? (
        <div className="state-box error" role="alert">
          <p className="text-sm font-medium">{reportError}</p>
          <Button variant="secondary" size="sm" label="Muat ulang data usaha" onClick={onRetryReport} />
        </div>
      ) : (
        report && (
          <dl className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 m-0">
            <div className="kpi-card">
              <div className="kpi-top">
                <span className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-[var(--brand-soft)] text-[var(--brand)]">
                  <ShoppingCart size={18} aria-hidden />
                </span>
                <MiniSparkline values={sparkRev} tone="brand" />
              </div>
              <dt className="kpi-label-row">Penjualan <HelpTip term="Omzet" /></dt>
              <dd className="kpi-value tabular-nums">{idr(report.revenue_idr)}</dd>
            </div>

            <div className="kpi-card">
              <div className="kpi-top">
                <span className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-[var(--danger-bg)] text-[var(--danger-text)]">
                  <ShoppingBag size={18} aria-hidden />
                </span>
                <MiniSparkline values={rangeReport?.series.map((s) => s.cash_out_idr) ?? []} tone="danger" />
              </div>
              <dt className="kpi-label-row">Pengeluaran</dt>
              <dd className="kpi-value tabular-nums">{idr(report.cash_out_idr)}</dd>
            </div>

            <div className="kpi-card">
              <div className="kpi-top">
                <span className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-[var(--success-bg)] text-[var(--success-text)]">
                  <Boxes size={18} aria-hidden />
                </span>
              </div>
              <dt className="kpi-label-row">Persediaan <HelpTip term="Persediaan" /></dt>
              <dd className="kpi-value tabular-nums">
                {report.ending_inventory.items.length} item
                <span className="block text-xs font-normal text-[var(--text-muted)] mt-0.5">
                  {idr(report.ending_inventory.total_value_idr)}
                </span>
              </dd>
            </div>

            <div className="kpi-card">
              <div className="kpi-top">
                <span className="inline-flex items-center justify-center w-9 h-9 rounded-xl bg-[var(--warning-bg)] text-[var(--warning-text)]">
                  <Coins size={18} aria-hidden />
                </span>
                <MiniSparkline values={sparkProfit} tone="warning" />
              </div>
              <dt className="kpi-label-row">Laba Kotor <HelpTip term="Laba" /></dt>
              <dd className="kpi-value tabular-nums">
                {idr(report.gross_profit_idr)}
                <span className="block text-xs font-normal text-[var(--text-muted)] mt-0.5">
                  Margin {grossMargin}
                </span>
              </dd>
            </div>
          </dl>
        )
      )}

      {/* Row 2: Tren Penjualan + Katalog Produk Usaha (clickable filter) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-7 grid gap-2 min-w-0">
          <SalesTrendChart
            series={trendSeries}
            loading={loadingRange}
            error={rangeError}
            onRetry={onRetryRange}
            onEmptyAction={() => onNavigateSubmenu("penjualan")}
          />
        </div>

        <div className="lg:col-span-5 bento-card min-w-0">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div>
              <h3 className="text-sm font-bold m-0 text-[var(--text-primary)]">Katalog Usaha</h3>
              <p className="text-[11px] text-[var(--text-muted)] m-0">Klik baris produk untuk menyesuaikan tren penjualan</p>
            </div>
            <button type="button" className="link-btn text-xs font-semibold" onClick={() => onNavigateSubmenu("produk")}>
              Kelola &rarr;
            </button>
          </div>
          {!offerings.length ? (
            <div className="state-box empty !py-6">
              <p className="text-xs text-[var(--text-muted)]">Belum ada produk terdaftar.</p>
            </div>
          ) : (
            <div className="max-h-64 overflow-x-auto overflow-y-auto">
              <table className="w-full">
                <thead>
                  <tr>
                    <th>Produk</th>
                    <th>Harga jual</th>
                    <th className="text-right">Biaya WA <HelpTip term="Costing" /></th>
                  </tr>
                </thead>
                <tbody>
                  {offerings.map((offering) => {
                    const isSelected = offering.offering_id === selectedOfferingId;
                    return (
                      <tr
                        key={offering.offering_id}
                        onClick={() =>
                          setSelectedOfferingId(isSelected ? null : offering.offering_id)
                        }
                        className={`cursor-pointer transition-colors ${
                          isSelected ? "bg-[var(--brand-soft)]" : "hover:bg-[var(--surface-elevated)]"
                        }`}
                      >
                        <td className="font-medium text-xs">{offering.name}</td>
                        <td className="tabular-nums text-xs whitespace-nowrap">
                          {idr(offering.unit_price_idr)}/{offering.unit}
                        </td>
                        <td className="tabular-nums text-xs text-right whitespace-nowrap">
                          {idr(offering.unit_cost_idr)}
                          {offering.unit_cost_idr !== null && `/${offering.unit}`}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Row 3: Pemasukan & Pengeluaran (2-color chart) + Ringkasan Keuangan */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-7 min-w-0">
          <CashflowBarChart
            series={rangeReport?.series ?? []}
            loading={loadingRange}
            error={rangeError}
            onRetry={onRetryRange}
          />
        </div>

        <div className="lg:col-span-5 bento-card min-w-0">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div>
              <h3 className="text-sm font-bold m-0 text-[var(--text-primary)]">Ringkasan Keuangan</h3>
              <p className="text-[11px] text-[var(--text-muted)] m-0">Periode {date}</p>
            </div>
            <Button
              variant="ghost"
              size="sm"
              isIconOnly
              icon={<RefreshCw size={15} aria-hidden />}
              label="Muat ulang"
              onClick={onRetryReport}
            />
          </div>

          {report ? (
            <div className="grid gap-2 text-xs">
              <div className="flex items-center justify-between py-1.5 px-2.5 rounded-lg">
                <span className="text-[var(--text-secondary)]">Pendapatan (Omzet)</span>
                <span className="font-semibold tabular-nums">{idr(report.revenue_idr)}</span>
              </div>
              <div className="flex items-center justify-between py-1.5 px-2.5 rounded-lg">
                <span className="text-[var(--text-secondary)] flex items-center gap-1">HPP <HelpTip term="HPP" /></span>
                <span className="font-semibold tabular-nums">{idr(report.cogs_idr)}</span>
              </div>
              <div className="flex items-center justify-between py-2 px-2.5 rounded-lg bg-[var(--brand-soft)] text-[var(--brand)]">
                <span className="font-bold">Laba Kotor</span>
                <span className="font-bold tabular-nums">{idr(report.gross_profit_idr)}</span>
              </div>
              <div className="flex items-center justify-between py-1.5 px-2.5 rounded-lg">
                <span className="text-[var(--text-secondary)]">Penerimaan Kas</span>
                <span className="font-semibold tabular-nums">{idr(report.cash_in_idr)}</span>
              </div>
              <div className="flex items-center justify-between py-1.5 px-2.5 rounded-lg border-t border-[var(--border)] pt-2">
                <span className="font-medium text-[var(--text-primary)]">Arus Kas Bersih</span>
                <span className="font-bold tabular-nums">{idr(report.net_cash_flow_idr)}</span>
              </div>
              <div className="flex items-center justify-between pt-1 text-[11px] text-[var(--text-muted)]">
                <span>Status pajak</span>
                <Badge variant="neutral" label="Belum dinilai" />
              </div>
            </div>
          ) : (
            <p className="text-xs text-[var(--text-muted)]">Memuat ringkasan keuangan…</p>
          )}
        </div>
      </div>

      {/* Row 4: Bottom 3-Column Bento Row */}
      <div className="bento-grid-12">
        <div className="col-span-4 bento-card">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div>
              <h3 className="text-sm font-bold m-0">Produk/Jasa Terlaris</h3>
              <p className="text-[11px] text-[var(--text-muted)]">Berdasarkan omzet {rangeDays} hari terakhir</p>
            </div>
            <button type="button" className="link-btn text-xs font-semibold" onClick={() => onNavigateSubmenu("produk")}>
              Lihat Semua &rarr;
            </button>
          </div>
          {!rangeReport?.top_offerings.length ? (
            <div className="state-box empty !py-6">
              <p className="text-xs text-[var(--text-muted)]">Belum ada data penjualan pada rentang ini.</p>
            </div>
          ) : (
            <ul className="grid gap-2.5">
              {rangeReport.top_offerings.map((item, idx) => (
                <li
                  key={item.offering_id}
                  className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)]"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-6 h-6 rounded-full bg-[var(--brand-soft)] text-[var(--brand)] text-xs font-bold flex items-center justify-center shrink-0">
                      {idx + 1}
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">{item.name}</div>
                      <div className="text-[11px] text-[var(--text-muted)] tabular-nums">
                        {item.qty_sold.toLocaleString("id-ID")} {item.unit}
                      </div>
                    </div>
                  </div>
                  <span className="text-xs font-bold tabular-nums shrink-0">{idr(item.revenue_idr)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="col-span-4 bento-card">
          <div className="flex items-center justify-between gap-2 mb-3">
            <div>
              <h3 className="text-sm font-bold m-0">Transaksi Terbaru</h3>
              <p className="text-[11px] text-[var(--text-muted)]">Penjualan &amp; pembelian aktual</p>
            </div>
            <button type="button" className="link-btn text-xs font-semibold" onClick={() => onNavigateSubmenu("keuangan")}>
              Lihat Semua &rarr;
            </button>
          </div>
          {!rangeReport?.recent_transactions.length ? (
            <div className="state-box empty !py-6">
              <p className="text-xs text-[var(--text-muted)]">Belum ada transaksi tercatat.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th>Waktu</th>
                  <th>Jenis</th>
                  <th className="text-right">Nominal</th>
                </tr>
              </thead>
              <tbody>
                {rangeReport.recent_transactions.slice(0, 5).map((tx) => (
                  <tr key={tx.id}>
                    <td className="text-[11px] text-[var(--text-muted)] whitespace-nowrap tabular-nums">
                      {formatDateTimeShort(tx.occurred_at)}
                    </td>
                    <td>
                      <span className={`status-pill ${tx.kind === "sale" ? "ok" : "info"}`}>
                        {tx.kind === "sale" ? "Penjualan" : "Pembelian"}
                      </span>
                    </td>
                    <td className="text-xs font-semibold text-right tabular-nums whitespace-nowrap">
                      {idr(tx.amount_idr)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
        </div>

        {(tracksInventory || tracksRawMaterials) && (
          <div className="col-span-4 bento-card">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div>
                <h3 className="text-sm font-bold m-0">Kondisi Persediaan</h3>
                <p className="text-[11px] text-[var(--text-muted)]">
                  {tracksExpiry ? "Prioritas stok & FEFO" : "Pantauan stok barang & bahan"}
                </p>
              </div>
              <button type="button" className="link-btn text-xs font-semibold" onClick={() => onNavigateSubmenu("persediaan")}>
                Lihat Semua &rarr;
              </button>
            </div>
            {!inventory.length ? (
              <div className="state-box empty !py-6">
                <p className="text-xs text-[var(--text-muted)]">
                  Belum ada produk dengan pelacakan stok.
                </p>
              </div>
            ) : (
              <ul className="grid gap-2">
                {inventory.slice(0, 5).map((item) => {
                  const qtyNum = Number(item.qty_on_hand ?? 0);
                  const expBatch = tracksExpiry
                    ? batches.find(
                        (b) => b.offering_id === item.offering_id && Number(b.qty_remaining) > 0 && b.expiry_status !== "no_expiry",
                      )
                    : undefined;
                  let badgeLabel = "Aman";
                  let badgeTone: "ok" | "warn" | "danger" = "ok";
                  if (item.qty_on_hand == null) {
                    badgeLabel = "Akses dibatasi";
                    badgeTone = "warn";
                  } else if (qtyNum <= 0) {
                    badgeLabel = "Habis";
                    badgeTone = "danger";
                  } else if (expBatch?.expiry_status === "expired") {
                    badgeLabel = "Kedaluwarsa";
                    badgeTone = "danger";
                  } else if (expBatch?.expiry_status === "expiring_soon") {
                    badgeLabel = "Segera Exp";
                    badgeTone = "warn";
                  } else if (qtyNum <= 3) {
                    badgeLabel = "Menipis";
                    badgeTone = "warn";
                  }
                  return (
                    <li
                      key={item.offering_id}
                      className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)]"
                    >
                      <span className="text-xs font-semibold truncate">{item.name}</span>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className={`status-pill ${badgeTone}`}>{badgeLabel}</span>
                        <span className="text-xs font-bold tabular-nums">
                          {item.qty_on_hand == null ? "—" : `${qtyNum.toLocaleString("id-ID")} ${item.unit}`}
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </div>

      {aiEnabled && (
        <div className="bento-card">
          <AIReviewPanel
            review={aiReview}
            loading={loadingReview}
            error={reviewError}
            onRun={onRunAiReview}
            disabled={!report}
          />
        </div>
      )}
    </div>
  );
}

export function ProdukSubmenuView({
  offerings,
  archivedOfferings,
  profile,
  save,
  onReload,
  canWrite = true,
  canRead = true,
}: {
  offerings: Offering[];
  archivedOfferings: Offering[];
  profile: WorkspaceProfile | null;
  save: (endpoint: string, body: object) => Promise<void>;
  onReload: () => void;
  canWrite?: boolean;
  canRead?: boolean;
}) {
  const [filter, setFilter] = useState<"active" | "goods" | "service" | "archived">("active");
  const [statusFilter, setStatusFilter] = useState<"active" | "archived">("active");
  const [typeFilter, setTypeFilter] = useState<"all" | "goods" | "service">("all");
  const [showAddModal, setShowAddModal] = useState(false);
  const [detailOffering, setDetailOffering] = useState<Offering | null>(null);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const pageSize = 8;
  const [editingPrice, setEditingPrice] = useState<Offering | null>(null);
  const [newPrice, setNewPrice] = useState("");
  const [priceError, setPriceError] = useState("");
  const [actionErr, setActionErr] = useState("");
  const [archiveTarget, setArchiveTarget] = useState<Offering | null>(null);
  const [archiveReason, setArchiveReason] = useState("");
  const [busyId, setBusyId] = useState("");
  const priceRunning = useRef(false);
  const archiveRunning = useRef(false);
  const priceModalRef = useRef<HTMLDivElement>(null);
  const priceInputRef = useRef<HTMLInputElement>(null);
  const priceTriggerRef = useRef<HTMLButtonElement | null>(null);
  const archiveModalRef = useRef<HTMLDivElement>(null);
  const archiveInputRef = useRef<HTMLTextAreaElement>(null);
  const archiveTriggerRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!archiveTarget) return;
    archiveInputRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !archiveRunning.current) {
        setArchiveTarget(null);
        setActionErr("");
        archiveTriggerRef.current?.focus();
      } else trapTabKey(event, archiveModalRef.current);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [archiveTarget]);

  useEffect(() => {
    if (!editingPrice) return;
    priceInputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setEditingPrice(null);
        setPriceError("");
        priceTriggerRef.current?.focus();
        return;
      }
      trapTabKey(e, priceModalRef.current);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [editingPrice]);

  const sourceList = statusFilter === "archived" ? archivedOfferings : offerings;
  const filtered = sourceList.filter((o) => {
    if (typeFilter === "goods" && o.offering_type !== "goods") return false;
    if (typeFilter === "service" && o.offering_type !== "service") return false;
    if (query.trim() && !o.name.toLowerCase().includes(query.trim().toLowerCase())) return false;
    return true;
  });
  const pagedOfferings = filtered.slice((page - 1) * pageSize, page * pageSize);

  async function handlePriceUpdate(e: FormEvent) {
    e.preventDefault();
    if (!editingPrice || priceRunning.current) return;
    priceRunning.current = true;
    setPriceError("");
    setBusyId(editingPrice.offering_id);
    try {
      await save(`offerings/${editingPrice.offering_id}/pricing`, {
        new_price_idr: Number(newPrice),
        strategy_notes: "Pembaruan harga dari katalog Produk & Jasa",
      });
      setEditingPrice(null);
      priceTriggerRef.current?.focus();
      onReload();
    } catch (err) {
      setPriceError(formatUserError(err));
    } finally {
      priceRunning.current = false;
      setBusyId("");
    }
  }

  async function toggleArchive(o: Offering, archive: boolean) {
    if (archiveRunning.current) return;
    archiveRunning.current = true;
    setActionErr("");
    setBusyId(o.offering_id);
    try {
      await save(`offerings/${o.offering_id}/${archive ? "archive" : "unarchive"}`, { reason: archiveReason.trim() });
      setArchiveTarget(null);
      archiveTriggerRef.current?.focus();
      onReload();
    } catch (err) {
      setActionErr(formatUserError(err));
    } finally {
      archiveRunning.current = false;
      setBusyId("");
    }
  }

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="m-0">Produk &amp; Jasa</h1>
            {profile?.has_production && <span className="status-pill info">Mode Produksi / Racikan Aktif</span>}
            {profile && !profile.has_inventory && <span className="status-pill neutral">Mode Tanpa Stok</span>}
          </div>
          <p className="text-sm text-[var(--text-muted)] m-0 mt-1 flex items-center gap-1.5">
            Kelola katalog barang, jasa, harga jual, dan biaya satuan (costing WA). <HelpTip term="Costing" />
          </p>
        </div>
        {canWrite && <Button
          variant="primary"
          size="md"
          icon={<Plus size={16} aria-hidden />}
          label="Tambah Produk / Jasa"
          onClick={() => setShowAddModal(true)}
        />}
      </div>

      {actionErr && <p role="alert" className="auth-alert error">{actionErr}</p>}

      {canRead ? <Panel title="Daftar Katalog Produk Usaha">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="segmented-toggle" role="tablist" aria-label="Status produk">
              {[
                ["active", `Aktif (${offerings.length})`],
                ["archived", `Arsip (${archivedOfferings.length})`],
              ].map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={statusFilter === key}
                  className={`seg-btn ${statusFilter === key ? "active" : ""}`}
                  onClick={() => setStatusFilter(key as "active" | "archived")}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="segmented-toggle" role="tablist" aria-label="Tipe penawaran">
              {[
                ["all", "Semua Tipe"],
                ["goods", "Barang"],
                ["service", "Jasa"],
              ].map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={typeFilter === key}
                  className={`seg-btn ${typeFilter === key ? "active" : ""}`}
                  onClick={() => setTypeFilter(key as "all" | "goods" | "service")}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <input
            type="search"
            aria-label="Cari nama produk atau jasa"
            placeholder="Cari produk atau jasa..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="max-w-xs"
          />
        </div>

        {!filtered.length ? (
          <div className="state-box empty">
            <p className="text-sm font-medium">Tidak ada produk/jasa pada filter ini.</p>
            <p className="text-xs text-[var(--text-muted)]">Klik tombol &ldquo;Tambah Produk / Jasa&rdquo; di pojok kanan atas untuk menambahkan.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th>Nama</th>
                  <th>Tipe</th>
                  <th>Harga Jual</th>
                  <th>Biaya Satuan <HelpTip term="HPP" /></th>
                  <th>Margin <HelpTip term="Margin" /></th>
                  <th>Stok</th>
                  <th>Aksi</th>
                </tr>
              </thead>
              <tbody>
                {pagedOfferings.map((o) => (
                  <tr key={o.offering_id}>
                    <td>
                      <div className="font-semibold">{o.name}</div>
                    </td>
                    <td>
                      <span className="status-pill neutral">
                        {o.offering_type === "goods" ? "Barang" : o.offering_type === "service" ? "Jasa" : "Kombinasi"}
                      </span>
                    </td>
                    <td className="tabular-nums font-semibold">
                      {idr(o.unit_price_idr)}/{o.unit}
                    </td>
                    <td className="tabular-nums">
                      {o.cost_status === "restricted" ? "Akses dibatasi" : o.unit_cost_idr != null ? `${idr(o.unit_cost_idr)}/${o.unit}` : "Belum dinilai"}
                    </td>
                    <td className="tabular-nums">
                      {o.margin_pct !== null && o.margin_pct !== undefined ? `${o.margin_pct}%` : "—"}
                    </td>
                    <td className="tabular-nums">
                      {o.requires_stock_movement
                        ? o.qty_on_hand == null ? "Akses dibatasi" : `${Number(o.qty_on_hand).toLocaleString("id-ID")} ${o.unit}`
                        : "Non-stok"}
                    </td>
                    <td>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          className="btn-secondary !px-3 text-xs"
                          onClick={() => setDetailOffering(o)}
                        >
                          Detail
                        </button>
                        {canWrite && !o.is_archived && (
                          <button
                            type="button"
                            className="btn-secondary !px-3 text-xs"
                            onClick={(e) => {
                              priceTriggerRef.current = e.currentTarget;
                              setPriceError("");
                              setEditingPrice(o);
                              setNewPrice(String(o.unit_price_idr));
                            }}
                          >
                            <Tag size={13} aria-hidden /> Ubah Harga
                          </button>
                        )}
                        {canWrite && <button
                          type="button"
                          className="btn-secondary !px-3 text-xs"
                          disabled={busyId === o.offering_id}
                          onClick={(event) => { archiveTriggerRef.current = event.currentTarget; setArchiveReason(""); setActionErr(""); setArchiveTarget(o); }}
                        >
                          {o.is_archived ? <ArchiveRestore size={13} aria-hidden /> : <Archive size={13} aria-hidden />}
                          {o.is_archived ? "Pulihkan" : "Arsipkan"}
                        </button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel> : <p>Anda dapat menambah produk, tetapi tidak memiliki akses untuk melihat katalog.</p>}

      {showAddModal && (
        <div
          className="fixed inset-0 z-50 bg-[var(--overlay)] backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowAddModal(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Tambah Produk / Jasa Baru"
            className="modal-card max-w-lg w-full max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 mb-3">
              <h2 className="m-0 text-base font-bold">Tambah Produk / Jasa Baru</h2>
              <Button variant="ghost" size="sm" label="Tutup" onClick={() => setShowAddModal(false)} />
            </div>
            <ActionForm
              label="Simpan produk"
              onSubmit={async (data) => {
                const offType = text(data, "offering_type") || "goods";
                const svcCost = text(data, "service_cost_idr").trim();
                await save("offerings", {
                  name: text(data, "name"),
                  offering_type: offType,
                  unit: text(data, "unit"),
                  unit_price_idr: Number(data.get("price")),
                  description: text(data, "description"),
                  ...(svcCost && offType !== "goods" ? { service_cost_idr: Number(svcCost) } : {}),
                });
                setShowAddModal(false);
              }}
            >
              <Field label="Nama produk / layanan" name="name" placeholder="Contoh: Bakso Komplit / Cuci AC" />
              <label>
                Kategori penawaran
                <select name="offering_type" defaultValue={profile?.business_model === "service" ? "service" : "goods"}>
                  <option value="goods">Barang (lacak stok)</option>
                  <option value="service">Jasa (tanpa stok)</option>
                  <option value="hybrid">Kombinasi barang &amp; jasa</option>
                </select>
              </label>
              <Field label="Satuan" name="unit" placeholder="porsi, kg, pcs, jam" />
              <Field label="Harga jual per satuan (Rp)" name="price" type="number" min="0" step="1" />
              <Field label="Estimasi biaya jasa/unit (Rp, opsional untuk Jasa)" name="service_cost_idr" type="number" min="0" step="1" required={false} />
              <Field label="Deskripsi singkat (opsional)" name="description" required={false} />
            </ActionForm>
          </div>
        </div>
      )}

      {detailOffering && (
        <div
          className="fixed inset-0 z-50 bg-[var(--overlay)] backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setDetailOffering(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Detail ${detailOffering.name}`}
            className="modal-card max-w-md w-full"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 mb-3">
              <h2 className="m-0 text-base font-bold">{detailOffering.name}</h2>
              <Button variant="ghost" size="sm" label="Tutup" onClick={() => setDetailOffering(null)} />
            </div>
            <div className="grid gap-2.5 text-xs">
              <div className="p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)]">
                <div className="text-[11px] font-semibold text-[var(--text-muted)] mb-1">Deskripsi</div>
                <p className="m-0 text-[var(--text-primary)] leading-relaxed">
                  {detailOffering.description?.trim() || "Belum ada deskripsi produk."}
                </p>
              </div>
              <div className="flex items-center justify-between py-1 border-b border-[var(--border)]">
                <span className="text-[var(--text-muted)]">Tipe</span>
                <span className="font-semibold">
                  {detailOffering.offering_type === "goods" ? "Barang" : detailOffering.offering_type === "service" ? "Jasa" : "Kombinasi"}
                </span>
              </div>
              <div className="flex items-center justify-between py-1 border-b border-[var(--border)]">
                <span className="text-[var(--text-muted)]">Harga Jual</span>
                <span className="font-semibold tabular-nums">{idr(detailOffering.unit_price_idr)}/{detailOffering.unit}</span>
              </div>
              <div className="flex items-center justify-between py-1 border-b border-[var(--border)]">
                <span className="text-[var(--text-muted)]">Biaya Satuan (WA)</span>
                <span className="font-semibold tabular-nums">
                  {detailOffering.cost_status === "restricted" ? "Akses dibatasi" : detailOffering.unit_cost_idr != null ? `${idr(detailOffering.unit_cost_idr)}/${detailOffering.unit}` : "Belum dinilai"}
                </span>
              </div>
              <div className="flex items-center justify-between py-1">
                <span className="text-[var(--text-muted)]">Stok</span>
                <span className="font-semibold tabular-nums">
                  {detailOffering.requires_stock_movement
                    ? detailOffering.qty_on_hand == null ? "Akses dibatasi" : `${Number(detailOffering.qty_on_hand).toLocaleString("id-ID")} ${detailOffering.unit}`
                    : "Non-stok"}
                </span>
              </div>
            </div>
          </div>
        </div>
      )}

      {archiveTarget && (
        <div className="modal-backdrop">
          <div ref={archiveModalRef} role="dialog" aria-modal="true" aria-label={`${archiveTarget.is_archived ? "Pulihkan" : "Arsipkan"} ${archiveTarget.name}`} className="modal-card">
            <h2>{archiveTarget.is_archived ? "Pulihkan" : "Arsipkan"} — {archiveTarget.name}</h2>
            <p>Riwayat transaksi tetap tersimpan. Alasan akan dicatat dalam audit.</p>
            <form className="grid gap-3" onSubmit={(event) => { event.preventDefault(); if (archiveReason.trim()) void toggleArchive(archiveTarget, !archiveTarget.is_archived); }}>
              <label>Alasan<textarea ref={archiveInputRef} required maxLength={500} value={archiveReason} onChange={(event) => setArchiveReason(event.target.value)} /></label>
              {actionErr && <p role="alert">{actionErr}</p>}
              <div className="flex justify-end gap-2">
                <button type="button" className="btn-secondary" disabled={!!busyId} onClick={() => { setArchiveTarget(null); setActionErr(""); archiveTriggerRef.current?.focus(); }}>Batal</button>
                <button type="submit" disabled={!!busyId || !archiveReason.trim()}>{archiveTarget.is_archived ? "Pulihkan" : "Arsipkan"}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {editingPrice && (
        <div
          className="modal-backdrop"
          onClick={() => {
            setEditingPrice(null);
            setPriceError("");
            priceTriggerRef.current?.focus();
          }}
        >
          <div ref={priceModalRef} role="dialog" aria-modal="true" aria-label={`Ubah harga ${editingPrice.name}`} className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h2 className="m-0 mb-2">Ubah Harga — {editingPrice.name}</h2>
            <p className="text-xs text-[var(--text-muted)] mb-4">
              Perubahan harga hanya berlaku untuk transaksi baru; transaksi historis tidak berubah.
            </p>
            <form onSubmit={handlePriceUpdate} className="grid gap-3">
              <label>
                Harga jual baru per {editingPrice.unit} (Rp)
                <input
                  ref={priceInputRef}
                  type="number"
                  min="0"
                  step="1"
                  required
                  aria-invalid={priceError ? "true" : undefined}
                  aria-describedby={priceError ? "price-modal-error" : undefined}
                  value={newPrice}
                  onChange={(e) => setNewPrice(e.target.value)}
                />
              </label>
              {priceError && (
                <p id="price-modal-error" role="alert" className="text-xs m-0">
                  {priceError}
                </p>
              )}
              <div className="flex justify-end gap-2 mt-2">
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => {
                    setEditingPrice(null);
                    setPriceError("");
                    priceTriggerRef.current?.focus();
                  }}
                >
                  Batal
                </button>
                <button type="submit" disabled={busyId === editingPrice.offering_id}>
                  {busyId === editingPrice.offering_id ? "Menyimpan…" : "Simpan Harga Baru"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

function ReportStatusBox({
  loading,
  error,
  onRetry,
  unavailableMessage = "Data laporan harian belum tersedia.",
}: {
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
  unavailableMessage?: string;
}) {
  if (loading) {
    return (
      <div className="state-box" aria-busy="true">
        <p role="status" className="text-sm text-[var(--text-muted)]">Memuat laporan harian…</p>
      </div>
    );
  }
  return (
    <div className={`state-box ${error ? "error" : "empty"}`} role={error ? "alert" : "status"}>
      <p className="text-sm font-medium">{error || unavailableMessage}</p>
      {onRetry && (
        <button type="button" className="btn-secondary" onClick={onRetry}>
          Coba lagi
        </button>
      )}
    </div>
  );
}

export function PembelianSubmenuView({
  offerings,
  profile,
  report,
  loadingReport,
  reportError,
  onRetryReport,
  save,
  canCreate = true,
}: {
  offerings: Offering[];
  profile: WorkspaceProfile | null;
  report?: DailyReport;
  loadingReport?: boolean;
  reportError?: string;
  onRetryReport?: () => void;
  save: (endpoint: string, body: object) => Promise<void>;
  canCreate?: boolean;
}) {
  const inventoryOfferings = offerings.filter((o) => o.requires_stock_movement);
  const purchases = report?.drill_down.purchases ?? [];
  const tracksRaw = Boolean(profile?.has_raw_materials);
  const tracksProd = Boolean(profile?.has_production);
  const canPurchase = profile ? profile.has_inventory || tracksRaw || tracksProd : true;
  const [purQuery, setPurQuery] = useState("");
  const [purProduct, setPurProduct] = useState("all");
  const [purSort, setPurSort] = useState<"newest" | "oldest" | "highest">("newest");
  const [purPage, setPurPage] = useState(1);
  const [showAddPurchase, setShowAddPurchase] = useState(false);
  const purPageSize = 8;

  const filteredPurchases = purchases
    .filter((p) => {
      const label = (p.offering_name ?? p.offering_id).toLowerCase();
      if (purProduct !== "all" && !label.includes(purProduct.toLowerCase())) return false;
      if (purQuery.trim() && !label.includes(purQuery.trim().toLowerCase())) return false;
      return true;
    })
    .sort((a, b) => {
      if (purSort === "highest") return b.total_cost_idr - a.total_cost_idr;
      if (purSort === "oldest") return a.occurred_at.localeCompare(b.occurred_at);
      return b.occurred_at.localeCompare(a.occurred_at);
    });
  const pagedPurchases = filteredPurchases.slice((purPage - 1) * purPageSize, purPage * purPageSize);

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="m-0">{tracksRaw ? "Pembelian Stok & Bahan Baku" : "Pembelian Stok"}</h1>
            {tracksRaw && <span className="status-pill info">Bahan Baku Aktif</span>}
            {tracksProd && <span className="status-pill info">Produksi Aktif</span>}
          </div>
          <p className="text-sm text-[var(--text-muted)] m-0 mt-1">
            Pembelian menambah aset persediaan dan mencatat kas keluar, belum dihitung sebagai HPP sampai terjual.
          </p>
        </div>
        {canCreate && canPurchase && inventoryOfferings.length > 0 && (
          <Button
            variant="primary"
            size="md"
            icon={<Plus size={16} aria-hidden />}
            label={tracksRaw ? "Catat Pembelian Bahan" : "Catat Pembelian"}
            onClick={() => setShowAddPurchase(true)}
          />
        )}
      </div>

      <Panel title={`Riwayat Pembelian (${report?.period.date ?? "Hari ini"})`}>
            {!report ? (
              <ReportStatusBox
                loading={loadingReport}
                error={reportError}
                onRetry={onRetryReport}
                unavailableMessage="Riwayat pembelian belum tersedia karena laporan harian gagal dimuat."
              />
            ) : !purchases.length ? (
              <div className="state-box empty">
                <p className="text-sm font-medium">Belum ada pembelian tercatat pada tanggal ini.</p>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2 mb-3">
                  <input
                    type="search"
                    placeholder="Cari produk/bahan..."
                    value={purQuery}
                    onChange={(e) => { setPurQuery(e.target.value); setPurPage(1); }}
                    className="max-w-[200px] text-xs"
                  />
                  <select
                    value={purProduct}
                    onChange={(e) => { setPurProduct(e.target.value); setPurPage(1); }}
                    className="text-xs !w-auto"
                    aria-label="Filter produk pembelian"
                  >
                    <option value="all">Semua Produk</option>
                    {inventoryOfferings.map((o) => (
                      <option key={o.offering_id} value={o.name}>{o.name}</option>
                    ))}
                  </select>
                  <select
                    value={purSort}
                    onChange={(e) => { setPurSort(e.target.value as typeof purSort); setPurPage(1); }}
                    className="text-xs !w-auto"
                    aria-label="Urutkan pembelian"
                  >
                    <option value="newest">Terbaru</option>
                    <option value="oldest">Terlama</option>
                    <option value="highest">Biaya Tertinggi</option>
                  </select>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead>
                      <tr>
                        <th>Waktu</th>
                        <th>Produk / Bahan</th>
                        <th>Jumlah</th>
                        <th className="text-right">Total Biaya</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pagedPurchases.map((p) => (
                        <tr key={p.purchase_id}>
                          <td className="tabular-nums text-xs">{formatDateTimeShort(p.occurred_at)}</td>
                          <td className="font-medium">{p.offering_name ?? p.offering_id}</td>
                          <td className="tabular-nums">{p.qty} {p.unit ?? ""}</td>
                          <td className="tabular-nums text-right font-semibold">{idr(p.total_cost_idr)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <PaginationBar page={purPage} totalItems={filteredPurchases.length} pageSize={purPageSize} onPageChange={setPurPage} />
                </div>
              </>
            )}
      </Panel>

      {showAddPurchase && (
        <div
          className="fixed inset-0 z-50 bg-[var(--overlay)] backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowAddPurchase(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={tracksRaw ? "Catat Pembelian Bahan Baku / Stok" : "Catat Pembelian Tunai"}
            className="modal-card max-w-lg w-full max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 mb-3">
              <h2 className="m-0 text-base font-bold">
                {tracksRaw ? "Catat Pembelian Bahan Baku / Stok" : "Catat Pembelian Tunai"}
              </h2>
              <Button variant="ghost" size="sm" label="Tutup" onClick={() => setShowAddPurchase(false)} />
            </div>
            <TransactionForm
              kind="purchases"
              offerings={inventoryOfferings}
              hasExpiry={Boolean(profile?.has_expiry)}
              save={async (endpoint, body) => {
                await save(endpoint, body);
                setShowAddPurchase(false);
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}

export function PenjualanSubmenuView({
  offerings,
  report,
  loadingReport,
  reportError,
  onRetryReport,
  save,
  canCreate = true,
}: {
  offerings: Offering[];
  report?: DailyReport;
  loadingReport?: boolean;
  reportError?: string;
  onRetryReport?: () => void;
  save: (endpoint: string, body: object) => Promise<void>;
  canCreate?: boolean;
}) {
  const sales = report?.drill_down.sales ?? [];
  const [saleQuery, setSaleQuery] = useState("");
  const [saleProduct, setSaleProduct] = useState("all");
  const [saleSort, setSaleSort] = useState<"newest" | "oldest" | "highest">("newest");
  const [salePage, setSalePage] = useState(1);
  const [showAddSale, setShowAddSale] = useState(false);
  const salePageSize = 8;

  const filteredSales = sales
    .filter((s) => {
      const summary = (s.lines?.map((l) => l.offering_name ?? l.offering_id).join(" ") ?? s.sale_id).toLowerCase();
      if (saleProduct !== "all" && !summary.includes(saleProduct.toLowerCase())) return false;
      if (saleQuery.trim() && !summary.includes(saleQuery.trim().toLowerCase())) return false;
      return true;
    })
    .sort((a, b) => {
      if (saleSort === "highest") return b.total_revenue_idr - a.total_revenue_idr;
      if (saleSort === "oldest") return a.occurred_at.localeCompare(b.occurred_at);
      return b.occurred_at.localeCompare(a.occurred_at);
    });
  const pagedSales = filteredSales.slice((salePage - 1) * salePageSize, salePage * salePageSize);

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="m-0">Penjualan</h1>
          <p className="text-sm text-[var(--text-muted)] m-0 mt-1">
            Mencatat omzet penjualan, kas masuk, dan otomatis menghitung HPP (Weighted Average) untuk barang berstok.
          </p>
        </div>
        {canCreate && offerings.length > 0 && (
          <Button
            variant="primary"
            size="md"
            icon={<Plus size={16} aria-hidden />}
            label="Catat Penjualan"
            onClick={() => setShowAddSale(true)}
          />
        )}
      </div>

      <Panel title={`Riwayat Penjualan (${report?.period.date ?? "Hari ini"})`}>
            {!report ? (
              <ReportStatusBox
                loading={loadingReport}
                error={reportError}
                onRetry={onRetryReport}
                unavailableMessage="Riwayat penjualan belum tersedia karena laporan harian gagal dimuat."
              />
            ) : !sales.length ? (
              <div className="state-box empty">
                <p className="text-sm font-medium">Belum ada penjualan tercatat pada tanggal ini.</p>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2 mb-3">
                  <input
                    type="search"
                    placeholder="Cari item penjualan..."
                    value={saleQuery}
                    onChange={(e) => { setSaleQuery(e.target.value); setSalePage(1); }}
                    className="max-w-[200px] text-xs"
                  />
                  <select
                    value={saleProduct}
                    onChange={(e) => { setSaleProduct(e.target.value); setSalePage(1); }}
                    className="text-xs !w-auto"
                    aria-label="Filter produk penjualan"
                  >
                    <option value="all">Semua Produk</option>
                    {offerings.map((o) => (
                      <option key={o.offering_id} value={o.name}>{o.name}</option>
                    ))}
                  </select>
                  <select
                    value={saleSort}
                    onChange={(e) => { setSaleSort(e.target.value as typeof saleSort); setSalePage(1); }}
                    className="text-xs !w-auto"
                    aria-label="Urutkan penjualan"
                  >
                    <option value="newest">Terbaru</option>
                    <option value="oldest">Terlama</option>
                    <option value="highest">Omzet Tertinggi</option>
                  </select>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full">
                    <thead>
                      <tr>
                        <th>Waktu</th>
                        <th>Rincian Item</th>
                        <th className="text-right">Omzet</th>
                        <th className="text-right">HPP</th>
                        <th>Pajak</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pagedSales.map((s) => (
                      <tr key={s.sale_id}>
                        <td className="tabular-nums text-xs">{formatDateTimeShort(s.occurred_at)}</td>
                        <td className="text-xs">
                          {s.lines?.map((l) => `${l.offering_name ?? l.offering_id} (${l.qty} ${l.unit ?? ""})`).join(", ") ||
                            s.sale_id}
                        </td>
                        <td className="tabular-nums text-right font-semibold">{idr(s.total_revenue_idr)}</td>
                        <td className="tabular-nums text-right">{idr(s.total_cogs_idr)}</td>
                        <td><span className="status-pill neutral">Belum dinilai</span></td>
                      </tr>
                    ))}
                    </tbody>
                  </table>
                  <PaginationBar page={salePage} totalItems={filteredSales.length} pageSize={salePageSize} onPageChange={setSalePage} />
                </div>
              </>
            )}
      </Panel>

      {showAddSale && (
        <div
          className="fixed inset-0 z-50 bg-[var(--overlay)] backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setShowAddSale(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Catat Penjualan Tunai"
            className="modal-card max-w-lg w-full max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 mb-3">
              <h2 className="m-0 text-base font-bold">Catat Penjualan Tunai</h2>
              <Button variant="ghost" size="sm" label="Tutup" onClick={() => setShowAddSale(false)} />
            </div>
            <TransactionForm
              kind="sales"
              offerings={offerings}
              save={async (endpoint, body) => {
                await save(endpoint, body);
                setShowAddSale(false);
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
}

export function PersediaanFefoSubmenuView({
  offerings,
  batches,
  profile,
  report,
  loadingReport,
  reportError,
  onRetryReport,
}: {
  offerings: Offering[];
  batches: InventoryBatch[];
  profile: WorkspaceProfile | null;
  report?: DailyReport;
  loadingReport?: boolean;
  reportError?: string;
  onRetryReport?: () => void;
}) {
  const inventoryItems = offerings.filter((o) => o.requires_stock_movement);
  const tracksExpiry = Boolean(profile?.has_expiry);
  const expiringCount = tracksExpiry
    ? batches.filter(
        (b) => Number(b.qty_remaining) > 0 && (b.expiry_status === "expired" || b.expiry_status === "expiring_soon"),
      ).length
    : 0;
  const movements = report?.drill_down.stock_movements ?? [];
  const [batchPage, setBatchPage] = useState(1);
  const batchPageSize = 10;
  const pagedBatches = batches.slice((batchPage - 1) * batchPageSize, batchPage * batchPageSize);

  return (
    <div className="grid gap-5 min-w-0">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="m-0">{tracksExpiry ? "Persediaan (FEFO)" : "Persediaan Stok"}</h1>
          {profile?.has_raw_materials && <span className="status-pill info">Termasuk Bahan Baku</span>}
        </div>
        <p className="text-sm text-[var(--text-muted)] m-0 mt-1 flex flex-wrap items-center gap-1.5">
          {tracksExpiry
            ? "Pemantauan batch fisik berdasarkan tanggal kedaluwarsa terdekat (FEFO) dan valuasi persediaan WA."
            : "Pemantauan jumlah stok batch masuk dan valuasi persediaan WA."}{" "}
          <HelpTip term="Persediaan" />
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="kpi-card">
          <span className="text-xs text-[var(--text-muted)] font-medium">Total Nilai Persediaan</span>
          <span className="kpi-value tabular-nums">
            {report ? idr(report.ending_inventory.total_value_idr) : loadingReport ? "Memuat…" : "Belum tersedia"}
          </span>
        </div>
        <div className="kpi-card">
          <span className="text-xs text-[var(--text-muted)] font-medium">Produk Berstok Aktif</span>
          <span className="kpi-value tabular-nums">{inventoryItems.length} item</span>
        </div>
        <div className="kpi-card">
          <span className="text-xs text-[var(--text-muted)] font-medium">
            {tracksExpiry ? "Perhatian Kedaluwarsa (≤7 Hari)" : "Total Batch Tercatat"}
          </span>
          <span className="kpi-value tabular-nums">
            {tracksExpiry ? `${expiringCount} batch` : `${batches.length} batch`}
          </span>
        </div>
      </div>

      <Panel title={tracksExpiry ? "Urutan Batch FEFO (Kedaluwarsa Terdekat)" : "Daftar Batch Persediaan"}>
        {!batches.length ? (
          <div className="state-box empty">
            <p className="text-sm font-medium">Belum ada batch persediaan masuk.</p>
            <p className="text-xs text-[var(--text-muted)]">Catat pembelian barang untuk membuat batch stok dan memantau tanggal kedaluwarsa.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th>Produk</th>
                  <th>Tgl Masuk</th>
                  <th>Kedaluwarsa</th>
                  <th>Status FEFO</th>
                  <th className="text-right">Sisa / Awal</th>
                  <th className="text-right">Nilai Batch</th>
                </tr>
              </thead>
              <tbody>
                {pagedBatches.map((b) => {
                  let pillClass = "neutral";
                  let pillText = "Tanpa tanggal";
                  if (b.expiry_status === "expired") {
                    pillClass = "danger";
                    pillText = "Kedaluwarsa";
                  } else if (b.expiry_status === "expiring_soon") {
                    pillClass = "warn";
                    pillText = `H-${b.days_to_expiry} hari`;
                  } else if (b.expiry_status === "ok") {
                    pillClass = "ok";
                    pillText = "Aman";
                  }
                  return (
                    <tr key={b.batch_id}>
                      <td className="font-medium">{b.offering_name}</td>
                      <td className="text-xs tabular-nums">{b.occurred_at.slice(0, 10)}</td>
                      <td className="text-xs tabular-nums">{b.expires_at ?? "—"}</td>
                      <td><span className={`status-pill ${pillClass}`}>{pillText}</span></td>
                      <td className="text-right tabular-nums">
                        {b.qty_remaining} / {b.qty_initial} {b.unit}
                      </td>
                      <td className="text-right tabular-nums font-semibold">{idr(b.total_cost_idr)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <PaginationBar page={batchPage} totalItems={batches.length} pageSize={batchPageSize} onPageChange={setBatchPage} />
          </div>
        )}
      </Panel>

      <Panel title="Mutasi Stok Periode Ini">
        {loadingReport || reportError || !report ? (
          <ReportStatusBox loading={loadingReport} error={reportError} onRetry={onRetryReport} />
        ) : !movements.length ? (
          <p className="text-xs text-[var(--text-muted)]">Belum ada mutasi stok pada tanggal laporan ini.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th>Waktu</th>
                  <th>Produk</th>
                  <th>Jenis Mutasi</th>
                  <th className="text-right">Perubahan Qty</th>
                  <th className="text-right">Nilai Biaya</th>
                </tr>
              </thead>
              <tbody>
                {movements.map((m) => (
                  <tr key={m.movement_id}>
                    <td className="text-xs tabular-nums">{formatDateTimeShort(m.occurred_at)}</td>
                    <td>{m.offering_name ?? m.offering_id}</td>
                    <td>
                      <span className={`status-pill ${m.movement_type === "purchase_in" ? "info" : "ok"}`}>
                        {m.movement_type === "purchase_in" ? "Stok Masuk" : "Stok Keluar"}
                      </span>
                    </td>
                    <td className="text-right tabular-nums">
                      {m.movement_type === "purchase_in" ? `+${m.qty_delta}` : `-${m.qty_delta}`} {m.unit ?? ""}
                    </td>
                    <td className="text-right tabular-nums">{idr(m.total_cost_idr)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}

export function KeuanganSubmenuView({
  report,
  loadingReport,
  reportError,
  onRetryReport,
}: {
  report?: DailyReport;
  loadingReport?: boolean;
  reportError?: string;
  onRetryReport?: () => void;
}) {
  const cashRows = report?.drill_down.cash_movements ?? [];
  const audits = report?.drill_down.audit_events ?? [];
  const [cashFilter, setCashFilter] = useState<"all" | "in" | "out">("all");
  const [cashQuery, setCashQuery] = useState("");
  const [cashSort, setCashSort] = useState<"newest" | "oldest" | "highest">("newest");
  const [cashPage, setCashPage] = useState(1);
  const cashPageSize = 8;

  const filteredCash = cashRows
    .filter((c) => {
      if (cashFilter === "in" && c.direction !== "in") return false;
      if (cashFilter === "out" && c.direction !== "out") return false;
      if (cashQuery.trim()) {
        const hay = `${c.reference_type} ${c.reference_id}`.toLowerCase();
        if (!hay.includes(cashQuery.trim().toLowerCase())) return false;
      }
      return true;
    })
    .sort((a, b) => {
      if (cashSort === "highest") return b.amount_idr - a.amount_idr;
      if (cashSort === "oldest") return a.occurred_at.localeCompare(b.occurred_at);
      return b.occurred_at.localeCompare(a.occurred_at);
    });
  const pagedCash = filteredCash.slice((cashPage - 1) * cashPageSize, cashPage * cashPageSize);

  return (
    <div className="grid gap-5 min-w-0">
      <div>
        <h1 className="m-0">Keuangan &amp; Arus Kas</h1>
        <p className="text-sm text-[var(--text-muted)] m-0 mt-1">
          Rekonsiliasi terpisah antara Omzet, Laba Kotor, dan Arus Kas Bersih.{" "}
          <HelpTip term="Arus kas" /> <HelpTip term="Laba" />
        </p>
      </div>

      <div className="bento-card bg-[var(--info-bg)] border-[var(--info-border)]">
        <p className="text-xs text-[var(--info-text)] m-0 leading-relaxed">
          <strong>Catatan Integritas Keuangan:</strong> Pembelian stok bernilai besar menghasilkan arus kas keluar negatif,
          tetapi belum menjadi rugi sampai barang tersebut terjual. Status pajak pada laporan saat ini adalah{" "}
          <strong>Belum dinilai</strong> ({report?.tax_reason ?? "Perhitungan pajak belum dikonfigurasi"}).
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-4">
        <div className="kpi-card">
          <span className="text-xs text-[var(--text-muted)]">Omzet <HelpTip term="Omzet" /></span>
          <span className="kpi-value tabular-nums">
            {report ? idr(report.revenue_idr) : loadingReport ? "Memuat…" : "Belum tersedia"}
          </span>
        </div>
        <div className="kpi-card">
          <span className="text-xs text-[var(--text-muted)]">Laba Kotor <HelpTip term="Laba" /></span>
          <span className="kpi-value tabular-nums">
            {report ? idr(report.gross_profit_idr) : loadingReport ? "Memuat…" : "Belum tersedia"}
          </span>
        </div>
        <div className="kpi-card">
          <span className="text-xs text-[var(--text-muted)]">Kas Masuk / Keluar</span>
          <span className="text-sm font-bold tabular-nums mt-1">
            {report ? `+${idr(report.cash_in_idr)} / -${idr(report.cash_out_idr)}` : loadingReport ? "Memuat…" : "Belum tersedia"}
          </span>
        </div>
        <div className="kpi-card">
          <span className="text-xs text-[var(--text-muted)]">Arus Kas Bersih</span>
          <span className="kpi-value tabular-nums">
            {report ? idr(report.net_cash_flow_idr) : loadingReport ? "Memuat…" : "Belum tersedia"}
          </span>
        </div>
      </div>

      <Panel title="Buku Kas Operasional (Cash Movements)">
        {!report ? (
          <ReportStatusBox
            loading={loadingReport}
            error={reportError}
            onRetry={onRetryReport}
            unavailableMessage="Data buku kas belum tersedia karena laporan harian gagal dimuat."
          />
        ) : !cashRows.length ? (
          <div className="state-box empty">
            <p className="text-sm font-medium">Belum ada pergerakan kas pada tanggal ini.</p>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 mb-3">
              <div className="segmented-toggle" role="tablist" aria-label="Filter arah kas">
                {[
                  ["all", "Semua"],
                  ["in", "Kas Masuk"],
                  ["out", "Kas Keluar"],
                ].map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    role="tab"
                    aria-selected={cashFilter === k}
                    className={`seg-btn ${cashFilter === k ? "active" : ""}`}
                    onClick={() => { setCashFilter(k as typeof cashFilter); setCashPage(1); }}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
              <input
                type="search"
                placeholder="Cari sumber/referensi..."
                value={cashQuery}
                onChange={(e) => { setCashQuery(e.target.value); setCashPage(1); }}
                className="max-w-[200px] text-xs"
              />
              <select
                value={cashSort}
                onChange={(e) => { setCashSort(e.target.value as typeof cashSort); setCashPage(1); }}
                className="text-xs !w-auto"
                aria-label="Urutkan kas"
              >
                <option value="newest">Terbaru</option>
                <option value="oldest">Terlama</option>
                <option value="highest">Nominal Tertinggi</option>
              </select>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr>
                    <th>Waktu</th>
                    <th>Arah</th>
                    <th>Sumber</th>
                    <th className="text-right">Nominal</th>
                  </tr>
                </thead>
                <tbody>
                  {pagedCash.map((c) => (
                    <tr key={c.cash_id}>
                      <td className="text-xs tabular-nums">{formatDateTimeShort(c.occurred_at)}</td>
                      <td>
                        <span className={`status-pill ${c.direction === "in" ? "ok" : "warn"}`}>
                          {c.direction === "in" ? "Kas Masuk" : "Kas Keluar"}
                        </span>
                      </td>
                      <td className="text-xs">
                        {c.reference_type === "sale" ? "Penjualan" : "Pembelian"} · <code>{c.reference_id}</code>
                      </td>
                      <td className="text-right font-semibold tabular-nums">
                        {c.direction === "in" ? "+" : "-"}
                        {idr(c.amount_idr)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <PaginationBar page={cashPage} totalItems={filteredCash.length} pageSize={cashPageSize} onPageChange={setCashPage} />
            </div>
          </>
        )}
      </Panel>

      <Panel title="Jejak Audit Terbaru">
        {loadingReport || reportError || !report ? (
          <ReportStatusBox loading={loadingReport} error={reportError} onRetry={onRetryReport} />
        ) : !audits.length ? (
          <p className="text-xs text-[var(--text-muted)]">Belum ada jejak audit pada tanggal laporan ini.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  <th>Aksi</th>
                  <th>Entitas</th>
                  <th>Waktu</th>
                </tr>
              </thead>
              <tbody>
                {audits.slice(0, 8).map((a, idx) => (
                  <tr key={a.audit_id ?? idx}>
                    <td className="text-xs font-medium">{a.action}</td>
                    <td className="text-xs"><code>{a.entity_id}</code></td>
                    <td className="text-xs tabular-nums">{a.created_at ? formatDateTimeShort(a.created_at) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
