export type Workspace = {
  workspace_id: string;
  name: string;
  timezone: string;
  business_type: string;
  currency?: string;
  is_demo?: boolean;
};

export type WorkspaceProfile = {
  workspace_id: string;
  sector: string;
  business_model: "goods" | "service" | "hybrid";
  has_production: boolean;
  has_inventory: boolean;
  has_raw_materials: boolean;
  has_expiry: boolean;
  updated_at: string | null;
};

export type Offering = {
  offering_id: string;
  name: string;
  description?: string;
  offering_type: "goods" | "service" | "hybrid";
  unit: string;
  unit_price_idr: number;
  unit_cost_idr: number | null;
  service_cost_idr?: number | null;
  wa_unit_cost_idr?: number | null;
  qty_on_hand?: string | null;
  inventory_value_idr?: number | null;
  margin_idr?: number | null;
  margin_pct?: number | null;
  cost_status?: "known" | "unknown";
  cost_source_label?: string;
  requires_stock_movement: boolean;
  is_archived?: boolean;
  status?: "active" | "archived";
};

export type InventoryBatch = {
  batch_id: string;
  offering_id: string;
  offering_name: string;
  unit: string;
  purchase_id: string;
  qty_initial: string;
  qty_remaining: string;
  total_cost_idr: number;
  occurred_at: string;
  expires_at: string | null;
  days_to_expiry: number | null;
  expiry_status: "expired" | "expiring_soon" | "ok" | "no_expiry";
};

export type DailyReport = {
  period: { date: string; timezone: string; start_utc?: string; end_utc?: string };
  policy_version?: string;
  tax_status?: string;
  tax_reason?: string;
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
      offering_id: string;
      offering_name?: string;
      unit?: string;
      qty: string;
      total_cost_idr: number;
      occurred_at: string;
    }[];
    sales: {
      sale_id: string;
      total_revenue_idr: number;
      total_cogs_idr: number | null;
      cogs_status?: string;
      occurred_at: string;
      lines?: { offering_id: string; offering_name?: string; unit?: string; qty: string; revenue_idr: number; cogs_idr: number | null }[];
    }[];
    stock_movements?: {
      movement_id: string;
      offering_id: string;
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
      audit_id?: string;
      actor_id?: string;
      action?: string;
      entity_type?: string;
      entity_id?: string;
      created_at?: string;
    }[];
  };
};

export type RangeSeriesPoint = {
  date: string;
  revenue_idr: number;
  cogs_idr: number | null;
  gross_profit_idr: number | null;
  cash_in_idr: number;
  cash_out_idr: number;
  net_cash_flow_idr: number;
  sales_count: number;
  purchases_count: number;
};

export type RangeReport = {
  end_date: string;
  days: number;
  series: RangeSeriesPoint[];
  top_offerings: { offering_id: string; name: string; unit: string; qty_sold: number; revenue_idr: number }[];
  recent_transactions: { id: string; kind: "sale" | "purchase"; occurred_at: string; description: string; amount_idr: number }[];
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
  constructor(
    readonly status: number,
    message: string,
    readonly code: string = "api_error",
    readonly fieldErrors: Record<string, string> = {},
    readonly retryAfterSeconds: number | null = null,
    readonly referenceId?: string,
  ) {
    super(message);
  }
}

export function formatUserError(err: unknown, fallback = "Terjadi kendala saat memproses permintaan."): string {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return "Perangkat sedang offline. Periksa koneksi internet Anda lalu coba lagi.";
  }
  if (err instanceof ApiError) {
    if (err.message && !/^(internal server error|bad gateway|service unavailable|gateway timeout|too many requests|unauthorized|forbidden|not found)$/i.test(err.message.trim())) {
      return err.message;
    }
    switch (err.status) {
      case 400:
        return "Permintaan tidak valid (400). Periksa kembali data yang dikirim.";
      case 401:
        return "Sesi berakhir atau tidak valid (401). Silakan masuk kembali.";
      case 403:
        return "Anda tidak memiliki izin untuk aksi ini (403).";
      case 404:
        return "Data atau ruang kerja tidak ditemukan (404).";
      case 405:
        return "Metode permintaan tidak didukung (405).";
      case 408:
        return "Permintaan habis waktu (408). Periksa koneksi atau status operasi.";
      case 409:
        return "Terjadi konflik data atau permintaan duplikat (409). Muat ulang sebelum mencoba kembali.";
      case 410:
        return "Token atau tautan sudah kedaluwarsa (410).";
      case 413:
        return "Ukuran file terlalu besar (413). Pilih file yang lebih kecil.";
      case 415:
        return "Format file atau media tidak didukung (415).";
      case 422:
        return "Beberapa isian belum memenuhi validasi (422). Periksa kembali kolom yang ditandai.";
      case 429:
        return err.retryAfterSeconds
          ? `Terlalu banyak permintaan (429). Tunggu ${err.retryAfterSeconds} detik sebelum mencoba lagi.`
          : "Terlalu banyak percobaan (429). Tunggu beberapa menit sebelum mencoba lagi.";
      case 500:
        return "Kesalahan internal server (500). Coba lagi beberapa saat.";
      case 502:
        return "Layanan API tidak dapat dijangkau (502). Periksa server backend.";
      case 503:
        return err.retryAfterSeconds
          ? `Layanan sedang tidak tersedia (503). Tunggu ${err.retryAfterSeconds} detik sebelum mencoba lagi.`
          : "Layanan sedang tidak tersedia atau belum terkonfigurasi (503).";
      case 504:
        return "Server membutuhkan waktu terlalu lama untuk merespons (504). Periksa status transaksi sebelum mencoba ulang.";
      default:
        return `${fallback} (HTTP ${err.status})`;
    }
  }
  if (err instanceof TypeError || (err instanceof Error && /fetch|network|abort/i.test(err.message))) {
    return "Koneksi terputus. Pastikan jaringan stabil dan coba kembali dengan data yang sama.";
  }
  return err instanceof Error && err.message ? err.message : fallback;
}

export async function api<T>(
  path: string,
  token = "",
  body?: object,
  key?: string,
  method = body ? "POST" : "GET",
): Promise<T> {
  const headers = new Headers();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  if (key) headers.set("Idempotency-Key", key);
  if (body) headers.set("Content-Type", "application/json");
  const response = await fetch(`/api/${path}`, {
    method,
    headers,
    credentials: "same-origin",
    cache: "no-store",
    body: body ? JSON.stringify(body) : undefined,
  });
  const retryAfterHeader = response.headers.get("Retry-After");
  const parsedRetryAfter = retryAfterHeader && /^\d+$/.test(retryAfterHeader.trim()) ? Number(retryAfterHeader.trim()) : null;
  const referenceId = response.headers.get("X-Request-Id") ?? response.headers.get("X-Reference-Id") ?? undefined;
  let data: { code?: string; message?: string; field_errors?: Record<string, string> } = {};
  try {
    data = await response.json();
  } catch {
    if (!response.ok) {
      throw new ApiError(
        response.status,
        formatUserError(new ApiError(response.status, "")),
        "http_error",
        {},
        parsedRetryAfter,
        referenceId,
      );
    }
  }
  if (!response.ok) {
    const fieldErrors = data.field_errors ?? {};
    const details = Object.values(fieldErrors).join(" ");
    const msg = [data.message, details].filter(Boolean).join(" ") || formatUserError(new ApiError(response.status, ""));
    throw new ApiError(response.status, msg, data.code ?? "api_error", fieldErrors, parsedRetryAfter, referenceId);
  }
  return data as T;
}
