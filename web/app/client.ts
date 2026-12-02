export type Workspace = {
  workspace_id: string;
  name: string;
  timezone: string;
  business_type: string;
};

export type WorkspaceProfile = {
  workspace_id: string;
  sector: string;
  has_production: boolean;
  tracks_inventory: boolean;
  uses_raw_materials: boolean;
  tracks_expiry: boolean;
  updated_at: string | null;
};

export type Offering = {
  offering_id: string;
  workspace_id: string;
  name: string;
  description?: string;
  offering_type: "goods" | "service" | "hybrid";
  unit: string;
  unit_price_idr: number;
  unit_cost_idr: number | null;
  wa_unit_cost_idr?: number | null;
  service_cost_idr?: number | null;
  cost_status?: "known" | "unknown";
  cost_source?: string;
  cost_source_label?: string;
  margin_idr?: number | null;
  margin_pct?: number | null;
  qty_on_hand?: string | null;
  inventory_value_idr?: number | null;
  requires_stock_movement: boolean;
  is_archived?: boolean;
  status?: "active" | "archived";
};

export type DailyReport = {
  period: { date: string; timezone: string };
  revenue_idr: number;
  cogs_idr: number | null;
  cogs_status?: string;
  gross_profit_idr: number | null;
  gross_profit_status?: string;
  cash_in_idr: number;
  cash_out_idr: number;
  net_cash_flow_idr: number;
  ending_inventory: {
    total_qty?: string;
    total_value_idr: number;
    items: { offering_id: string; name: string; unit: string; qty_remaining: string; value_idr: number }[];
  };
  drill_down: {
    purchases: {
      purchase_id: string;
      offering_id?: string;
      offering_name?: string;
      unit?: string;
      qty?: string;
      total_cost_idr: number;
      occurred_at?: string;
    }[];
    sales: {
      sale_id: string;
      total_revenue_idr: number;
      total_cogs_idr?: number | null;
      cogs_status?: string;
      occurred_at?: string;
      lines?: { offering_id: string; offering_name?: string; unit?: string; qty: string; revenue_idr: number }[];
    }[];
    stock_movements?: {
      movement_id: string;
      offering_name?: string;
      unit?: string;
      movement_type: string;
      qty_delta: string;
      total_cost_idr: number | null;
      occurred_at: string;
    }[];
    cash_movements?: {
      cash_id: string;
      direction: "in" | "out";
      amount_idr: number;
      reference_type: string;
      reference_id: string;
      occurred_at: string;
    }[];
    audit_events?: {
      event_id: string;
      action: string;
      entity_type: string;
      entity_id: string;
      created_at: string;
    }[];
  };
};

export type RangeSeriesPoint = {
  date: string;
  label: string;
  revenue_idr: number;
  cogs_idr: number | null;
  gross_profit_idr: number | null;
  cash_in_idr: number;
  cash_out_idr: number;
  net_cash_flow_idr: number;
};

export type RangeReport = {
  workspace_id: string;
  period: { start_date: string; end_date: string; days: number; timezone: string };
  revenue_idr: number;
  cogs_idr: number | null;
  gross_profit_idr: number | null;
  margin_pct: number | null;
  cash_in_idr: number;
  cash_out_idr: number;
  net_cash_flow_idr: number;
  ending_inventory_value_idr: number;
  previous_period: {
    revenue_idr: number;
    gross_profit_idr: number | null;
    margin_pct: number | null;
    net_cash_flow_idr: number;
  };
  daily_series: RangeSeriesPoint[];
  top_offerings: {
    offering_id: string;
    name: string;
    unit: string;
    offering_type: string;
    qty_sold: string;
    revenue_idr: number;
  }[];
  recent_transactions: {
    tx_id: string;
    kind: "sale" | "purchase";
    amount_idr: number;
    occurred_at: string;
    summary: string | null;
  }[];
  inventory_health: {
    offering_id: string;
    name: string;
    unit: string;
    qty_remaining: string;
    min_stock_alert: string;
    value_idr: number;
    earliest_expiry: string | null;
    status: "aman" | "menipis" | "hampir_habis" | "habis" | "hampir_kedaluwarsa" | "kedaluwarsa";
  }[];
};

export type PurchaseRecord = {
  purchase_id: string;
  offering_id: string;
  offering_name: string | null;
  unit: string | null;
  qty: string;
  total_cost_idr: number;
  occurred_at: string;
  batch_id: string | null;
  qty_remaining: string | null;
  expiry_date: string | null;
  batch_code: string | null;
};

