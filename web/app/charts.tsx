"use client";

import { useState } from "react";
import { BarChart3, TrendingUp } from "lucide-react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { RangeSeriesPoint } from "./client";

const idrCompact = (val: number) => {
  if (Math.abs(val) >= 1_000_000) return `${(val / 1_000_000).toFixed(1).replace(".0", "")} jt`;
  if (Math.abs(val) >= 1_000) return `${Math.round(val / 1_000)} rb`;
  return String(val);
};

const idrFull = (val: number) =>
  new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(val);

const shortDate = (iso: string) => {
  const [, m, d] = iso.split("-");
  const months = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
  return `${Number(d)} ${months[Number(m) - 1] ?? m}`;
};

export function MiniSparkline({
  values,
  tone = "brand",
}: {
  values: number[];
  tone?: "brand" | "teal" | "danger" | "warning";
}) {
  if (values.length < 2) return null;
  const safe = values;
  const min = Math.min(...safe);
  const max = Math.max(...safe);
  const span = max - min || 1;
  const w = 72;
  const h = 26;
  const pts = safe.map((v, i) => {
    const x = (i / (safe.length - 1)) * (w - 4) + 2;
    const y = h - 4 - ((v - min) / span) * (h - 8);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const strokeMap = {
    brand: "var(--chart-1)",
    teal: "var(--chart-2)",
    danger: "var(--chart-3)",
    warning: "var(--chart-4)",
  };
  const stroke = strokeMap[tone];
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" className="shrink-0 overflow-visible">
      <polyline
        fill="none"
        stroke={stroke}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={pts.join(" ")}
      />
    </svg>
  );
}

export function SalesTrendChart({
  series,
  loading,
  error,
  onRetry,
  onEmptyAction,
}: {
  series: RangeSeriesPoint[];
  loading: boolean;
  error: string;
  onRetry: () => void;
  onEmptyAction?: () => void;
}) {
  const [metric, setMetric] = useState<"revenue" | "gross_profit">("revenue");

  if (loading) {
    return (
      <div className="bento-card chart-card h-full flex flex-col" aria-busy="true">
        <div className="skeleton skeleton-title w-40 mb-3" />
        <div className="skeleton flex-1 w-full rounded-xl" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="bento-card chart-card h-full flex flex-col">
        <div className="chart-header">
          <div>
            <h3 className="chart-title"><BarChart3 size={17} aria-hidden />Tren Penjualan</h3>
            <p className="chart-subtitle">Data aktual periode berjalan</p>
          </div>
        </div>
        <div className="state-box error flex-1" role="alert">
          <p>{error}</p>
          <button type="button" className="btn-secondary" onClick={onRetry}>Muat ulang grafik</button>
        </div>
      </div>
    );
  }

  const chartData = series.map((p) => ({
    ...p,
    label: shortDate(p.date),
    value: metric === "revenue" ? p.revenue_idr : p.gross_profit_idr,
  }));
  const hasAny = series.some((point) => point.sales_count > 0 || point.revenue_idr !== 0);
  const hasMissingProfit = metric === "gross_profit" && series.some((point) => point.gross_profit_idr === null);

  return (
    <div className="bento-card chart-card">
      <div className="chart-header">
        <div>
          <h3 className="chart-title">
            <BarChart3 size={17} className="text-[var(--brand)]" aria-hidden />
            Tren Penjualan
          </h3>
          <p className="chart-subtitle">
            {metric === "revenue" ? "Omzet harian" : "Laba kotor harian"} dalam {series.length} hari terakhir
          </p>
        </div>
        <div className="segmented-toggle" role="tablist" aria-label="Metrik tren penjualan">
          <button
            type="button"
            role="tab"
            aria-selected={metric === "revenue"}
            className={`seg-btn ${metric === "revenue" ? "active" : ""}`}
            onClick={() => setMetric("revenue")}
          >
            Omzet
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={metric === "gross_profit"}
            className={`seg-btn ${metric === "gross_profit" ? "active" : ""}`}
            onClick={() => setMetric("gross_profit")}
          >
            Laba Kotor
          </button>
        </div>
      </div>

      {hasMissingProfit && <p role="status" className="text-xs text-[var(--text-muted)]">Sebagian laba kotor belum tersedia karena HPP belum diketahui.</p>}
      {!hasAny ? (
        <div className="chart-empty">
          <p className="text-sm font-semibold text-[var(--text-primary)]">Belum ada data penjualan pada periode ini</p>
          <p className="text-xs text-[var(--text-muted)] mt-1">Catat penjualan pertama untuk melihat tren omzet &amp; laba harian.</p>
          {onEmptyAction ? (
            <button type="button" className="btn-primary mt-3" onClick={onEmptyAction}>
              + Catat Penjualan
            </button>
          ) : null}
        </div>
      ) : (
        <div className="w-full h-52 min-w-0 overflow-hidden">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartData} margin={{ top: 12, right: 12, left: -12, bottom: 0 }}>
              <defs>
                <linearGradient id="msSalesTrendFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--chart-1)" stopOpacity={0.22} />
                  <stop offset="100%" stopColor="var(--chart-1)" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--chart-grid)" />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 11, fill: "var(--chart-axis)" }}
                axisLine={false}
                tickLine={false}
                minTickGap={16}
              />
              <YAxis
                tickFormatter={idrCompact}
                tick={{ fontSize: 11, fill: "var(--chart-axis)" }}
                axisLine={false}
                tickLine={false}
                width={52}
              />
              <Tooltip
                formatter={(val) => [val == null ? "Belum tersedia" : idrFull(Number(val)), metric === "revenue" ? "Omzet" : "Laba Kotor"]}
                contentStyle={{
                  backgroundColor: "var(--tooltip-bg)",
                  borderColor: "var(--border)",
                  borderRadius: "10px",
                  fontSize: "12px",
                  color: "var(--tooltip-fg)",
                }}
              />
              <Area
                type="monotone"
                dataKey="value"
                stroke="var(--chart-1)"
                strokeWidth={2.5}
                fill="url(#msSalesTrendFill)"
                dot={{ r: 3.5, fill: "var(--surface)", stroke: "var(--chart-1)", strokeWidth: 2 }}
                activeDot={{ r: 5, fill: "var(--chart-1)", stroke: "var(--surface)", strokeWidth: 2 }}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      )}
    </div>
  );
}

