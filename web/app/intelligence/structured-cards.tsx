"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { ArtifactData } from "./artifact-schema";

const CHART_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
];

export function InlineStructuredArtifactCard({
  artifact,
  onOpenCanvas,
}: {
  artifact: ArtifactData;
  onOpenCanvas?: () => void;
}) {
  if (artifact.type === "table" || artifact.type === "spreadsheet") {
    const previewRows = artifact.rows.slice(0, 6);
    return (
      <div className="mt-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] overflow-hidden">
        <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-[var(--border)] bg-[var(--surface-elevated)]">
          <span className="text-xs font-semibold text-[var(--text-primary)]">
            {artifact.type === "spreadsheet" ? "Ringkasan Lembar Kerja" : "Tabel Analisis"}
          </span>
          {onOpenCanvas && (
            <button type="button" className="link-btn text-xs font-semibold" onClick={onOpenCanvas}>
              Buka Analisis Lengkap &rarr;
            </button>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr>
                {artifact.columns.map((c) => (
                  <th key={c}>{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {previewRows.map((row, idx) => (
                <tr key={idx}>
                  {row.map((cell, j) => (
                    <td key={j} className="tabular-nums">
                      {String(cell)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (artifact.type === "chart") {
    return (
      <div className="mt-3 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
        <div className="flex items-center justify-between gap-2 mb-2">
          <span className="text-xs font-semibold text-[var(--text-primary)]">Visualisasi Data</span>
          {onOpenCanvas && (
            <button type="button" className="link-btn text-xs font-semibold" onClick={onOpenCanvas}>
              Buka Analisis Lengkap &rarr;
            </button>
          )}
        </div>
        <div className="h-52 w-full">
          <ResponsiveContainer width="100%" height="100%">
            {artifact.chartKind === "line" ? (
              <LineChart data={artifact.series}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--chart-grid)" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--chart-axis)" }} />
                <YAxis tick={{ fontSize: 11, fill: "var(--chart-axis)" }} />
                <Tooltip />
                <Line type="monotone" dataKey="value" stroke="var(--chart-1)" strokeWidth={2.2} dot={{ r: 3 }} />
              </LineChart>
            ) : artifact.chartKind === "pie" ? (
              <PieChart>
                <Tooltip />
                <Pie data={artifact.series} dataKey="value" nameKey="label" cx="50%" cy="50%" outerRadius={72}>
                  {artifact.series.map((_, idx) => (
                    <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                  ))}
                </Pie>
              </PieChart>
            ) : (
              <BarChart data={artifact.series}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--chart-grid)" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--chart-axis)" }} />
                <YAxis tick={{ fontSize: 11, fill: "var(--chart-axis)" }} />
                <Tooltip />
                <Bar dataKey="value" fill="var(--chart-1)" radius={[4, 4, 0, 0]} />
              </BarChart>
            )}
          </ResponsiveContainer>
        </div>
      </div>
    );
  }

  return onOpenCanvas ? (
    <button type="button" className="btn-secondary text-xs" onClick={onOpenCanvas}>
      Buka artefak
    </button>
  ) : null;
}