export type SaleRecord = {
  sale_id: string;
  total_revenue_idr: number;
  total_cogs_idr: number | null;
  cogs_status: "assessed" | "open";
  tax_status: string;
  tax_reason: string;
  occurred_at: string;
  lines: {
    line_id: string;
    offering_id: string;
    offering_name: string | null;
    unit: string | null;
    offering_type: string;
    qty: string;
    revenue_idr: number;
    cogs_idr: number | null;
  }[];
};

export type BatchItem = {
  batch_id: string;
  offering_id: string;
  offering_name: string;
  unit: string;
  qty_initial: string;
  qty_remaining: string;
  total_cost_idr: number;
  occurred_at: string;
  expiry_date: string | null;
  batch_code: string;
  min_stock_alert: string;
};

export type StockMovementItem = {
  movement_id: string;
  offering_id: string;
  offering_name: string | null;
  unit: string | null;
  movement_type: "purchase_in" | "sale_out";
  qty_delta: string;
  unit_cost_idr: string | null;
  total_cost_idr: number | null;
  reference_type: string;
  reference_id: string;
  occurred_at: string;
};

export type PricingDecision = {
  decision_id: string;
  previous_price_idr: number;
  new_price_idr: number;
  unit_cost_idr: number | null;
  margin_idr: number | null;
  margin_pct: number | null;
  strategy_notes: string;
  created_at: string;
};

export type SimulationResult = {
  offering_id: string | null;
  offering_name: string | null;
  selling_price_idr: number;
  discount_percent: string;
  net_price_idr: number;
  unit_cost_idr: number | null;
  cost_status: string;
  gross_delta_idr: number | null;
  margin_percent: string | null;
  markup_percent: string | null;
  margin_status: string;
  simulation_note: string;
};

export type BenchmarkSnapshot = {
  snapshot_id: string;
  source_kind: string;
  is_synthetic: boolean;
  is_historical?: boolean;
  source_name: string;
  source_url: string | null;
  observed_at: string;
  location_market: string;
  commodity_name: string;
  unit: string;
  quantity: string;
  observed_price_idr: number;
  evidence_note: string;
};

export type BenchmarkResult = {
  offering_name: string;
  offering_unit: string;
  offering_unit_price_idr: number;
  normalized_benchmark_price_idr: number;
  price_delta_idr: number;
  price_delta_percent: string | null;
  benchmark_note: string;
};

export type CreativeAsset = {
  asset_id: string;
  title: string;
  asset_source: string;
  asset_license: string;
  license_status: string;
  attribution_text: string;
};

export type PosterDraft = {
  draft_id: string;
  offering_id: string | null;
  title: string;
  headline: string;
  caption: string;
  cta_text: string;
  price_label: string;
  asset_id: string;
  version: number;
  status: string;
  updated_at: string;
};

export type CatalogState = {
  workspace_id: string;
  active_version: { version_id: string; public_token: string; selection_ids?: string[] } | null;
  draft_version: { version_id: string; selection_ids?: string[] } | null;
  public_url?: string | null;
};

export type SocialCampaign = {
  campaign_id: string;
  workspace_id: string;
  offering_id: string | null;
  offering_name?: string | null;
  title: string;
  channel: "instagram" | "tiktok" | "whatsapp" | "facebook";
  goal: string;
  caption: string;
  aspect_ratio: string;
  status: string;
  created_at: string;
};

export type AIReviewItem = {
  workspace_id: string;
  read_only: boolean;
  ledger_unchanged: boolean;
  status: "succeeded" | "fallback";
  provider_mode: "live_provider" | "deterministic_fallback" | "stub_test";
  fallback_reason: string | null;
  config_status: {
    configured: boolean;
    provider: string | null;
    model: string | null;
  };
  snapshot: {
    snapshot_id: string;
    period: { date: string; timezone: string };
    metrics: {
      revenue_idr: number;
      cogs_idr: number | null;
      cogs_status: string;
      gross_profit_idr: number | null;
      gross_profit_status: string;
      cash_in_idr: number;
      cash_out_idr: number;
      net_cash_flow_idr: number;
      ending_inventory_value_idr: number;
      sales_count: number;
      purchases_count: number;
    };
    source_ids: string[];
  };
  review: {
    summary: string;
    highlights: string[];
    missing_data: string[];
    citations: {
      snapshot_id: string;
      period_date: string;
      source_ids: string[];
    };
  };
};