export function CashflowBarChart({
  series,
  loading,
  error,
  onRetry,
}: {
  series: RangeSeriesPoint[];
  loading: boolean;
  error: string;
  onRetry: () => void;
}) {
  if (loading) {
    return (
      <div className="bento-card chart-card" aria-busy="true">
        <div className="skeleton skeleton-title w-48 mb-3" />
        <div className="skeleton h-44 w-full rounded-xl" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="bento-card chart-card">
        <div className="chart-header">
          <div>
            <h3 className="chart-title"><TrendingUp size={17} aria-hidden />Pemasukan &amp; Pengeluaran</h3>
            <p className="chart-subtitle">Arus kas operasional</p>
          </div>
        </div>
        <div className="state-box error" role="alert">
          <p>{error}</p>
          <button type="button" className="btn-secondary" onClick={onRetry}>Muat ulang grafik</button>
        </div>
      </div>
    );
  }

  const chartData = series.map((p) => ({
    ...p,
    label: shortDate(p.date),
  }));
  const hasAny = chartData.some((p) => p.cash_in_idr > 0 || p.cash_out_idr > 0);

  return (
    <div className="bento-card chart-card">
      <div className="chart-header">
        <div>
          <h3 className="chart-title">
            <TrendingUp size={17} className="text-[var(--teal-accent)]" aria-hidden />
            Pemasukan &amp; Pengeluaran
          </h3>
          <p className="chart-subtitle">Perbandingan kas masuk vs kas keluar</p>
        </div>
        <div className="flex items-center gap-3 shrink-0 text-xs text-[var(--text-secondary)] whitespace-nowrap">
          <span className="inline-flex items-center gap-1.5">
            <i className="w-2.5 h-2.5 rounded-full inline-block" style={{ background: "var(--teal-accent)" }} />
            Kas Masuk
          </span>
          <span className="inline-flex items-center gap-1.5">
            <i className="w-2.5 h-2.5 rounded-full inline-block" style={{ background: "var(--cash-out-bar)" }} />
            Kas Keluar
          </span>
        </div>
      </div>

      <div className="w-full h-52 min-w-0 overflow-hidden">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={chartData} margin={{ top: 12, right: 12, left: -12, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--chart-grid)" />
            <XAxis
              dataKey="label"
              tick={{ fontSize: 11, fill: "var(--chart-axis)" }}
              axisLine={false}
              tickLine={false}
              minTickGap={16}
            />
            <YAxis
              domain={hasAny ? [0, "auto"] : [0, 1000]}
              tickFormatter={idrCompact}
              tick={{ fontSize: 11, fill: "var(--chart-axis)" }}
              axisLine={false}
              tickLine={false}
              width={52}
            />
            <Tooltip
              formatter={(val, name) => [
                idrFull(Number(val ?? 0)),
                name === "cash_in_idr" ? "Kas Masuk" : "Kas Keluar",
              ]}
              contentStyle={{
                backgroundColor: "var(--tooltip-bg)",
                borderColor: "var(--border)",
                borderRadius: "10px",
                fontSize: "12px",
                color: "var(--tooltip-fg)",
              }}
            />
            <Bar dataKey="cash_in_idr" fill="var(--chart-2)" radius={[4, 4, 0, 0]} maxBarSize={16} />
            <Bar dataKey="cash_out_idr" fill="var(--chart-3)" radius={[4, 4, 0, 0]} maxBarSize={16} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
