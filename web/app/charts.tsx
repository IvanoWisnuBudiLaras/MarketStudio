"use client";

import { useState } from "react";
import { BarChart3, TrendingUp } from "lucide-react";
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

export function MiniSparkline({ values, tone = "brand" }: { values: number[]; tone?: "brand" | "teal" }) {
  const safe = values.length >= 2 ? values : [0, ...values, 0];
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
  const stroke = tone === "teal" ? "var(--teal-accent)" : "var(--brand)";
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
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  if (loading) {
    return (
      <div className="bento-card chart-card" aria-busy="true">
        <div className="skeleton skeleton-title w-40 mb-3" />
        <div className="skeleton h-44 w-full rounded-xl" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="bento-card chart-card">
        <div className="chart-header">
          <div>
            <h3 className="chart-title"><BarChart3 size={17} aria-hidden />Tren Penjualan</h3>
            <p className="chart-subtitle">Data aktual periode berjalan</p>
          </div>
        </div>
        <div className="state-box error" role="alert">
          <p>{error}</p>
          <button type="button" className="btn-secondary" onClick={onRetry}>Muat ulang grafik</button>
        </div>
      </div>
    );
  }

  const values: (number | null)[] = series.map((p) => (metric === "revenue" ? p.revenue_idr : p.gross_profit_idr ?? null));
  const numericValues = values.filter((v): v is number => typeof v === "number");
  const hasAny = numericValues.some((v) => v !== 0);
  const activeIndex = hoverIdx !== null ? hoverIdx : Math.max(0, series.length - 1);
  const activePoint = series[activeIndex];
  const activeVal = values[activeIndex] ?? null;

  const maxVal = Math.max(...numericValues, 1);
  const minVal = Math.min(...numericValues, 0);
  const span = maxVal - minVal || 1;
  const W = 520;
  const H = 190;
  const padL = 48;
  const padR = 16;
  const padT = 18;
  const padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const coords = series.map((p, i) => {
    const x = padL + (series.length <= 1 ? plotW / 2 : (i / (series.length - 1)) * plotW);
    const y = padT + plotH - (((values[i] ?? 0) - minVal) / span) * plotH;
    return { x, y, point: p, val: values[i] ?? 0 };
  });

  const linePath = coords.map((c, i) => `${i === 0 ? "M" : "L"}${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(" ");
  const areaPath = coords.length
    ? `${linePath} L${coords[coords.length - 1].x.toFixed(1)},${(padT + plotH).toFixed(1)} L${coords[0].x.toFixed(1)},${(padT + plotH).toFixed(1)} Z`
    : "";

  const ticks = [0, 0.5, 1].map((t) => ({
    val: Math.round(minVal + span * t),
    y: padT + plotH - t * plotH,
  }));
  const labelStep = series.length <= 8 ? 1 : series.length <= 16 ? 2 : 5;
  const showXLabel = (idx: number) =>
    idx === 0 || idx === series.length - 1 || (idx % labelStep === 0 && series.length - 1 - idx >= Math.ceil(labelStep / 2));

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

      {!hasAny ? (
        <div className="state-box empty">
          <p className="text-sm font-medium text-[var(--text-primary)]">Belum ada penjualan pada periode ini</p>
          <p className="text-xs text-[var(--text-muted)]">
            Grafik tren akan terisi otomatis dari catatan penjualan aktual Anda.
          </p>
          {onEmptyAction && (
            <button type="button" className="btn-secondary mt-2" onClick={onEmptyAction}>
              Catat Penjualan Pertama
            </button>
          )}
        </div>
      ) : (
        <div className="relative">
          {activePoint && (
            <div className="chart-tooltip-bar">
              <span className="text-xs text-[var(--text-muted)]">{shortDate(activePoint.date)}</span>
              <span className="text-sm font-bold tabular-nums text-[var(--text-primary)]">
                {activeVal === null ? "Belum tersedia" : idrFull(activeVal)}
              </span>
            </div>
          )}
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="w-full h-48 overflow-visible"
            role="img"
            aria-label={`Grafik ${metric === "revenue" ? "Omzet" : "Laba Kotor"} harian`}
          >
            <defs>
              <linearGradient id="msTrendGrad" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor="var(--brand)" stopOpacity="0.28" />
                <stop offset="100%" stopColor="var(--brand)" stopOpacity="0.02" />
              </linearGradient>
            </defs>
            {ticks.map((t, i) => (
              <g key={i}>
                <line x1={padL} y1={t.y} x2={W - padR} y2={t.y} stroke="var(--border)" strokeDasharray="3 3" />
                <text x={padL - 8} y={t.y + 4} textAnchor="end" fontSize="11" fill="var(--text-muted)" className="tabular-nums">
                  {idrCompact(t.val)}
                </text>
              </g>
            ))}
            {areaPath && <path d={areaPath} fill="url(#msTrendGrad)" />}
            {linePath && (
              <path d={linePath} fill="none" stroke="var(--brand)" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
            )}
            {coords.map((c, i) => {
              const active = i === activeIndex;
              return (
                <g key={c.point.date}>
                  <circle
                    cx={c.x}
                    cy={c.y}
                    r={active ? 5.5 : 3.5}
                    fill="var(--surface)"
                    stroke="var(--brand)"
                    strokeWidth={active ? 3 : 2}
                  />
                  <rect
                    x={c.x - plotW / Math.max(series.length, 1) / 2}
                    y={padT}
                    width={plotW / Math.max(series.length, 1)}
                    height={plotH}
                    fill="transparent"
                    className="cursor-pointer"
                    onMouseEnter={() => setHoverIdx(i)}
                    onFocus={() => setHoverIdx(i)}
                    tabIndex={0}
                    aria-label={`${shortDate(c.point.date)}: ${idrFull(c.val)}`}
                  />
                  {showXLabel(i) && (
                    <text x={c.x} y={H - 6} textAnchor="middle" fontSize="11" fill="var(--text-muted)">
                      {shortDate(c.point.date)}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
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
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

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

  const hasAny = series.some((p) => p.cash_in_idr > 0 || p.cash_out_idr > 0);
  const activeIndex = hoverIdx !== null ? hoverIdx : Math.max(0, series.length - 1);
  const activePoint = series[activeIndex];
  const maxVal = Math.max(...series.flatMap((p) => [p.cash_in_idr, p.cash_out_idr]), 1);

  const W = 520;
  const H = 190;
  const padL = 48;
  const padR = 16;
  const padT = 18;
  const padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;
  const groupW = plotW / Math.max(series.length, 1);
  const barW = Math.min(14, Math.max(6, groupW * 0.28));

  const ticks = [0, 0.5, 1].map((t) => ({
    val: Math.round(maxVal * t),
    y: padT + plotH - t * plotH,
  }));
  const labelStep = series.length <= 8 ? 1 : series.length <= 16 ? 2 : 5;
  const showXLabel = (idx: number) =>
    idx === 0 || idx === series.length - 1 || (idx % labelStep === 0 && series.length - 1 - idx >= Math.ceil(labelStep / 2));

  return (
    <div className="bento-card chart-card">
      <div className="chart-header">
        <div>
          <h3 className="chart-title">
            <TrendingUp size={17} className="text-[var(--brand)]" aria-hidden />
            Pemasukan &amp; Pengeluaran
          </h3>
          <p className="chart-subtitle">Arus kas operasional</p>
        </div>
        <div className="flex items-center gap-3 text-xs">
          <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
            <span className="legend-dot in" aria-hidden />Pemasukan
          </span>
          <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
            <span className="legend-dot out" aria-hidden />Pengeluaran
          </span>
        </div>
      </div>

      {!hasAny ? (
        <div className="state-box empty">
          <p className="text-sm font-medium text-[var(--text-primary)]">Belum ada pergerakan kas pada periode ini</p>
          <p className="text-xs text-[var(--text-muted)]">
            Pembelian stok dan penjualan tunai akan tercatat sebagai kas keluar dan kas masuk.
          </p>
        </div>
      ) : (
        <div className="relative">
          {activePoint && (
            <div className="chart-tooltip-bar">
              <span className="text-xs text-[var(--text-muted)]">{shortDate(activePoint.date)}</span>
              <span className="text-xs font-semibold tabular-nums text-[var(--text-primary)]">
                Masuk {idrFull(activePoint.cash_in_idr)} · Keluar {idrFull(activePoint.cash_out_idr)}
              </span>
            </div>
          )}
          <svg
            viewBox={`0 0 ${W} ${H}`}
            className="w-full h-48 overflow-visible"
            role="img"
            aria-label="Grafik pemasukan dan pengeluaran harian"
          >
            {ticks.map((t, i) => (
              <g key={i}>
                <line x1={padL} y1={t.y} x2={W - padR} y2={t.y} stroke="var(--border)" strokeDasharray="3 3" />
                <text x={padL - 8} y={t.y + 4} textAnchor="end" fontSize="11" fill="var(--text-muted)" className="tabular-nums">
                  {idrCompact(t.val)}
                </text>
              </g>
            ))}
            {series.map((p, i) => {
              const cx = padL + groupW * i + groupW / 2;
              const hIn = (p.cash_in_idr / maxVal) * plotH;
              const hOut = (p.cash_out_idr / maxVal) * plotH;
              return (
                <g
                  key={p.date}
                  onMouseEnter={() => setHoverIdx(i)}
                  onFocus={() => setHoverIdx(i)}
                  tabIndex={0}
                  aria-label={`${shortDate(p.date)}: Masuk ${idrFull(p.cash_in_idr)}, Keluar ${idrFull(p.cash_out_idr)}`}
                >
                  <rect
                    x={cx - barW - 2}
                    y={padT + plotH - hIn}
                    width={barW}
                    height={Math.max(hIn, p.cash_in_idr > 0 ? 3 : 0)}
                    rx={4}
                    fill="var(--brand)"
                    opacity={hoverIdx === i ? 1 : 0.85}
                  />
                  <rect
                    x={cx + 2}
                    y={padT + plotH - hOut}
                    width={barW}
                    height={Math.max(hOut, p.cash_out_idr > 0 ? 3 : 0)}
                    rx={4}
                    fill="var(--cash-out-bar)"
                    opacity={hoverIdx === i ? 1 : 0.85}
                  />
                  {showXLabel(i) && (
                    <text x={cx} y={H - 6} textAnchor="middle" fontSize="11" fill="var(--text-muted)">
                      {shortDate(p.date)}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        </div>
      )}
    </div>
  );
}