export class ApiError extends Error {
  readonly code: string;
  readonly fieldErrors: Record<string, string>;

  constructor(
    readonly status: number,
    message: string,
    code = "api_error",
    fieldErrors: Record<string, string> = {},
  ) {
    super(message);
    this.code = code;
    this.fieldErrors = fieldErrors;
  }
}

export function formatUnifiedError(failure: unknown, fallback = "Terjadi kesalahan. Silakan coba lagi."): string {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return "Perangkat sedang offline. Periksa koneksi internet Anda, lalu coba ulang dengan data yang sama.";
  }
  if (failure instanceof ApiError) {
    if (failure.status === 400) return failure.message || "Permintaan tidak valid (400).";
    if (failure.status === 401) return failure.message || "Sesi berakhir (401). Silakan masuk kembali.";
    if (failure.status === 403) return failure.message || "Akses ditolak untuk peran ini (403).";
    if (failure.status === 404) return failure.message || "Data atau ruang kerja tidak ditemukan (404).";
    if (failure.status === 409) return failure.message || "Konflik data atau stok tidak mencukupi (409).";
    if (failure.status === 422) return failure.message || "Periksa kembali isian formulir Anda (422).";
    if (failure.status === 429) return failure.message || "Terlalu banyak percobaan (429). Tunggu sebentar.";
    if (failure.status >= 500 && failure.status <= 504) {
      return failure.message || `Layanan server sedang sibuk atau tidak merespons (${failure.status}). Data Anda tetap aman — coba ulangi.`;
    }
    return failure.message || fallback;
  }
  if (failure instanceof DOMException && failure.name === "AbortError") {
    return "Permintaan melebihi batas waktu (timeout). Periksa koneksi lalu coba kembali.";
  }
  if (failure instanceof TypeError) {
    return "Koneksi terputus. Coba kembali dengan data yang sama.";
  }
  return fallback;
}

export async function api<T>(
  path: string,
  token = "",
  body?: object,
  key?: string,
  method = body ? "POST" : "GET",
  extraHeaders?: Record<string, string>,
): Promise<T> {
  const headers = new Headers(extraHeaders);
  if (token && token !== "__cookie__") headers.set("Authorization", `Bearer ${token}`);
  if (key) headers.set("Idempotency-Key", key);
  if (body) headers.set("Content-Type", "application/json");

  let response: Response;
  try {
    response = await fetch(`/api/${path}`, {
      method,
      headers,
      cache: "no-store",
      credentials: "same-origin",
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    if (typeof navigator !== "undefined" && !navigator.onLine) {
      throw new ApiError(0, "Perangkat sedang offline. Periksa koneksi internet Anda.", "offline");
    }
    throw err;
  }

  let data: {
    code?: string;
    message?: string;
    field_errors?: Record<string, string>;
  } = {};
  try {
    data = await response.json();
  } catch {
    if (!response.ok) {
      throw new ApiError(response.status, `Server mengembalikan status ${response.status}.`, `http_${response.status}`);
    }
  }

  if (!response.ok) {
    const fieldErrors = data.field_errors ?? {};
    const details = Object.values(fieldErrors).join(" ");
    const baseMsg = data.message ?? `Kesalahan HTTP ${response.status}.`;
    throw new ApiError(
      response.status,
      [baseMsg, details].filter(Boolean).join(" "),
      data.code ?? `http_${response.status}`,
      fieldErrors,
    );
  }
  return data as T;
}

const currencyFmt = new Intl.NumberFormat("id-ID", {
  style: "currency",
  currency: "IDR",
  maximumFractionDigits: 0,
});

export const idr = (value: number | null | undefined): string => {
  if (value === null || value === undefined || Number.isNaN(value)) return "Belum dinilai";
  return currencyFmt.format(value);
};

export const formatQty = (value: string | number | null | undefined): string => {
  if (value === null || value === undefined) return "0";
  const n = Number(value);
  return Number.isFinite(n) ? n.toLocaleString("id-ID") : String(value);
};

export const formatShortDateTime = (iso: string | undefined, tz = "Asia/Jakarta"): string => {
  if (!iso) return "—";
  try {
    return new Intl.DateTimeFormat("id-ID", {
      timeZone: tz,
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso.slice(0, 16).replace("T", " ");
  }
};
