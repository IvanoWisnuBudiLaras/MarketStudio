"use client";

import { useState } from "react";
import { BarChart3, TrendingUp } from "lucide-react";
import { idr, type RangeSeriesPoint } from "../client";

function compactIdr(val: number): string {
  const abs = Math.abs(val);
  const sign = val < 0 ? "-" : "";
  if (abs >= 1_000_000_000) return `${sign}${(abs / 1_000_000_000).toFixed(1).replace(".", ",")} M`;
  if (abs >= 1_000_000) return `${sign}${(abs / 1_000_000).toFixed(1).replace(".", ",")} jt`;
  if (abs >= 1_000) return `${sign}${Math.round(abs / 1_000)} rb`;
  return `${sign}${abs}`;
}

export function SparklineChart({
  values,
  color = "var(--accent)",
  label,
}: {
  values: number[];
  color?: string;
  label: string;
}) {
  const pts = values.length >= 2 ? values : [0, 0];
  const min = Math.min(...pts, 0);
  const max = Math.max(...pts, 1);
  const span = max - min || 1;
  const w = 72;
  const h = 28;
  const coords = pts.map((v, i) => {
    const x = (i / (pts.length - 1)) * (w - 4) + 2;
    const y = h - 3 - ((v - min) / span) * (h - 6);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const areaPath = `M 2,${h} L ${coords.join(" L ")} L ${w - 2},${h} Z`;
  const linePath = `M ${coords.join(" L ")}`;
  const gradId = `spark-${label.replace(/\W+/g, "")}`;

  return (
    <svg
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2={h} gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={color} stopOpacity="0.22" />
          <stop offset="100%" stopColor={color} stopOpacity="0.02" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#${gradId})`} />
      <path d={linePath} stroke={color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function SalesTrendChart({
  series,
  loading,
  error,
  onRetry,
  onAction,
}: {
  series: RangeSeriesPoint[];
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
  onAction?: () => void;
}) {
  const [metric, setMetric] = useState<"revenue" | "profit">("revenue");
  const [activeIdx, setActiveIdx] = useState<number | null>(null);

  const hasData = series.some((d) =>
    metric === "revenue" ? d.revenue_idr > 0 : (d.gross_profit_idr ?? 0) !== 0,
  );

  const values = series.map((d) =>
    metric === "revenue" ? d.revenue_idr : (d.gross_profit_idr ?? 0),
  );
  const maxVal = Math.max(...values, 1);
  const minVal = Math.min(...values, 0);
  const span = maxVal - minVal || 1;

  const w = 520;
  const h = 210;
  const padL = 56;
  const padR = 18;
  const padT = 18;
  const padB = 30;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;

  const points = series.map((d, i) => {
    const val = metric === "revenue" ? d.revenue_idr : (d.gross_profit_idr ?? 0);
    const x = series.length > 1 ? padL + (i / (series.length - 1)) * plotW : padL + plotW / 2;
    const y = padT + plotH - ((val - minVal) / span) * plotH;
    return { x, y, val, item: d };
  });

  const hovered = activeIdx !== null ? points[activeIdx] : points[points.length - 1];
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => ({
    y: padT + plotH - t * plotH,
    value: Math.round(minVal + t * span),
  }));

  const labelStep = series.length > 14 ? Math.ceil(series.length / 7) : series.length > 7 ? 2 : 1;

  return (
    <section className="bento-card flex flex-col justify-between" aria-label="Tren Penjualan">
      <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
        <div className="flex items-start gap-2.5">
          <div className="bento-icon-badge" aria-hidden="true">
            <BarChart3 size={17} />
          </div>
          <div>
            <h3 className="bento-card-title">Tren Penjualan</h3>
            <p className="bento-card-subtitle">
              {metric === "revenue" ? "Omzet harian berdasarkan transaksi aktual" : "Laba kotor harian (Omzet − HPP)"}
            </p>
          </div>
        </div>
        <div className="segmented-control" role="tablist" aria-label="Pilih metrik tren penjualan">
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
            aria-selected={metric === "profit"}
            className={`seg-btn ${metric === "profit" ? "active" : ""}`}
            onClick={() => setMetric("profit")}
          >
            Laba Kotor
          </button>
        </div>
      </div>

      {loading ? (
        <div className="skeleton-chart" aria-busy="true" aria-label="Memuat grafik tren penjualan" />
      ) : error ? (
        <div className="chart-empty-state" role="alert">
          <p className="text-sm text-[var(--sem-negative)] mb-2">{error}</p>
          {onRetry && (
            <button type="button" className="btn-secondary btn-sm" onClick={onRetry}>
              Coba Lagi
            </button>
          )}
        </div>
      ) : !hasData ? (
        <div className="chart-empty-state">
          <p className="text-sm font-medium text-[var(--text)] mb-1">Belum ada data penjualan pada periode ini</p>
          <p className="text-xs text-[var(--muted)] mb-3">
            Grafik tren otomatis terisi saat Anda mencatat transaksi penjualan.
          </p>
          {onAction && (
            <button type="button" className="btn-primary btn-sm" onClick={onAction}>
              Catat Penjualan Pertama
            </button>
          )}
        </div>
      ) : (
        <div className="relative w-full">
          {hovered && (
            <div className="chart-floating-readout tabular-nums">
              <span className="text-[11px] text-[var(--muted)]">{hovered.item.label}</span>
              <strong className="text-[13px] text-[var(--text)]">
                {metric === "profit" && hovered.item.gross_profit_idr === null
                  ? "Belum dinilai"
                  : idr(hovered.val)}
              </strong>
            </div>
          )}
          <svg
            viewBox={`0 0 ${w} ${h}`}
            className="w-full h-auto overflow-visible"
            role="img"
            aria-label={`Grafik ${metric === "revenue" ? "Omzet" : "Laba Kotor"} harian`}
          >
            <defs>
              <linearGradient id="salesTrendAreaGrad" x1="0" y1="0" x2="0" y2={h} gradientUnits="userSpaceOnUse">
                <stop offset="0%" stopColor="var(--chart-primary)" stopOpacity="0.26" />
                <stop offset="100%" stopColor="var(--chart-primary)" stopOpacity="0.02" />
              </linearGradient>
            </defs>
            {yTicks.map((tick, idx) => (
              <g key={idx}>
                <line
                  x1={padL}
                  y1={tick.y}
                  x2={w - padR}
                  y2={tick.y}
                  stroke="var(--border)"
                  strokeDasharray="3 3"
                  strokeWidth="1"
                />
                <text
                  x={padL - 8}
                  y={tick.y + 4}
                  textAnchor="end"
                  fontSize="10.5"
                  fill="var(--muted)"
                  className="tabular-nums"
                >
                  {compactIdr(tick.value)}
                </text>
              </g>
            ))}

            {points.length > 1 && (
              <>
                <path
                  d={`M ${points[0].x},${padT + plotH} L ${points.map((p) => `${p.x},${p.y}`).join(" L ")} L ${points[points.length - 1].x},${padT + plotH} Z`}
                  fill="url(#salesTrendAreaGrad)"
                />
                <path
                  d={`M ${points.map((p) => `${p.x},${p.y}`).join(" L ")}`}
                  fill="none"
                  stroke="var(--chart-primary)"
                  strokeWidth="2.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </>
            )}

            {points.map((p, idx) => {
              const isSelected = activeIdx === idx || (activeIdx === null && idx === points.length - 1);
              return (
                <g key={p.item.date}>
                  <circle
                    cx={p.x}
                    cy={p.y}
                    r={isSelected ? 5 : 3.5}
                    fill="var(--surface)"
                    stroke="var(--chart-primary)"
                    strokeWidth={isSelected ? 2.5 : 2}
                    className="cursor-pointer"
                    tabIndex={0}
                    aria-label={`${p.item.label}: ${idr(p.val)}`}
                    onMouseEnter={() => setActiveIdx(idx)}
                    onFocus={() => setActiveIdx(idx)}
                  />
                  {idx % labelStep === 0 && (
                    <text
                      x={p.x}
                      y={h - 6}
                      textAnchor="middle"
                      fontSize="10.5"
                      fill="var(--muted)"
                      className="tabular-nums"
                    >
                      {p.item.label}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </div>
      )}
    </section>
  );
}

export function CashflowBarChart({
  series,
  loading,
  error,
  onRetry,
}: {
  series: RangeSeriesPoint[];
  loading?: boolean;
  error?: string;
  onRetry?: () => void;
}) {
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const hasData = series.some((d) => d.cash_in_idr > 0 || d.cash_out_idr > 0);
  const maxVal = Math.max(...series.flatMap((d) => [d.cash_in_idr, d.cash_out_idr]), 1);

  const w = 520;
  const h = 210;
  const padL = 56;
  const padR = 14;
  const padT = 18;
  const padB = 30;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const groupW = series.length > 0 ? plotW / series.length : plotW;
  const barW = Math.min(16, Math.max(5, groupW * 0.28));

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => ({
    y: padT + plotH - t * plotH,
    value: Math.round(t * maxVal),
  }));
  const hovered = activeIdx !== null ? series[activeIdx] : null;
  const labelStep = series.length > 14 ? Math.ceil(series.length / 7) : series.length > 7 ? 2 : 1;

  return (
    <section className="bento-card flex flex-col justify-between" aria-label="Pemasukan dan Pengeluaran">
      <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
        <div className="flex items-start gap-2.5">
          <div className="bento-icon-badge" aria-hidden="true">
            <TrendingUp size={17} />
          </div>
          <div>
            <h3 className="bento-card-title">Pemasukan &amp; Pengeluaran</h3>
            <p className="bento-card-subtitle">Arus kas operasional (kas masuk vs keluar)</p>
          </div>
        </div>
        <div className="flex items-center gap-3 text-[12px] text-[var(--muted)]">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[var(--chart-primary)]" aria-hidden="true" />
            Pemasukan
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[var(--chart-outflow)]" aria-hidden="true" />
            Pengeluaran
          </span>
        </div>
      </div>

      {loading ? (
        <div className="skeleton-chart" aria-busy="true" aria-label="Memuat grafik arus kas" />
      ) : error ? (
        <div className="chart-empty-state" role="alert">
          <p className="text-sm text-[var(--sem-negative)] mb-2">{error}</p>
          {onRetry && (
            <button type="button" className="btn-secondary btn-sm" onClick={onRetry}>
              Coba Lagi
            </button>
          )}
        </div>
      ) : !hasData ? (
        <div className="chart-empty-state">
          <p className="text-sm font-medium text-[var(--text)] mb-1">Belum ada pergerakan kas</p>
          <p className="text-xs text-[var(--muted)]">
            Catat pembelian stok atau penjualan untuk melihat perbandingan arus kas harian.
          </p>
        </div>
      ) : (
        <div className="relative w-full">
          {hovered && (
            <div className="chart-floating-readout tabular-nums">
              <span className="text-[11px] text-[var(--muted)]">{hovered.label}</span>
              <span className="text-[12px] text-[var(--text)]">
                Masuk: <strong>{idr(hovered.cash_in_idr)}</strong> · Keluar:{" "}
                <strong>{idr(hovered.cash_out_idr)}</strong>
              </span>
            </div>
          )}
          <svg
            viewBox={`0 0 ${w} ${h}`}
            className="w-full h-auto overflow-visible"
            role="img"
            aria-label="Grafik Pemasukan dan Pengeluaran Harian"
          >
            {yTicks.map((tick, idx) => (
              <g key={idx}>
                <line
                  x1={padL}
                  y1={tick.y}
                  x2={w - padR}
                  y2={tick.y}
                  stroke="var(--border)"
                  strokeDasharray="3 3"
                  strokeWidth="1"
                />
                <text
                  x={padL - 8}
                  y={tick.y + 4}
                  textAnchor="end"
                  fontSize="10.5"
                  fill="var(--muted)"
                  className="tabular-nums"
                >
                  {compactIdr(tick.value)}
                </text>
              </g>
            ))}

            {series.map((d, idx) => {
              const cx = padL + idx * groupW + groupW / 2;
              const hIn = (d.cash_in_idr / maxVal) * plotH;
              const hOut = (d.cash_out_idr / maxVal) * plotH;
              return (
                <g
                  key={d.date}
                  className="cursor-pointer"
                  tabIndex={0}
                  aria-label={`${d.label}: Pemasukan ${idr(d.cash_in_idr)}, Pengeluaran ${idr(d.cash_out_idr)}`}
                  onMouseEnter={() => setActiveIdx(idx)}
                  onMouseLeave={() => setActiveIdx(null)}
                  onFocus={() => setActiveIdx(idx)}
                >
                  <rect
                    x={cx - barW - 2}
                    y={padT + plotH - hIn}
                    width={barW}
                    height={Math.max(hIn, d.cash_in_idr > 0 ? 3 : 0)}
                    rx="4"
                    fill="var(--chart-primary)"
                    opacity={activeIdx === null || activeIdx === idx ? 1 : 0.45}
                  />
                  <rect
                    x={cx + 2}
                    y={padT + plotH - hOut}
                    width={barW}
                    height={Math.max(hOut, d.cash_out_idr > 0 ? 3 : 0)}
                    rx="4"
                    fill="var(--chart-outflow)"
                    opacity={activeIdx === null || activeIdx === idx ? 1 : 0.45}
                  />
                  {idx % labelStep === 0 && (
                    <text
                      x={cx}
                      y={h - 6}
                      textAnchor="middle"
                      fontSize="10.5"
                      fill="var(--muted)"
                      className="tabular-nums"
                    >
                      {d.label}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </div>
      )}
    </section>
  );
}
