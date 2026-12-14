"use client";

import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import Image from "next/image";
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  ArrowRight,
  Boxes,
  Calculator,
  Calendar,
  ChartNoAxesColumnIncreasing,
  CheckCircle2,
  Clock,
  Coins,
  Download,
  ImageOff,
  Layers,
  PackageCheck,
  PackagePlus,
  Percent,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  Tag,
  TrendingUp,
  Upload,
  Wallet,
  X,
} from "lucide-react";
import {
  compressImageFile,
  deleteOfferingPhoto,
  listOfferingPhotos,
  readImageFile,
  setBulkOfferingPhotos,
  setOfferingPhoto,
  type OfferingPhotoInput,
} from "./lib/local-media-store";
import { enqueueBulkImport, retryFailedImport, waitForJob } from "./lib/jobs";
import {
  downloadImportTemplateCsv,
  downloadImportTemplateXlsx,
  exportCatalogCsv,
  exportCatalogXlsx,
  parseCatalogFile,
  type CatalogImportRow,
} from "./lib/catalog-io";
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
import { CashflowBarChart, SalesTrendChart } from "./charts";
import { GlossarySlideButton, HelpTip, trapTabKey } from "./glossary";
import { Panel } from "./panel";
import { useToast } from "./notifications/notification-store";
import { CatalogBulkDock } from "./catalog/CatalogBulkDock";
import { CatalogHeaderBand } from "./catalog/CatalogHeaderBand";
import { CatalogInspector } from "./catalog/CatalogInspector";
import { CatalogLedgerTable } from "./catalog/CatalogLedgerTable";
import { CatalogMobileList } from "./catalog/CatalogMobileList";
import { CatalogToolbar, type CatalogTypeFilter } from "./catalog/CatalogToolbar";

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
  onSubmit: (data: FormData) => Promise<unknown>;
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
  save: (endpoint: string, body: object) => Promise<unknown>;
}) {
  const purchase = kind === "purchases";
  const [selectedId, setSelectedId] = useState(offerings[0]?.offering_id ?? "");
  const [query, setQuery] = useState("");
  const selectedOffering = offerings.find((o) => o.offering_id === selectedId) ?? offerings[0];
  const isServiceSale = !purchase && Boolean(selectedOffering && !selectedOffering.requires_stock_movement);
  const needle = query.trim().toLowerCase();
  const filteredOfferings = needle
    ? offerings.filter((o) => `${o.name} ${o.unit}`.toLowerCase().includes(needle))
    : offerings;
  const visibleOfferings =
    selectedOffering && !filteredOfferings.some((o) => o.offering_id === selectedOffering.offering_id)
      ? [selectedOffering, ...filteredOfferings]
      : filteredOfferings;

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
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Cari nama atau satuan produk"
          aria-label="Cari produk"
        />
        <select name="product" value={selectedOffering?.offering_id ?? ""} onChange={(e) => setSelectedId(e.target.value)}>
          {visibleOfferings.map((item) => (
            <option key={item.offering_id} value={item.offering_id}>
              {item.name} ({item.unit})
            </option>
          ))}
        </select>
      </label>
      {selectedOffering && (
        <p className="text-xs text-[var(--text-muted)] m-0">
          Satuan {selectedOffering.unit} · Harga {idr(selectedOffering.unit_price_idr)}
          {selectedOffering.requires_stock_movement
            ? ` · Stok ${selectedOffering.qty_on_hand ?? "0"}`
            : " · Jasa tanpa stok"}
          {selectedOffering.cost_status === "restricted"
            ? " · HPP dibatasi peran"
            : selectedOffering.unit_cost_idr !== null
              ? ` · HPP ${idr(selectedOffering.unit_cost_idr)}`
              : " · HPP belum tersedia"}
        </p>
      )}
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
        <span className="ai-chip">Asisten AI Usaha</span>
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
  onRefresh: () => void;
  onRetryReport: () => void;
  onRetryRange: () => void;
  save: (endpoint: string, body: object) => Promise<unknown>;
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
    rangeDays,
    onRangeDaysChange,
    offerings,
    batches,
    report,
    rangeReport,
    loadingReport,
    reportError,
    onRefresh,
    onRetryReport,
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

  const periodOptions = [
    { label: "Harian", days: 1 },
    { label: "Mingguan", days: 7 },
    { label: "Bulanan", days: 30 },
    { label: "Tahunan", days: 365 },
    { label: "Maks", days: 1825 },
  ];

  // Real readiness checklist derived strictly from workspace state
  const readinessItems = [
    {
      id: "profile",
      label: "Profil usaha & model operasi dilengkapi",
      done: Boolean(workspace.name && profile?.sector),
      actionLabel: "Atur Profil",
      onAction: undefined as (() => void) | undefined,
    },
    {
      id: "catalog",
      label: "Minimal 1 produk atau jasa terdaftar",
      done: offerings.length > 0,
      actionLabel: "Tambah Produk",
      onAction: () => onNavigateSubmenu("produk"),
    },
    {
      id: "tx",
      label: "Transaksi penjualan atau pembelian tercatat",
      done:
        (rangeReport?.recent_transactions.length ?? 0) > 0 ||
        (report?.revenue_idr ?? 0) > 0 ||
        (report?.cash_out_idr ?? 0) > 0,
      actionLabel: "Catat Penjualan",
      onAction: () => onNavigateSubmenu("penjualan"),
    },
    {
      id: "cost",
      label: "Biaya satuan produk siap dihitung",
      done:
        offerings.length > 0 &&
        offerings.every((o) => o.unit_cost_idr !== null || o.cost_status === "restricted"),
      actionLabel: "Cek Katalog",
      onAction: () => onNavigateSubmenu("produk"),
    },
  ];
  const readyCount = readinessItems.filter((item) => item.done).length;

  // Real operational attention signals derived strictly from inventory/cost state
  const expiredOrSoon = tracksExpiry
    ? batches.filter(
        (b) =>
          Number(b.qty_remaining) > 0 &&
          (b.expiry_status === "expired" || b.expiry_status === "expiring_soon"),
      )
    : [];
  const lowOrEmptyItems =
    tracksInventory || tracksRawMaterials
      ? inventory.filter((o) => o.qty_on_hand !== null && Number(o.qty_on_hand) <= 3)
      : [];
  const missingCostItems = offerings.filter(
    (o) => o.unit_cost_idr === null && o.cost_status !== "restricted",
  );

  return (
    <div className="grid gap-5 min-w-0">
      <header className="ms-header-band">
        <div className="ms-header-inner">
          <div className="ms-title-row pb-4">
            <div className="min-w-0">
              <h1 className="m-0 text-2xl font-bold leading-tight text-[var(--text-primary)]">
                Ringkasan Usaha
              </h1>
              <p className="text-sm text-[var(--text-muted)] m-0 mt-1">
                {getGreeting()}, <strong className="text-[var(--text-primary)]">{userName}</strong> — pusat kendali operasional{" "}
                {workspace.name} ({profile?.sector ?? "UMKM"}).
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="ms-seg" role="group" aria-label="Rentang periode ringkasan">
                {periodOptions.map((opt) => (
                  <button
                    key={opt.days}
                    type="button"
                    aria-pressed={rangeDays === opt.days}
                    className={`ms-seg-btn${rangeDays === opt.days ? " active" : ""}`}
                    onClick={() => onRangeDaysChange(opt.days)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="icon-btn"
                aria-label="Muat ulang ringkasan usaha"
                title="Muat ulang"
                onClick={onRefresh}
              >
                <RefreshCw size={15} aria-hidden />
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Action Center Quick Jumps (ADR-0001: pure navigation, no embedded forms) */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn-primary !min-h-[38px] text-xs"
            onClick={() => onNavigateSubmenu("penjualan")}
          >
            <Plus size={14} aria-hidden /> Catat Penjualan
          </button>
          {canPurchase && (
            <button
              type="button"
              className="btn-secondary !min-h-[38px] text-xs"
              onClick={() => onNavigateSubmenu("pembelian")}
            >
              <PackagePlus size={14} aria-hidden /> Catat Pembelian
            </button>
          )}
          <button
            type="button"
            className="btn-secondary !min-h-[38px] text-xs"
            onClick={() => onNavigateSubmenu("produk")}
          >
            <Tag size={14} aria-hidden /> Kelola Produk &amp; Jasa
          </button>
          <button
            type="button"
            className="btn-secondary !min-h-[38px] text-xs"
            onClick={() => onNavigateStudio("worksheet")}
          >
            <ChartNoAxesColumnIncreasing size={14} aria-hidden /> Buka Spreadsheet
          </button>
          <button
            type="button"
            className="btn-secondary !min-h-[38px] text-xs"
            onClick={() => onNavigateStudio("intelligence", "ai-review")}
          >
            <Sparkles size={14} aria-hidden /> Tanya Asisten AI
          </button>
        </div>
        {report && !reportError && (
          <span className="text-xs text-[var(--text-muted)] tabular-nums">
            Posisi harian: {report.period.date} ({report.period.timezone})
          </span>
        )}
      </div>

      {/* 4 Neutral Financial KPIs */}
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
              <dt className="kpi-label-row text-xs text-[var(--text-muted)] font-medium">
                Omzet <HelpTip term="Omzet" />
              </dt>
              <dd className="m-0"><div className="kpi-value tabular-nums">{idr(report.revenue_idr)}</div>
              <span className="text-[11px] text-[var(--text-muted)]">Penjualan tanggal {report.period.date}</span></dd>
            </div>

            <div className="kpi-card">
              <dt className="kpi-label-row text-xs text-[var(--text-muted)] font-medium">
                HPP <HelpTip term="HPP" />
              </dt>
              <dd className="m-0"><div className="kpi-value tabular-nums">{idr(report.cogs_idr)}</div>
              <span className="text-[11px] text-[var(--text-muted)]">Biaya barang/jasa terjual</span></dd>
            </div>

            <div className="kpi-card">
              <dt className="kpi-label-row text-xs text-[var(--text-muted)] font-medium">
                Laba Kotor <HelpTip term="Laba" />
              </dt>
              <dd className="m-0"><div className="kpi-value tabular-nums">{idr(report.gross_profit_idr)}</div>
              <span className="text-[11px] text-[var(--text-muted)] tabular-nums">Margin {grossMargin}</span></dd>
            </div>

            <div className="kpi-card">
              <dt className="kpi-label-row text-xs text-[var(--text-muted)] font-medium">
                Arus Kas Bersih <HelpTip term="Arus kas" />
              </dt>
              <dd className="m-0"><div className="kpi-value tabular-nums">{idr(report.net_cash_flow_idr)}</div>
              <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                Kas masuk {idr(report.cash_in_idr)}
              </span></dd>
            </div>
          </dl>
        )
      )}

      {/* Action Center 2-Column Body */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-7 grid gap-4 min-w-0">
          {/* Aktivitas Hari Ini & Transaksi Terbaru */}
          <section className="ms-sheet" aria-label="Transaksi terbaru">
            <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[var(--border)]">
              <div>
                <h2 className="m-0 text-sm font-bold text-[var(--text-primary)]">Transaksi Terbaru</h2>
                <p className="m-0 text-[11px] text-[var(--text-muted)]">Aktivitas penjualan &amp; pembelian aktual</p>
              </div>
              <button
                type="button"
                className="ms-row-action-link"
                onClick={() => onNavigateSubmenu("keuangan")}
              >
                Buku Kas &rarr;
              </button>
            </div>
            {!rangeReport?.recent_transactions.length ? (
              <div className="p-6 text-center grid gap-2 justify-items-center">
                <p className="text-xs text-[var(--text-muted)] m-0">
                  Belum ada transaksi tercatat pada rentang waktu ini.
                </p>
                <button
                  type="button"
                  className="btn-secondary !min-h-[34px] text-xs"
                  onClick={() => onNavigateSubmenu("penjualan")}
                >
                  Catat Penjualan Pertama
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="ms-ledger">
                  <thead>
                    <tr>
                      <th>Waktu</th>
                      <th>Jenis</th>
                      <th>Keterangan</th>
                      <th className="num">Nominal</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rangeReport.recent_transactions.slice(0, 6).map((tx) => (
                      <tr key={tx.id}>
                        <td className="text-xs text-[var(--text-muted)] whitespace-nowrap tabular-nums">
                          {formatDateTimeShort(tx.occurred_at)}
                        </td>
                        <td>
                          <span className={`status-pill ${tx.kind === "sale" ? "ok" : "info"}`}>
                            {tx.kind === "sale" ? "Penjualan" : "Pembelian"}
                          </span>
                        </td>
                        <td className="text-xs text-[var(--text-secondary)] truncate max-w-[200px]">
                          {tx.description || "—"}
                        </td>
                        <td className="num text-xs font-semibold tabular-nums whitespace-nowrap">
                          {idr(tx.amount_idr)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Ringkasan Katalog & Biaya Satuan */}
          <section className="ms-sheet" aria-label="Ringkasan harga dan biaya satuan produk">
            <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-[var(--border)]">
              <div>
                <h2 className="m-0 text-sm font-bold text-[var(--text-primary)]">Produk &amp; Biaya Satuan</h2>
                <p className="m-0 text-[11px] text-[var(--text-muted)]">Perbandingan cepat harga jual terhadap biaya satuan</p>
              </div>
              <button
                type="button"
                className="ms-row-action-link"
                onClick={() => onNavigateSubmenu("produk")}
              >
                Kelola Katalog &rarr;
              </button>
            </div>
            {!offerings.length ? (
              <div className="p-6 text-center grid gap-2 justify-items-center">
                <p className="text-xs text-[var(--text-muted)] m-0">Belum ada produk atau jasa terdaftar.</p>
                <button
                  type="button"
                  className="btn-secondary !min-h-[34px] text-xs"
                  onClick={() => onNavigateSubmenu("produk")}
                >
                  Tambah Produk / Jasa
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="ms-ledger">
                  <thead>
                    <tr>
                      <th>Produk</th>
                      <th className="num">Harga jual</th>
                      <th className="num">
                        <span className="inline-flex items-center justify-end gap-1">
                          Biaya satuan <HelpTip term="Costing" />
                        </span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {offerings.slice(0, 6).map((offering) => (
                      <tr key={offering.offering_id}>
                        <td className="font-semibold text-xs">{offering.name}</td>
                        <td className="num tabular-nums text-xs whitespace-nowrap">
                          {idr(offering.unit_price_idr)}/{offering.unit}
                        </td>
                        <td className="num tabular-nums text-xs whitespace-nowrap text-[var(--text-secondary)]">
                          {offering.cost_status === "restricted"
                            ? "Akses dibatasi"
                            : offering.unit_cost_idr !== null
                              ? `${idr(offering.unit_cost_idr)}/${offering.unit}`
                              : "Belum dinilai"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>

        <div className="lg:col-span-5 grid gap-4 min-w-0">
          {/* Progres Persiapan Usaha */}
          <section className="ms-sheet p-4 grid gap-3" aria-label="Progres persiapan usaha">
            <div className="flex items-center justify-between gap-2">
              <h2 className="m-0 text-sm font-bold text-[var(--text-primary)]">Persiapan Usaha</h2>
              <span className="status-pill neutral tabular-nums">
                {readyCount}/{readinessItems.length} siap
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-[var(--surface-muted)] overflow-hidden">
              <div
                className="h-full rounded-full bg-[var(--primary)] transition-all"
                style={{ width: `${(readyCount / readinessItems.length) * 100}%` }}
              />
            </div>
            <ul className="grid gap-2 m-0 p-0 list-none">
              {readinessItems.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] text-xs"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    <CheckCircle2
                      size={15}
                      aria-hidden
                      className={item.done ? "text-[var(--success-text)] shrink-0" : "text-[var(--text-muted)] shrink-0"}
                    />
                    <span className={item.done ? "text-[var(--text-muted)]" : "font-medium text-[var(--text-primary)]"}>
                      {item.label}
                    </span>
                  </span>
                  {!item.done && item.onAction && (
                    <button
                      type="button"
                      className="ms-row-action-link shrink-0"
                      onClick={item.onAction}
                    >
                      {item.actionLabel}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>

          {/* Hal yang Membutuhkan Perhatian */}
          <section className="ms-sheet p-4 grid gap-3" aria-label="Perhatian operasional">
            <div className="flex items-center justify-between gap-2">
              <h2 className="m-0 text-sm font-bold text-[var(--text-primary)]">Perhatian Operasional</h2>
              <button
                type="button"
                className="ms-row-action-link"
                onClick={() => onNavigateSubmenu(tracksInventory ? "persediaan" : "produk")}
              >
                Periksa &rarr;
              </button>
            </div>
            {expiredOrSoon.length === 0 && lowOrEmptyItems.length === 0 && missingCostItems.length === 0 ? (
              <div className="p-3 rounded-xl bg-[var(--success-bg)] border border-[var(--success-border)] text-xs text-[var(--success-text)] flex items-center gap-2">
                <PackageCheck size={16} className="shrink-0" aria-hidden />
                <span>Tidak ada kendala stok, kedaluwarsa, atau harga pokok saat ini.</span>
              </div>
            ) : (
              <ul className="grid gap-2 m-0 p-0 list-none text-xs">
                {expiredOrSoon.length > 0 && (
                  <li className="p-3 rounded-xl bg-[var(--warning-bg)] border border-[var(--warning-border)] text-[var(--warning-text)] flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2">
                      <Clock size={15} className="shrink-0" aria-hidden />
                      <span><strong>{expiredOrSoon.length} batch</strong> mendekati/melewati tanggal kedaluwarsa.</span>
                    </span>
                    <button type="button" className="underline font-semibold shrink-0" onClick={() => onNavigateSubmenu("persediaan")}>
                      FEFO
                    </button>
                  </li>
                )}
                {lowOrEmptyItems.length > 0 && (
                  <li className="p-3 rounded-xl bg-[var(--danger-bg)] border border-[var(--danger-border)] text-[var(--danger-text)] flex items-center justify-between gap-2">
                    <span className="flex items-center gap-2">
                      <AlertTriangle size={15} className="shrink-0" aria-hidden />
                      <span><strong>{lowOrEmptyItems.length} produk</strong> stok habis atau menipis (&le;3 unit).</span>
                    </span>
                    <button type="button" className="underline font-semibold shrink-0" onClick={() => onNavigateSubmenu("pembelian")}>
                      Kulak
                    </button>
                  </li>
                )}
                {missingCostItems.length > 0 && (
                  <li className="p-3 rounded-xl bg-[var(--surface-elevated)] border border-[var(--border)] text-[var(--text-secondary)] flex items-center justify-between gap-2">
                    <span><strong>{missingCostItems.length} item</strong> belum memiliki nilai biaya satuan.</span>
                    <button type="button" className="ms-row-action-link shrink-0" onClick={() => onNavigateSubmenu("produk")}>
                      Lihat
                    </button>
                  </li>
                )}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}

function ProductPhotoThumb({
  src,
  alt,
  size = 40,
}: {
  src?: string;
  alt: string;
  size?: number;
}) {
  if (src) {
    return (
      <img
        src={src}
        alt={alt}
        width={size}
        height={size}
        style={{ width: size, height: size }}
        className="rounded-lg object-cover border border-[var(--border)] shrink-0 bg-[var(--surface-elevated)]"
      />
    );
  }
  return (
    <div
      style={{ width: size, height: size }}
      title="Tidak ada foto produk"
      aria-label="Tidak ada foto produk"
      className="rounded-lg border border-dashed border-[var(--border)] bg-[var(--surface-elevated)] text-[var(--text-muted)] flex flex-col items-center justify-center shrink-0"
    >
      <ImageOff size={Math.max(14, Math.round(size * 0.42))} aria-hidden />
    </div>
  );
}

function computeBulkNextPrice(
  currentPrice: number,
  mode: "fixed" | "percent" | "delta",
  rawValue: string,
): number {
  const num = Number(rawValue || 0);
  if (mode === "fixed") return Math.max(0, Math.round(num));
  if (mode === "percent") return Math.max(0, Math.round(currentPrice * (1 + num / 100)));
  return Math.max(0, Math.round(currentPrice + num));
}

export function ProdukSubmenuView({
  offerings,
  archivedOfferings,
  profile,
  workspaceId = "",
  actorId = "",
  token = "",
  save,
  onReload,
  canWrite = true,
  canRead = true,
}: {
  offerings: Offering[];
  archivedOfferings: Offering[];
  profile: WorkspaceProfile | null;
  workspaceId?: string;
  actorId?: string;
  token?: string;
  save: (endpoint: string, body: object) => Promise<unknown>;
  onReload: () => void;
  canWrite?: boolean;
  canRead?: boolean;
}) {
  const { pushToast } = useToast();
  const [photos, setPhotos] = useState<Record<string, string>>({});
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkStep, setBulkStep] = useState<1 | 2>(1);
  const [bulkAction, setBulkAction] = useState<"price" | "archive" | "restore" | "photo">("price");
  const [bulkPriceMode, setBulkPriceMode] = useState<"fixed" | "percent" | "delta">("fixed");
  const [bulkPriceVal, setBulkPriceVal] = useState("");
  const [bulkReason, setBulkReason] = useState("Pembaruan massal dari katalog");
  const [bulkPhotoData, setBulkPhotoData] = useState<OfferingPhotoInput | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkProgress, setBulkProgress] = useState({ done: 0, total: 0 });
  const [bulkResultMsg, setBulkResultMsg] = useState("");

  const [importOpen, setImportOpen] = useState(false);
  const [importStep, setImportStep] = useState<1 | 2 | 3>(1);
  const [importRows, setImportRows] = useState<CatalogImportRow[]>([]);
  const [importParseErr, setImportParseErr] = useState("");
  const [importBusy, setImportBusy] = useState(false);
  const [importProgress, setImportProgress] = useState({ done: 0, total: 0, ok: 0, fail: 0 });
  const [lastImportJobId, setLastImportJobId] = useState<string | null>(null);

  const [addStep, setAddStep] = useState<1 | 2>(1);
  const [addName, setAddName] = useState("");
  const [addType, setAddType] = useState<"goods" | "service" | "hybrid">(profile?.business_model === "service" ? "service" : "goods");
  const [addUnit, setAddUnit] = useState("pcs");
  const [addPrice, setAddPrice] = useState("");
  const [addSvcCost, setAddSvcCost] = useState("");
  const [addDesc, setAddDesc] = useState("");
  const [addPhoto, setAddPhoto] = useState<OfferingPhotoInput | null>(null);
  const [addErr, setAddErr] = useState("");
  const [addBusy, setAddBusy] = useState(false);

  useEffect(() => {
    if (!workspaceId) return;
    let active = true;
    listOfferingPhotos(token, workspaceId).then((map) => {
      if (active) setPhotos(map);
    });
    return () => { active = false; };
  }, [token, workspaceId, offerings.length]);

  const [statusFilter, setStatusFilter] = useState<"active" | "archived">("active");
  const [typeFilter, setTypeFilter] = useState<CatalogTypeFilter>("all");
  const [showAddModal, setShowAddModal] = useState(false);
  const addDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = addDialog.current;
    if (!showAddModal || !dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [showAddModal]);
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
    if (typeFilter === "hybrid" && o.offering_type !== "hybrid") return false;
    if (query.trim() && !o.name.toLowerCase().includes(query.trim().toLowerCase())) return false;
    return true;
  });
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedOfferings = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);
  const inspectedOffering =
    sourceList.find((o) => o.offering_id === inspectedId) ?? null;
  const selectedBulkItems = [...offerings, ...archivedOfferings].filter((o) =>
    selectedIds.includes(o.offering_id),
  );

  async function handlePriceUpdate(e: FormEvent) {
    e.preventDefault();
    if (!editingPrice || priceRunning.current) return;
    priceRunning.current = true;
    setPriceError("");
    setBusyId(editingPrice.offering_id);
    try {
      const targetName = editingPrice.name;
      const targetPrice = Number(newPrice);
      await save(`offerings/${editingPrice.offering_id}/pricing`, {
        new_price_idr: targetPrice,
        strategy_notes: "Pembaruan harga dari katalog Produk & Jasa",
      });
      setEditingPrice(null);
      priceTriggerRef.current?.focus();
      onReload();
      pushToast(`Harga "${targetName}" diperbarui menjadi ${idr(targetPrice)}.`, "success");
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
      setInspectedId((prev) => (prev === o.offering_id ? null : prev));
      archiveTriggerRef.current?.focus();
      onReload();
      pushToast(`"${o.name}" berhasil ${archive ? "diarsipkan" : "dipulihkan"}.`, "success");
    } catch (err) {
      setActionErr(formatUserError(err));
    } finally {
      archiveRunning.current = false;
      setBusyId("");
    }
  }

  return (
    <div className="grid gap-4">
      <CatalogHeaderBand
        profile={profile}
        activeCount={offerings.length}
        archivedCount={archivedOfferings.length}
        filteredCount={filtered.length}
        statusFilter={statusFilter}
        onStatusChange={(next) => {
          setStatusFilter(next);
          setSelectedIds([]);
          setInspectedId(null);
          setPage(1);
        }}
        canRead={canRead}
        canWrite={canWrite}
        sourceList={sourceList}
        onOpenImport={() => {
          setImportStep(1);
          setImportRows([]);
          setImportParseErr("");
          setImportProgress({ done: 0, total: 0, ok: 0, fail: 0 });
          setImportOpen(true);
        }}
        onOpenAdd={() => {
          setAddStep(1);
          setAddName("");
          setAddType(profile?.business_model === "service" ? "service" : "goods");
          setAddUnit("pcs");
          setAddPrice("");
          setAddSvcCost("");
          setAddDesc("");
          setAddPhoto(null);
          setAddErr("");
          setShowAddModal(true);
        }}
      />

      {actionErr && <p role="alert" className="auth-alert error">{actionErr}</p>}

      {canRead ? (
        <div className="grid gap-3 pt-1">
          <CatalogToolbar
            actorId={actorId}
            typeFilter={typeFilter}
            onTypeChange={(next) => {
              setTypeFilter(next);
              setPage(1);
            }}
            query={query}
            onQueryChange={(next) => {
              setQuery(next);
              setPage(1);
            }}
          />

          <div className={`ms-split-layout${inspectedOffering ? " has-inspector" : ""}`}>
            <div className="ms-list-column">
              {!filtered.length ? (
                <div className="ms-sheet p-8 text-center grid gap-2 justify-items-center">
                  <p className="text-sm font-semibold text-[var(--text-primary)] m-0">
                    Tidak ada produk/jasa pada filter ini.
                  </p>
                  <p className="text-xs text-[var(--text-muted)] m-0 max-w-md">
                    {statusFilter === "active"
                      ? "Tambahkan produk atau jasa baru untuk mulai mengatur harga jual, biaya satuan, dan pencatatan penjualan."
                      : "Belum ada item yang diarsipkan pada katalog ini."}
                  </p>
                  {canWrite && statusFilter === "active" && !query.trim() && typeFilter === "all" && (
                    <Button
                      variant="primary"
                      size="sm"
                      icon={<Plus size={14} aria-hidden />}
                      label="Tambah Produk / Jasa"
                      onClick={() => {
                        setAddStep(1);
                        setAddName("");
                        setAddType(profile?.business_model === "service" ? "service" : "goods");
                        setAddUnit("pcs");
                        setAddPrice("");
                        setAddSvcCost("");
                        setAddDesc("");
                        setAddPhoto(null);
                        setAddErr("");
                        setShowAddModal(true);
                      }}
                    />
                  )}
                </div>
              ) : (
                <>
                  <CatalogLedgerTable
                    items={pagedOfferings}
                    photos={photos}
                    canWrite={canWrite}
                    selectedIds={selectedIds}
                    onToggleSelect={(id, checked) => {
                      if (checked) setSelectedIds((prev) => Array.from(new Set([...prev, id])));
                      else setSelectedIds((prev) => prev.filter((itemId) => itemId !== id));
                    }}
                    onToggleSelectPage={(checked) => {
                      if (checked) {
                        setSelectedIds((prev) =>
                          Array.from(new Set([...prev, ...pagedOfferings.map((o) => o.offering_id)])),
                        );
                      } else {
                        const pageSet = new Set(pagedOfferings.map((o) => o.offering_id));
                        setSelectedIds((prev) => prev.filter((id) => !pageSet.has(id)));
                      }
                    }}
                    inspectedId={inspectedOffering?.offering_id ?? null}
                    onInspect={(o) =>
                      setInspectedId((prev) => (prev === o.offering_id ? null : o.offering_id))
                    }
                    onEditPrice={(o, trigger) => {
                      priceTriggerRef.current = trigger;
                      setPriceError("");
                      setEditingPrice(o);
                      setNewPrice(String(o.unit_price_idr));
                    }}
                    onArchiveToggle={(o, trigger) => {
                      archiveTriggerRef.current = trigger;
                      setArchiveReason("");
                      setActionErr("");
                      setArchiveTarget(o);
                    }}
                    busyId={busyId}
                  />

                  <CatalogMobileList
                    items={pagedOfferings}
                    photos={photos}
                    canWrite={canWrite}
                    selectedIds={selectedIds}
                    onToggleSelect={(id, checked) => {
                      if (checked) setSelectedIds((prev) => Array.from(new Set([...prev, id])));
                      else setSelectedIds((prev) => prev.filter((itemId) => itemId !== id));
                    }}
                    inspectedId={inspectedOffering?.offering_id ?? null}
                    onInspect={(o) =>
                      setInspectedId((prev) => (prev === o.offering_id ? null : o.offering_id))
                    }
                  />
                </>
              )}

              <PaginationBar
                page={safePage}
                totalItems={filtered.length}
                pageSize={pageSize}
                onPageChange={setPage}
              />

              {canWrite && (
                <CatalogBulkDock
                  selectedCount={selectedIds.length}
                  isArchivedTab={statusFilter === "archived"}
                  onOpenAction={(action) => {
                    setBulkAction(action);
                    setBulkStep(1);
                    setBulkResultMsg("");
                    setBulkProgress({ done: 0, total: selectedIds.length });
                    setBulkOpen(true);
                  }}
                  onClear={() => setSelectedIds([])}
                />
              )}
            </div>

            {inspectedOffering && (
              <CatalogInspector
                offering={inspectedOffering}
                photo={photos[inspectedOffering.offering_id]}
                canWrite={canWrite}
                busy={busyId === inspectedOffering.offering_id}
                onClose={() => setInspectedId(null)}
                onPhotoChange={async (offeringId, original, preview) => {
                  if (!workspaceId) return;
                  await setOfferingPhoto(token, workspaceId, offeringId, { original, preview });
                  setPhotos((prev) => ({ ...prev, [offeringId]: preview }));
                  pushToast("Foto produk diperbarui.", "success");
                }}
                onPhotoDelete={async (offeringId) => {
                  if (!workspaceId) return;
                  await deleteOfferingPhoto(token, workspaceId, offeringId);
                  setPhotos((prev) => {
                    const copy = { ...prev };
                    delete copy[offeringId];
                    return copy;
                  });
                  pushToast("Foto produk dihapus.", "info");
                }}
                onEditPrice={(o, trigger) => {
                  priceTriggerRef.current = trigger;
                  setPriceError("");
                  setEditingPrice(o);
                  setNewPrice(String(o.unit_price_idr));
                }}
                onArchiveToggle={(o, trigger) => {
                  archiveTriggerRef.current = trigger;
                  setArchiveReason("");
                  setActionErr("");
                  setArchiveTarget(o);
                }}
              />
            )}
          </div>
        </div>
      ) : (
        <p>Anda dapat menambah produk, tetapi tidak memiliki akses untuk melihat katalog.</p>
      )}

      {showAddModal && (
        <dialog
          ref={addDialog}
          aria-label="Tambah Produk / Jasa Baru"
          className="fixed inset-0 m-auto modal-card offering-add-dialog backdrop:bg-[var(--overlay)] backdrop:backdrop-blur-sm"
          onCancel={(event) => {
            event.preventDefault();
            if (!addBusy) setShowAddModal(false);
          }}
          onClick={(event) => {
            if (addBusy || event.target !== event.currentTarget) return;
            const bounds = event.currentTarget.getBoundingClientRect();
            if (event.clientX < bounds.left || event.clientX > bounds.right
              || event.clientY < bounds.top || event.clientY > bounds.bottom) {
              setShowAddModal(false);
            }
          }}
        >
            <div className="flex items-center justify-between gap-2 mb-3">
              <h2 className="m-0 text-base font-bold">Tambah Produk / Jasa Baru</h2>
              <Button variant="ghost" size="sm" label="Tutup" onClick={() => setShowAddModal(false)} />
            </div>

            <div className="grid gap-1.5 mb-3">
              <div className="flex items-center justify-between text-xs font-semibold text-[var(--text-secondary)]">
                <span>Langkah {addStep} dari 2</span>
                <span>{addStep === 1 ? "Info & Harga" : "Foto & Deskripsi"}</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-[var(--surface-muted)] overflow-hidden">
                <div className="h-full rounded-full bg-[var(--primary)] transition-all" style={{ width: `${(addStep / 2) * 100}%` }} />
              </div>
            </div>

            {addErr && <p role="alert" className="auth-alert error text-xs mb-2">{addErr}</p>}

            <form
              className="grid gap-3"
              onSubmit={async (e) => {
                e.preventDefault();
                if (addBusy) return;
                setAddBusy(true);
                setAddErr("");
                try {
                  const created = (await save("offerings", {
                    name: addName.trim(),
                    offering_type: addType,
                    unit: addUnit.trim() || "pcs",
                    unit_price_idr: Number(addPrice || 0),
                    description: addDesc.trim(),
                    ...(addSvcCost.trim() && addType !== "goods" ? { service_cost_idr: Number(addSvcCost) } : {}),
                  })) as { item?: { offering_id?: string } } | undefined;
                  if (addPhoto && workspaceId && created?.item?.offering_id) {
                    const newId = created.item.offering_id;
                    await setOfferingPhoto(token, workspaceId, newId, addPhoto);
                    setPhotos((p) => ({ ...p, [newId]: addPhoto.preview }));
                  }
                  const createdName = addName.trim();
                  setShowAddModal(false);
                  pushToast(`"${createdName}" berhasil ditambahkan ke katalog.`, "success");
                } catch (err) {
                  setAddErr(formatUserError(err, "Gagal menyimpan produk."));
                } finally {
                  setAddBusy(false);
                }
              }}
            >
              {addStep === 1 ? (
                <>
                  <label className="text-xs font-medium">
                    Nama produk / layanan
                    <input value={addName} onChange={(e) => setAddName(e.target.value)} required placeholder="Contoh: Bakso Komplit / Cuci AC" />
                  </label>
                  <label className="text-xs font-medium">
                    Kategori penawaran
                    <select value={addType} onChange={(e) => setAddType(e.target.value as "goods" | "service" | "hybrid")}>
                      <option value="goods">Barang (lacak stok)</option>
                      <option value="service">Jasa (tanpa stok)</option>
                      <option value="hybrid">Kombinasi barang &amp; jasa</option>
                    </select>
                  </label>
                  <div className="grid grid-cols-2 gap-2.5">
                    <label className="text-xs font-medium">
                      Satuan
                      <input value={addUnit} onChange={(e) => setAddUnit(e.target.value)} required placeholder="pcs, porsi, kg" />
                    </label>
                    <label className="text-xs font-medium">
                      Harga jual (Rp)
                      <input type="number" min="0" step="1" value={addPrice} onChange={(e) => setAddPrice(e.target.value)} required />
                    </label>
                  </div>
                  {addType !== "goods" && (
                    <label className="text-xs font-medium">
                      Estimasi biaya jasa/unit (Rp, opsional)
                      <input type="number" min="0" step="1" value={addSvcCost} onChange={(e) => setAddSvcCost(e.target.value)} />
                    </label>
                  )}
                  <div className="flex justify-end gap-2 mt-1">
                    <button
                      type="button"
                      className="btn-primary text-xs"
                      onClick={() => {
                        if (addName.trim().length < 2) {
                          setAddErr("Nama produk minimal 2 karakter.");
                          return;
                        }
                        if (!addPrice || Number(addPrice) < 0) {
                          setAddErr("Harga jual harus diisi (>= 0).");
                          return;
                        }
                        setAddErr("");
                        setAddStep(2);
                      }}
                    >
                      Selanjutnya
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="grid gap-2">
                    <span className="text-xs font-medium">Foto Produk (opsional)</span>
                    <div className="flex items-center gap-3">
                      <ProductPhotoThumb src={addPhoto?.preview} alt={addName || "Produk"} size={64} />
                      <div className="grid gap-1.5">
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          className="text-xs"
                          onChange={async (e) => {
                            const f = e.target.files?.[0];
                            if (!f) return;
                            try {
                              const original = await readImageFile(f);
                              const preview = await compressImageFile(f, 400);
                              setAddPhoto({ original, preview });
                              setAddErr("");
                            } catch (err) {
                              setAddErr(err instanceof Error ? err.message : "Gagal memproses foto.");
                            }
                          }}
                        />
                        {addPhoto && (
                          <button type="button" className="link-btn text-xs text-left" onClick={() => setAddPhoto(null)}>
                            Hapus foto
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                  <label className="text-xs font-medium">
                    Deskripsi singkat (opsional)
                    <textarea rows={3} value={addDesc} onChange={(e) => setAddDesc(e.target.value)} placeholder="Catatan produk..." />
                  </label>
                  <div className="flex items-center justify-between gap-2 mt-1">
                    <button type="button" className="btn-secondary text-xs" onClick={() => setAddStep(1)}>
                      Kembali
                    </button>
                    <button type="submit" className="btn-primary text-xs" disabled={addBusy}>
                      {addBusy ? "Menyimpan…" : "Simpan Produk"}
                    </button>
                  </div>
                </>
              )}
            </form>
        </dialog>
      )}

      {bulkOpen && (
        <div
          className="fixed inset-0 z-50 bg-[var(--overlay)] backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !bulkBusy && setBulkOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Bulk Edit Produk & Jasa"
            className="modal-card max-w-lg w-full max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 mb-3">
              <h2 className="m-0 text-base font-bold">Bulk Edit ({selectedIds.length} Item)</h2>
              <Button variant="ghost" size="sm" label="Tutup" onClick={() => !bulkBusy && setBulkOpen(false)} />
            </div>

            <div className="grid gap-1.5 mb-3">
              <div className="flex items-center justify-between text-xs font-semibold text-[var(--text-secondary)]">
                <span>Langkah {bulkStep} dari 2</span>
                <span>{bulkStep === 1 ? "Atur Perubahan" : "Pratinjau & Terapkan"}</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-[var(--surface-muted)] overflow-hidden">
                <div className="h-full rounded-full bg-[var(--primary)] transition-all" style={{ width: `${(bulkStep / 2) * 100}%` }} />
              </div>
            </div>

            {bulkStep === 1 ? (
              <div className="grid gap-3">
                <div className="ms-seg" role="tablist" aria-label="Jenis aksi bulk edit">
                  {[
                    ["price", "Ubah Harga"],
                    ["archive", "Arsipkan"],
                    ["restore", "Pulihkan"],
                    ["photo", "Foto Massal"],
                  ].map(([k, lbl]) => (
                    <button
                      key={k}
                      type="button"
                      className={`ms-seg-btn ${bulkAction === k ? "active" : ""}`}
                      onClick={() => setBulkAction(k as "price" | "archive" | "restore" | "photo")}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>

                {bulkAction === "price" && (
                  <div className="grid gap-2.5">
                    <label className="text-xs font-medium">
                      Metode Perubahan Harga
                      <select value={bulkPriceMode} onChange={(e) => setBulkPriceMode(e.target.value as "fixed" | "percent" | "delta")}>
                        <option value="fixed">Tetapkan Harga Baru (Rp)</option>
                        <option value="percent">Persentase (+/- %)</option>
                        <option value="delta">Selisih Nominal (+/- Rp)</option>
                      </select>
                    </label>
                    <label className="text-xs font-medium">
                      {bulkPriceMode === "fixed" ? "Harga Baru (Rp)" : bulkPriceMode === "percent" ? "Persentase (contoh: 10 atau -5)" : "Selisih (Rp, contoh: 2000 atau -1000)"}
                      <input type="number" value={bulkPriceVal} onChange={(e) => setBulkPriceVal(e.target.value)} required />
                    </label>
                  </div>
                )}

                {(bulkAction === "archive" || bulkAction === "restore") && (
                  <label className="text-xs font-medium">
                    Alasan {bulkAction === "archive" ? "Arsip" : "Pemulihan"}
                    <input value={bulkReason} onChange={(e) => setBulkReason(e.target.value)} required />
                  </label>
                )}

                {bulkAction === "photo" && (
                  <div className="grid gap-2">
                    <span className="text-xs font-medium">Pilih 1 Foto untuk semua item terpilih</span>
                    <div className="flex items-center gap-3">
                      <ProductPhotoThumb src={bulkPhotoData?.preview} alt="Pratinjau" size={56} />
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/webp"
                        className="text-xs"
                        onChange={async (e) => {
                          const f = e.target.files?.[0];
                          if (!f) return;
                          const original = await readImageFile(f);
                          const preview = await compressImageFile(f, 400);
                          setBulkPhotoData({ original, preview });
                        }}
                      />
                    </div>
                  </div>
                )}

                <div className="flex justify-end gap-2 mt-1">
                  <button type="button" className="btn-primary text-xs" onClick={() => setBulkStep(2)}>
                    Pratinjau Perubahan
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid gap-3">
                <p className="text-xs text-[var(--text-secondary)] m-0">
                  Menerapkan aksi <strong>{bulkAction === "price" ? "Ubah Harga" : bulkAction === "archive" ? "Arsipkan" : bulkAction === "restore" ? "Pulihkan" : "Foto Massal"}</strong> pada <strong>{selectedIds.length}</strong> produk/jasa terpilih:
                </p>
                {bulkAction === "price" && selectedBulkItems.length > 0 && (
                  <div className="max-h-52 overflow-y-auto border border-[var(--border)] rounded-xl">
                    <table className="w-full text-xs ms-ledger">
                      <thead>
                        <tr>
                          <th>Produk</th>
                          <th className="num">Saat Ini</th>
                          <th className="num">Harga Baru</th>
                        </tr>
                      </thead>
                      <tbody>
                        {selectedBulkItems.map((item) => {
                          const nextP = computeBulkNextPrice(item.unit_price_idr, bulkPriceMode, bulkPriceVal);
                          return (
                            <tr key={item.offering_id}>
                              <td className="font-medium truncate max-w-[160px]">{item.name}</td>
                              <td className="num tabular-nums text-[var(--text-muted)]">{idr(item.unit_price_idr)}</td>
                              <td className="num tabular-nums font-bold text-[var(--primary)]">{idr(nextP)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
                {bulkAction !== "price" && selectedBulkItems.length > 0 && (
                  <div className="max-h-40 overflow-y-auto border border-[var(--border)] rounded-xl p-2.5 text-xs text-[var(--text-secondary)] grid gap-1">
                    {selectedBulkItems.map((item) => (
                      <div key={item.offering_id} className="truncate">
                        • {item.name}
                      </div>
                    ))}
                  </div>
                )}
                {bulkBusy && (
                  <div className="grid gap-1">
                    <div className="text-xs text-[var(--text-muted)]">
                      Memproses {bulkProgress.done} / {bulkProgress.total}…
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-[var(--surface-muted)] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[var(--primary)] transition-all"
                        style={{ width: `${bulkProgress.total ? (bulkProgress.done / bulkProgress.total) * 100 : 0}%` }}
                      />
                    </div>
                  </div>
                )}
                {bulkResultMsg && <p role="status" className="text-xs font-medium text-[var(--success-text)] m-0">{bulkResultMsg}</p>}
                <div className="flex items-center justify-between gap-2">
                  <button type="button" className="btn-secondary text-xs" disabled={bulkBusy} onClick={() => setBulkStep(1)}>
                    Kembali
                  </button>
                  <button
                    type="button"
                    className="btn-primary text-xs"
                    disabled={bulkBusy}
                    onClick={async () => {
                      setBulkBusy(true);
                      setBulkResultMsg("");
                      let ok = 0;
                      let fail = 0;
                      if (bulkAction === "photo") {
                        if (workspaceId && bulkPhotoData) {
                          await setBulkOfferingPhotos(token, workspaceId, selectedIds, bulkPhotoData);
                          const updated = await listOfferingPhotos(token, workspaceId);
                          setPhotos(updated);
                          ok = selectedIds.length;
                        }
                      } else {
                        const allItems = [...offerings, ...archivedOfferings];
                        for (let i = 0; i < selectedIds.length; i++) {
                          const id = selectedIds[i];
                          const item = allItems.find((x) => x.offering_id === id);
                          try {
                            if (bulkAction === "price" && item) {
                              const nextPrice = computeBulkNextPrice(item.unit_price_idr, bulkPriceMode, bulkPriceVal);
                              await save(`offerings/${id}/pricing`, {
                                new_price_idr: nextPrice,
                                strategy_notes: "Bulk Edit harga katalog",
                              });
                            } else if (bulkAction === "archive") {
                              await save(`offerings/${id}/archive`, { reason: bulkReason.trim() || "Arsip massal" });
                            } else if (bulkAction === "restore") {
                              await save(`offerings/${id}/unarchive`, { reason: bulkReason.trim() || "Pulihkan massal" });
                            }
                            ok++;
                          } catch {
                            fail++;
                          }
                          setBulkProgress({ done: i + 1, total: selectedIds.length });
                        }
                        onReload();
                      }
                      setBulkBusy(false);
                      const msg = `Selesai: ${ok} berhasil${fail ? `, ${fail} gagal` : ""}.`;
                      setBulkResultMsg(msg);
                      pushToast(msg, fail ? "warning" : "success");
                      if (fail === 0) {
                        setSelectedIds([]);
                      }
                    }}
                  >
                    {bulkBusy ? "Menerapkan…" : "Terapkan Perubahan"}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {importOpen && (
        <div
          className="fixed inset-0 z-50 bg-[var(--overlay)] backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => !importBusy && setImportOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Impor Katalog Produk & Jasa"
            className="modal-card max-w-2xl w-full max-h-[90vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 mb-3">
              <h2 className="m-0 text-base font-bold">Impor Data Produk &amp; Jasa</h2>
              <Button variant="ghost" size="sm" label="Tutup" onClick={() => !importBusy && setImportOpen(false)} />
            </div>

            <div className="grid gap-1.5 mb-3">
              <div className="flex items-center justify-between text-xs font-semibold text-[var(--text-secondary)]">
                <span>Langkah {importStep} dari 3</span>
                <span>{importStep === 1 ? "Pilih File" : importStep === 2 ? "Pratinjau & Validasi" : "Proses Impor"}</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-[var(--surface-muted)] overflow-hidden">
                <div className="h-full rounded-full bg-[var(--primary)] transition-all" style={{ width: `${(importStep / 3) * 100}%` }} />
              </div>
            </div>

            {importStep === 1 && (
              <div className="grid gap-3">
                <p className="text-xs text-[var(--text-secondary)] m-0">
                  Unggah file <strong>.xlsx</strong> atau <strong>.csv</strong> dengan kolom: Nama, Tipe (Barang/Jasa/Kombinasi), Satuan, Harga Jual (Rp), Biaya Jasa (Rp), Deskripsi.
                </p>
                <div className="flex flex-wrap gap-2">
                  <button type="button" className="btn-secondary text-xs" onClick={() => void downloadImportTemplateXlsx()}>
                    <Download size={13} aria-hidden /> Unduh Template .xlsx
                  </button>
                  <button type="button" className="btn-secondary text-xs" onClick={() => downloadImportTemplateCsv()}>
                    <Download size={13} aria-hidden /> Unduh Template .csv
                  </button>
                </div>
                <input
                  type="file"
                  accept=".xlsx,.csv"
                  className="text-xs"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    setImportParseErr("");
                    try {
                      const rows = await parseCatalogFile(f);
                      setImportRows(rows);
                      setImportStep(2);
                    } catch (err) {
                      setImportParseErr(err instanceof Error ? err.message : "Gagal membaca file.");
                    }
                  }}
                />
                {importParseErr && <p role="alert" className="auth-alert error text-xs">{importParseErr}</p>}
              </div>
            )}

            {importStep === 2 && (
              <div className="grid gap-3">
                <div className="text-xs text-[var(--text-secondary)]">
                  Total baris: <strong>{importRows.length}</strong> · Valid:{" "}
                  <strong className="text-[var(--success-text)]">{importRows.filter((r) => r.valid).length}</strong> · Perlu perbaikan:{" "}
                  <strong className="text-[var(--danger-text)]">{importRows.filter((r) => !r.valid).length}</strong>
                </div>
                <div className="max-h-64 overflow-y-auto border border-[var(--border)] rounded-xl">
                  <table className="w-full text-xs">
                    <thead>
                      <tr>
                        <th>Baris</th>
                        <th>Nama</th>
                        <th>Tipe</th>
                        <th>Harga</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {importRows.map((r) => (
                        <tr key={r.rowNumber}>
                          <td>{r.rowNumber}</td>
                          <td>{r.rawName || "—"}</td>
                          <td>{r.rawType || "—"}</td>
                          <td className="tabular-nums">{r.rawPrice || "—"}</td>
                          <td>
                            {r.valid ? (
                              <span className="status-pill ok">Valid</span>
                            ) : (
                              <span className="text-[var(--danger-text)]">{r.errors.join(" ")}</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <button type="button" className="btn-secondary text-xs" onClick={() => setImportStep(1)}>
                    Kembali
                  </button>
                  <button
                    type="button"
                    className="btn-primary text-xs"
                    disabled={importRows.filter((r) => r.valid).length === 0}
                    onClick={async () => {
                      const validRows = importRows.filter((r) => r.valid && r.payload);
                      setImportStep(3);
                      setImportBusy(true);
                      setImportProgress({ done: 0, total: validRows.length, ok: 0, fail: 0 });
                      try {
                        const job = await enqueueBulkImport(
                          token,
                          workspaceId,
                          validRows.map((r) => r.payload!),
                          crypto.randomUUID(),
                        );
                        setLastImportJobId(job.job_id);
                        const done = await waitForJob(token, workspaceId, job.job_id, (update) => {
                          setImportProgress({
                            done: Math.round((update.progress / 100) * validRows.length),
                            total: validRows.length,
                            ok: 0,
                            fail: 0,
                          });
                        });
                        const result = (done.result ?? {}) as { created?: number; failed?: Array<{ index: number }> };
                        const ok = done.status === "succeeded" ? result.created ?? 0 : 0;
                        const fail = done.status === "succeeded" ? (result.failed?.length ?? 0) : validRows.length;
                        setImportProgress({ done: validRows.length, total: validRows.length, ok, fail });
                        onReload();
                        pushToast(`Impor selesai: ${ok} berhasil${fail ? `, ${fail} gagal` : ""}.`, fail ? "warning" : "success");
                      } catch (err) {
                        pushToast(formatUserError(err, "Impor gagal dijalankan."), "warning");
                      } finally {
                        setImportBusy(false);
                      }
                    }}
                  >
                    Impor {importRows.filter((r) => r.valid).length} Baris Valid
                  </button>
                </div>
              </div>
            )}

            {importStep === 3 && (
              <div className="grid gap-3">
                <div className="text-xs text-[var(--text-secondary)]">
                  {importBusy
                    ? `Mengimpor ${importProgress.done} dari ${importProgress.total}…`
                    : `Impor selesai: ${importProgress.ok} berhasil${importProgress.fail ? `, ${importProgress.fail} gagal` : ""}.`}
                </div>
                <div className="h-2 w-full rounded-full bg-[var(--surface-muted)] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-[var(--primary)] transition-all"
                    style={{ width: `${importProgress.total ? (importProgress.done / importProgress.total) * 100 : 0}%` }}
                  />
                </div>
                {!importBusy && (
                  <div className="flex justify-end gap-2">
                    {importProgress.fail > 0 && lastImportJobId && (
                      <button
                        type="button"
                        className="btn-secondary text-xs"
                        onClick={async () => {
                          setImportBusy(true);
                          try {
                            const retry = await retryFailedImport(token, workspaceId, lastImportJobId);
                            const done = await waitForJob(token, workspaceId, retry.job_id, (update) => {
                              setImportProgress((prev) => ({
                                ...prev,
                                done: Math.round((update.progress / 100) * prev.fail),
                              }));
                            });
                            const result = (done.result ?? {}) as { created?: number; failed?: unknown[] };
                            const ok = done.status === "succeeded" ? result.created ?? 0 : 0;
                            const fail = done.status === "succeeded" ? (result.failed?.length ?? 0) : importProgress.fail;
                            setImportProgress((prev) => ({ ...prev, ok: prev.ok + ok, fail, done: prev.total }));
                            onReload();
                            pushToast(`Ulang impor: ${ok} berhasil${fail ? `, ${fail} gagal` : ""}.`, fail ? "warning" : "success");
                          } catch (err) {
                            pushToast(formatUserError(err, "Ulang impor gagal dijalankan."), "warning");
                          } finally {
                            setImportBusy(false);
                          }
                        }}
                      >
                        Ulangi {importProgress.fail} Baris Gagal
                      </button>
                    )}
                    <button type="button" className="btn-primary text-xs" onClick={() => setImportOpen(false)}>
                      Selesai
                    </button>
                  </div>
                )}
              </div>
            )}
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
  save: (endpoint: string, body: object) => Promise<unknown>;
  canCreate?: boolean;
}) {
  const { pushToast } = useToast();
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
  const [selectedPurchaseId, setSelectedPurchaseId] = useState<string | null>(null);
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
  const selectedPurchase =
    purchases.find((p) => p.purchase_id === selectedPurchaseId) ?? null;

  useEffect(() => {
    if (!selectedPurchase) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelectedPurchaseId(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedPurchase]);

  return (
    <div className="grid gap-4">
      <header className="ms-header-band">
        <div className="ms-header-inner">
          <div className="ms-title-row pb-4">
            <div className="min-w-0">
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
        </div>
      </header>

      <div className={`ms-split-layout${selectedPurchase ? " has-inspector" : ""}`}>
        <div className="ms-list-column grid gap-3">
          {!report ? (
            <ReportStatusBox
              loading={loadingReport}
              error={reportError}
              onRetry={onRetryReport}
              unavailableMessage="Riwayat pembelian belum tersedia karena laporan harian gagal dimuat."
            />
          ) : !purchases.length ? (
            <div className="ms-sheet p-8 text-center grid gap-2 justify-items-center">
              <p className="text-sm font-semibold m-0">
                Belum ada pembelian tercatat pada tanggal {report.period.date}.
              </p>
              <p className="text-xs text-[var(--text-muted)] m-0 max-w-md">
                Catat pembelian stok atau bahan baku saat kulakan agar biaya satuan rata-rata (WA) dan batch stok otomatis diperbarui.
              </p>
              {canCreate && canPurchase && inventoryOfferings.length > 0 && (
                <Button
                  variant="primary"
                  size="sm"
                  icon={<Plus size={14} aria-hidden />}
                  label={tracksRaw ? "Catat Pembelian Bahan" : "Catat Pembelian"}
                  onClick={() => setShowAddPurchase(true)}
                />
              )}
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="search"
                    placeholder="Cari produk/bahan..."
                    aria-label="Cari riwayat pembelian"
                    value={purQuery}
                    onChange={(e) => { setPurQuery(e.target.value); setPurPage(1); }}
                    className="max-w-[220px] text-xs"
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
                </div>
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

              <div className="ms-sheet overflow-x-auto">
                <table className="ms-ledger">
                  <thead>
                    <tr>
                      <th className="w-36">Waktu</th>
                      <th>Produk / Bahan</th>
                      <th className="num w-28">Jumlah</th>
                      <th className="num w-36">Total Biaya</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedPurchases.map((p) => {
                      const isSel = p.purchase_id === selectedPurchaseId;
                      return (
                        <tr
                          key={p.purchase_id}
                          className={`cursor-pointer${isSel ? " is-inspected" : ""}`}
                          onClick={() => setSelectedPurchaseId(isSel ? null : p.purchase_id)}
                        >
                          <td className="tabular-nums text-xs text-[var(--text-muted)] whitespace-nowrap">
                            {formatDateTimeShort(p.occurred_at)}
                          </td>
                          <td className="font-semibold text-[var(--text-primary)]">
                            {p.offering_name ?? p.offering_id}
                          </td>
                          <td className="num tabular-nums whitespace-nowrap">
                            {p.qty} {p.unit ?? ""}
                          </td>
                          <td className="num tabular-nums font-semibold whitespace-nowrap">
                            {idr(p.total_cost_idr)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <PaginationBar page={purPage} totalItems={filteredPurchases.length} pageSize={purPageSize} onPageChange={setPurPage} />
            </>
          )}
        </div>

        {selectedPurchase && (
          <>
            <div className="ms-inspector-backdrop" onClick={() => setSelectedPurchaseId(null)} aria-hidden />
            <aside className="ms-inspector" aria-label="Detail pembelian">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="m-0 text-sm font-bold text-[var(--text-primary)]">Detail Pembelian</h2>
                  <p className="m-0 mt-0.5 text-xs text-[var(--text-muted)] tabular-nums">
                    {formatDateTimeShort(selectedPurchase.occurred_at)}
                  </p>
                </div>
                <button type="button" className="ms-row-more-btn" aria-label="Tutup detail" onClick={() => setSelectedPurchaseId(null)}>
                  <X size={16} aria-hidden />
                </button>
              </div>
              <div className="grid gap-2 text-xs border-t border-[var(--border)] pt-3">
                <div className="flex justify-between py-1 border-b border-[var(--border)]">
                  <span className="text-[var(--text-muted)]">Item</span>
                  <span className="font-semibold text-right">{selectedPurchase.offering_name ?? selectedPurchase.offering_id}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-[var(--border)]">
                  <span className="text-[var(--text-muted)]">Kuantitas</span>
                  <span className="font-semibold tabular-nums">{selectedPurchase.qty} {selectedPurchase.unit ?? ""}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-[var(--border)]">
                  <span className="text-[var(--text-muted)]">Estimasi Harga/Unit</span>
                  <span className="font-semibold tabular-nums">
                    {Number(selectedPurchase.qty) > 0
                      ? idr(Math.round(selectedPurchase.total_cost_idr / Number(selectedPurchase.qty)))
                      : "—"}
                  </span>
                </div>
                <div className="flex justify-between py-1 border-b border-[var(--border)]">
                  <span className="text-[var(--text-muted)]">Total Biaya</span>
                  <span className="font-bold tabular-nums">{idr(selectedPurchase.total_cost_idr)}</span>
                </div>
                <div className="flex justify-between py-1">
                  <span className="text-[var(--text-muted)]">ID Transaksi</span>
                  <code className="text-[11px]">{selectedPurchase.purchase_id}</code>
                </div>
              </div>
            </aside>
          </>
        )}
      </div>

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
                pushToast("Pembelian berhasil dicatat.", "success");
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
  save: (endpoint: string, body: object) => Promise<unknown>;
  canCreate?: boolean;
}) {
  const { pushToast } = useToast();
  const sales = report?.drill_down.sales ?? [];
  const [saleQuery, setSaleQuery] = useState("");
  const [saleProduct, setSaleProduct] = useState("all");
  const [saleSort, setSaleSort] = useState<"newest" | "oldest" | "highest">("newest");
  const [salePage, setSalePage] = useState(1);
  const [showAddSale, setShowAddSale] = useState(false);
  const [selectedSaleId, setSelectedSaleId] = useState<string | null>(null);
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
  const selectedSale = sales.find((s) => s.sale_id === selectedSaleId) ?? null;

  useEffect(() => {
    if (!selectedSale) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setSelectedSaleId(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedSale]);

  return (
    <div className="grid gap-4">
      <header className="ms-header-band">
        <div className="ms-header-inner">
          <div className="ms-title-row pb-4">
            <div className="min-w-0">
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
        </div>
      </header>

      <div className={`ms-split-layout${selectedSale ? " has-inspector" : ""}`}>
        <div className="ms-list-column grid gap-3">
          {!report ? (
            <ReportStatusBox
              loading={loadingReport}
              error={reportError}
              onRetry={onRetryReport}
              unavailableMessage="Riwayat penjualan belum tersedia karena laporan harian gagal dimuat."
            />
          ) : !sales.length ? (
            <div className="ms-sheet p-8 text-center grid gap-2 justify-items-center">
              <p className="text-sm font-semibold m-0">
                Belum ada penjualan tercatat pada tanggal {report.period.date}.
              </p>
              <p className="text-xs text-[var(--text-muted)] m-0 max-w-md">
                Catat setiap transaksi penjualan tunai agar omzet, kas masuk, pengurangan stok FEFO, dan laba kotor terhitung otomatis.
              </p>
              {canCreate && offerings.length > 0 && (
                <Button
                  variant="primary"
                  size="sm"
                  icon={<Plus size={14} aria-hidden />}
                  label="Catat Penjualan"
                  onClick={() => setShowAddSale(true)}
                />
              )}
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="search"
                    placeholder="Cari item penjualan..."
                    aria-label="Cari riwayat penjualan"
                    value={saleQuery}
                    onChange={(e) => { setSaleQuery(e.target.value); setSalePage(1); }}
                    className="max-w-[220px] text-xs"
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
                </div>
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

              <div className="ms-sheet overflow-x-auto">
                <table className="ms-ledger">
                  <thead>
                    <tr>
                      <th className="w-36">Waktu</th>
                      <th>Rincian Item</th>
                      <th className="num w-32">Omzet</th>
                      <th className="num w-32">HPP</th>
                      <th className="w-28">Pajak</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedSales.map((s) => {
                      const isSel = s.sale_id === selectedSaleId;
                      return (
                        <tr
                          key={s.sale_id}
                          className={`cursor-pointer${isSel ? " is-inspected" : ""}`}
                          onClick={() => setSelectedSaleId(isSel ? null : s.sale_id)}
                        >
                          <td className="tabular-nums text-xs text-[var(--text-muted)] whitespace-nowrap">
                            {formatDateTimeShort(s.occurred_at)}
                          </td>
                          <td className="text-xs font-medium text-[var(--text-primary)]">
                            {s.lines?.map((l) => `${l.offering_name ?? l.offering_id} (${l.qty} ${l.unit ?? ""})`).join(", ") ||
                              s.sale_id}
                          </td>
                          <td className="num tabular-nums font-semibold whitespace-nowrap">
                            {idr(s.total_revenue_idr)}
                          </td>
                          <td className="num tabular-nums whitespace-nowrap text-[var(--text-secondary)]">
                            {idr(s.total_cogs_idr)}
                          </td>
                          <td><span className="status-pill neutral">Belum dinilai</span></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <PaginationBar page={salePage} totalItems={filteredSales.length} pageSize={salePageSize} onPageChange={setSalePage} />
            </>
          )}
        </div>

        {selectedSale && (
          <>
            <div className="ms-inspector-backdrop" onClick={() => setSelectedSaleId(null)} aria-hidden />
            <aside className="ms-inspector" aria-label="Detail penjualan">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="m-0 text-sm font-bold text-[var(--text-primary)]">Detail Penjualan</h2>
                  <p className="m-0 mt-0.5 text-xs text-[var(--text-muted)] tabular-nums">
                    {formatDateTimeShort(selectedSale.occurred_at)}
                  </p>
                </div>
                <button type="button" className="ms-row-more-btn" aria-label="Tutup detail penjualan" onClick={() => setSelectedSaleId(null)}>
                  <X size={16} aria-hidden />
                </button>
              </div>
              <div className="grid gap-2 text-xs border-t border-[var(--border)] pt-3">
                <div className="flex justify-between py-1 border-b border-[var(--border)]">
                  <span className="text-[var(--text-muted)]">Total Omzet</span>
                  <span className="font-bold tabular-nums">{idr(selectedSale.total_revenue_idr)}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-[var(--border)]">
                  <span className="text-[var(--text-muted)]">Total HPP</span>
                  <span className="font-semibold tabular-nums">{idr(selectedSale.total_cogs_idr)}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-[var(--border)]">
                  <span className="text-[var(--text-muted)]">Laba Kotor</span>
                  <span className="font-semibold tabular-nums">
                    {selectedSale.total_cogs_idr !== null
                      ? idr(selectedSale.total_revenue_idr - selectedSale.total_cogs_idr)
                      : "Belum dinilai"}
                  </span>
                </div>
                <div className="flex justify-between py-1 border-b border-[var(--border)]">
                  <span className="text-[var(--text-muted)]">Status Pajak</span>
                  <span className="status-pill neutral">Belum dinilai</span>
                </div>
                {selectedSale.lines && selectedSale.lines.length > 0 && (
                  <div className="grid gap-1.5 pt-1">
                    <span className="text-[11px] font-semibold text-[var(--text-muted)]">Daftar Item</span>
                    {selectedSale.lines.map((line, i) => (
                      <div key={`${line.offering_id}-${i}`} className="p-2 rounded-lg bg-[var(--surface-elevated)] border border-[var(--border)] flex justify-between gap-2">
                        <span className="truncate font-medium">
                          {line.offering_name ?? line.offering_id} ({line.qty} {line.unit ?? ""})
                        </span>
                        <span className="tabular-nums font-semibold shrink-0">{idr(line.revenue_idr)}</span>
                      </div>
                    ))}
                  </div>
                )}
                <div className="flex justify-between pt-1">
                  <span className="text-[var(--text-muted)]">ID Transaksi</span>
                  <code className="text-[11px]">{selectedSale.sale_id}</code>
                </div>
              </div>
            </aside>
          </>
        )}
      </div>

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
                pushToast("Penjualan berhasil dicatat.", "success");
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
  const [invTab, setInvTab] = useState<"batches" | "movements">("batches");
  const [batchPage, setBatchPage] = useState(1);
  const batchPageSize = 10;
  const pagedBatches = batches.slice((batchPage - 1) * batchPageSize, batchPage * batchPageSize);

  return (
    <div className="grid gap-4 min-w-0">
      <header className="ms-header-band">
        <div className="ms-header-inner">
          <div className="ms-title-row">
            <div className="min-w-0">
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
          </div>

          <div className="ms-tabs-row">
            <div className="ms-tabs" role="tablist" aria-label="Tampilan persediaan">
              <button
                type="button"
                role="tab"
                aria-selected={invTab === "batches"}
                className={`ms-tab${invTab === "batches" ? " active" : ""}`}
                onClick={() => setInvTab("batches")}
              >
                <span>{tracksExpiry ? "Urutan Batch FEFO" : "Batch Persediaan"}</span>
                <span className="ms-tab-count">{batches.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={invTab === "movements"}
                className={`ms-tab${invTab === "movements" ? " active" : ""}`}
                onClick={() => setInvTab("movements")}
              >
                <span>Mutasi Stok</span>
                <span className="ms-tab-count">{movements.length}</span>
              </button>
            </div>
          </div>
        </div>
      </header>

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

      {invTab === "batches" ? (
        <div className="grid gap-2">
          {!batches.length ? (
            <div className="ms-sheet p-8 text-center grid gap-1.5 justify-items-center">
              <p className="text-sm font-semibold m-0">Belum ada batch persediaan masuk.</p>
              <p className="text-xs text-[var(--text-muted)] m-0">
                Catat pembelian barang untuk membuat batch stok dan memantau tanggal kedaluwarsa.
              </p>
            </div>
          ) : (
            <>
              <div className="ms-sheet overflow-x-auto">
                <table className="ms-ledger">
                  <thead>
                    <tr>
                      <th>Produk</th>
                      <th className="w-28">Tgl Masuk</th>
                      <th className="w-28">Kedaluwarsa</th>
                      <th className="w-36">Status FEFO</th>
                      <th className="num w-32">Sisa / Awal</th>
                      <th className="num w-32">Nilai Batch</th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedBatches.map((b) => {
                      let pillClass = "neutral";
                      let pillText = "Tanpa tanggal";
                      let IconEl = Tag;
                      if (b.expiry_status === "expired") {
                        pillClass = "danger";
                        pillText = "Kedaluwarsa";
                        IconEl = ShieldAlert;
                      } else if (b.expiry_status === "expiring_soon") {
                        pillClass = "warn";
                        pillText = `H-${b.days_to_expiry} hari`;
                        IconEl = Clock;
                      } else if (b.expiry_status === "ok") {
                        pillClass = "ok";
                        pillText = "Aman";
                        IconEl = CheckCircle2;
                      }
                      return (
                        <tr key={b.batch_id}>
                          <td className="font-semibold text-[var(--text-primary)]">{b.offering_name}</td>
                          <td className="text-xs tabular-nums text-[var(--text-muted)]">{b.occurred_at.slice(0, 10)}</td>
                          <td className="text-xs tabular-nums text-[var(--text-muted)]">{b.expires_at ?? "—"}</td>
                          <td>
                            <span className={`status-pill ${pillClass} inline-flex items-center gap-1`}>
                              <IconEl size={12} aria-hidden />
                              <span>{pillText}</span>
                            </span>
                          </td>
                          <td className="num tabular-nums">
                            {b.qty_remaining} / {b.qty_initial} {b.unit}
                          </td>
                          <td className="num tabular-nums font-semibold">{idr(b.total_cost_idr)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <PaginationBar page={batchPage} totalItems={batches.length} pageSize={batchPageSize} onPageChange={setBatchPage} />
            </>
          )}
        </div>
      ) : (
        <div className="ms-sheet overflow-x-auto">
          {loadingReport || reportError || !report ? (
            <div className="p-4">
              <ReportStatusBox loading={loadingReport} error={reportError} onRetry={onRetryReport} />
            </div>
          ) : !movements.length ? (
            <div className="p-8 text-center">
              <p className="text-xs text-[var(--text-muted)] m-0">Belum ada mutasi stok pada tanggal laporan ini.</p>
            </div>
          ) : (
            <table className="ms-ledger">
              <thead>
                <tr>
                  <th className="w-36">Waktu</th>
                  <th>Produk</th>
                  <th className="w-32">Jenis Mutasi</th>
                  <th className="num w-32">Perubahan Qty</th>
                  <th className="num w-32">Nilai Biaya</th>
                </tr>
              </thead>
              <tbody>
                {movements.map((m) => (
                  <tr key={m.movement_id}>
                    <td className="text-xs tabular-nums text-[var(--text-muted)]">{formatDateTimeShort(m.occurred_at)}</td>
                    <td className="font-medium">{m.offering_name ?? m.offering_id}</td>
                    <td>
                      <span className={`status-pill ${m.movement_type === "purchase_in" ? "info" : "ok"}`}>
                        {m.movement_type === "purchase_in" ? "Stok Masuk" : "Stok Keluar"}
                      </span>
                    </td>
                    <td className="num tabular-nums">
                      {m.movement_type === "purchase_in" ? `+${m.qty_delta}` : `-${m.qty_delta}`} {m.unit ?? ""}
                    </td>
                    <td className="num tabular-nums font-semibold">{idr(m.total_cost_idr)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}

export function KeuanganSubmenuView({
  report,
  loadingReport,
  reportError,
  onRetryReport,
  rangeReport,
  loadingRange,
  rangeError,
  onRetryRange,
  rangeDays = 30,
  onRangeDaysChange,
}: {
  report?: DailyReport;
  loadingReport?: boolean;
  reportError?: string;
  onRetryReport?: () => void;
  rangeReport?: RangeReport;
  loadingRange?: boolean;
  rangeError?: string;
  onRetryRange?: () => void;
  rangeDays?: number;
  onRangeDaysChange?: (days: number) => void;
}) {
  const cashRows = report?.drill_down.cash_movements ?? [];
  const audits = report?.drill_down.audit_events ?? [];
  const [finTab, setFinTab] = useState<"ringkasan" | "ledger" | "laporan">("ringkasan");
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

  const periodOptions = [
    { label: "Harian", days: 1 },
    { label: "Mingguan", days: 7 },
    { label: "Bulanan", days: 30 },
    { label: "Tahunan", days: 365 },
  ];

  return (
    <div className="grid gap-4 min-w-0">
      <header className="ms-header-band">
        <div className="ms-header-inner">
          <div className="ms-title-row">
            <div>
              <h1 className="m-0">Keuangan &amp; Laporan Usaha</h1>
              <p className="text-sm text-[var(--text-muted)] m-0 mt-1 flex flex-wrap items-center gap-1.5">
                <span>Rekonsiliasi terpisah antara Omzet, Laba Kotor, Buku Besar Kas, dan Tren Usaha.</span>
                <HelpTip term="Arus kas" />
                <HelpTip term="Laba" />
              </p>
            </div>
            {onRangeDaysChange && finTab === "laporan" && (
              <div className="ms-seg" role="group" aria-label="Rentang grafik laporan">
                {periodOptions.map((opt) => (
                  <button
                    key={opt.days}
                    type="button"
                    aria-pressed={rangeDays === opt.days}
                    className={`ms-seg-btn${rangeDays === opt.days ? " active" : ""}`}
                    onClick={() => onRangeDaysChange(opt.days)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="ms-tabs-row">
            <div className="ms-tabs" role="tablist" aria-label="Bagian keuangan">
              <button
                type="button"
                role="tab"
                aria-selected={finTab === "ringkasan"}
                className={`ms-tab${finTab === "ringkasan" ? " active" : ""}`}
                onClick={() => setFinTab("ringkasan")}
              >
                Ringkasan Keuangan
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={finTab === "ledger"}
                className={`ms-tab${finTab === "ledger" ? " active" : ""}`}
                onClick={() => setFinTab("ledger")}
              >
                <span>Buku Besar</span>
                <span className="ms-tab-count">{cashRows.length}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={finTab === "laporan"}
                className={`ms-tab${finTab === "laporan" ? " active" : ""}`}
                onClick={() => setFinTab("laporan")}
              >
                Laporan Usaha
              </button>
            </div>
          </div>
        </div>
      </header>

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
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

      {finTab === "ringkasan" && (
        <div className="grid gap-4">
          <div className="bento-card bg-[var(--info-bg)] border-[var(--info-border)]">
            <p className="text-xs text-[var(--info-text)] m-0 leading-relaxed">
              <strong>Catatan Integritas Keuangan:</strong> Pembelian stok bernilai besar menghasilkan arus kas keluar negatif,
              tetapi belum menjadi rugi sampai barang tersebut terjual. Status pajak saat ini adalah{" "}
              <strong>Belum dinilai</strong> ({report?.tax_reason ?? "Perhitungan pajak belum dikonfigurasi"}).
            </p>
          </div>

          <section className="ms-sheet p-5 grid gap-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="m-0 text-sm font-bold">Rekonsiliasi Harian {report ? `(${report.period.date})` : ""}</h2>
              {onRetryReport && (
                <button type="button" className="ms-row-action-link" onClick={onRetryReport}>
                  Muat ulang
                </button>
              )}
            </div>
            {!report ? (
              <ReportStatusBox loading={loadingReport} error={reportError} onRetry={onRetryReport} />
            ) : (
              <div className="grid gap-1.5 text-xs max-w-2xl">
                <div className="flex justify-between py-1.5 border-b border-[var(--border)]">
                  <span className="text-[var(--text-secondary)]">Pendapatan (Omzet)</span>
                  <span className="font-semibold tabular-nums">{idr(report.revenue_idr)}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-[var(--border)]">
                  <span className="text-[var(--text-secondary)]">Harga Pokok Penjualan (HPP)</span>
                  <span className="font-semibold tabular-nums">{idr(report.cogs_idr)}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-[var(--border)]">
                  <span className="font-bold text-[var(--text-primary)]">Laba Kotor</span>
                  <span className="font-bold tabular-nums text-[var(--text-primary)]">{idr(report.gross_profit_idr)}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-[var(--border)]">
                  <span className="text-[var(--text-secondary)]">Penerimaan Kas</span>
                  <span className="font-semibold tabular-nums">{idr(report.cash_in_idr)}</span>
                </div>
                <div className="flex justify-between py-1.5 border-b border-[var(--border)]">
                  <span className="text-[var(--text-secondary)]">Pengeluaran Kas</span>
                  <span className="font-semibold tabular-nums">{idr(report.cash_out_idr)}</span>
                </div>
                <div className="flex justify-between py-1.5">
                  <span className="font-bold text-[var(--text-primary)]">Arus Kas Bersih</span>
                  <span className="font-bold tabular-nums text-[var(--text-primary)]">{idr(report.net_cash_flow_idr)}</span>
                </div>
              </div>
            )}
          </section>
        </div>
      )}

      {finTab === "ledger" && (
        <div className="grid gap-4">
          <div className="grid gap-3">
            {!report ? (
              <ReportStatusBox
                loading={loadingReport}
                error={reportError}
                onRetry={onRetryReport}
                unavailableMessage="Data buku besar belum tersedia karena laporan harian gagal dimuat."
              />
            ) : !cashRows.length ? (
              <div className="ms-sheet p-8 text-center">
                <p className="text-sm font-semibold m-0">Belum ada pergerakan kas pada tanggal ini.</p>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="ms-seg" role="tablist" aria-label="Filter arah kas">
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
                          className={`ms-seg-btn${cashFilter === k ? " active" : ""}`}
                          onClick={() => { setCashFilter(k as typeof cashFilter); setCashPage(1); }}
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                    <input
                      type="search"
                      placeholder="Cari sumber/referensi..."
                      aria-label="Cari pergerakan kas"
                      value={cashQuery}
                      onChange={(e) => { setCashQuery(e.target.value); setCashPage(1); }}
                      className="max-w-[200px] text-xs"
                    />
                  </div>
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

                <div className="ms-sheet overflow-x-auto">
                  <table className="ms-ledger">
                    <thead>
                      <tr>
                        <th className="w-36">Waktu</th>
                        <th className="w-28">Arah</th>
                        <th>Sumber &amp; Referensi</th>
                        <th className="num w-36">Nominal</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pagedCash.map((c) => (
                        <tr key={c.cash_id}>
                          <td className="text-xs tabular-nums text-[var(--text-muted)]">{formatDateTimeShort(c.occurred_at)}</td>
                          <td>
                            <span className={`status-pill ${c.direction === "in" ? "ok" : "warn"}`}>
                              {c.direction === "in" ? "Kas Masuk" : "Kas Keluar"}
                            </span>
                          </td>
                          <td className="text-xs">
                            {c.reference_type === "sale" ? "Penjualan" : c.reference_type === "transaction_reversal" ? "Pembalikan transaksi" : "Pembelian"} · <code>{c.reference_id}</code>
                          </td>
                          <td className="num font-semibold tabular-nums">
                            {c.direction === "in" ? "+" : "-"}
                            {idr(c.amount_idr)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <PaginationBar page={cashPage} totalItems={filteredCash.length} pageSize={cashPageSize} onPageChange={setCashPage} />
              </>
            )}
          </div>

          <section className="ms-sheet overflow-x-auto">
            <div className="px-4 py-3 border-b border-[var(--border)]">
              <h2 className="m-0 text-sm font-bold">Jejak Audit Terbaru</h2>
            </div>
            {loadingReport || reportError || !report ? (
              <div className="p-4">
                <ReportStatusBox loading={loadingReport} error={reportError} onRetry={onRetryReport} />
              </div>
            ) : !audits.length ? (
              <p className="p-4 m-0 text-xs text-[var(--text-muted)]">Belum ada jejak audit pada tanggal laporan ini.</p>
            ) : (
              <table className="ms-ledger">
                <thead>
                  <tr>
                    <th>Aksi</th>
                    <th>Entitas</th>
                    <th className="w-36">Waktu</th>
                  </tr>
                </thead>
                <tbody>
                  {audits.slice(0, 8).map((a, idx) => (
                    <tr key={a.audit_id ?? idx}>
                      <td className="text-xs font-medium">{a.action}</td>
                      <td className="text-xs"><code>{a.entity_id}</code></td>
                      <td className="text-xs tabular-nums text-[var(--text-muted)]">
                        {a.created_at ? formatDateTimeShort(a.created_at) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        </div>
      )}

      {finTab === "laporan" && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-stretch">
          <div className="min-w-0 lg:h-[300px]">
            <SalesTrendChart
              series={rangeReport?.series ?? []}
              loading={Boolean(loadingRange)}
              error={rangeError ?? ""}
              onRetry={onRetryRange ?? (() => onRetryReport?.())}
            />
          </div>
          <div className="min-w-0 lg:h-[300px]">
            <CashflowBarChart
              series={rangeReport?.series ?? []}
              loading={Boolean(loadingRange)}
              error={rangeError ?? ""}
              onRetry={onRetryRange ?? (() => onRetryReport?.())}
            />
          </div>
        </div>
      )}
    </div>
  );
}
