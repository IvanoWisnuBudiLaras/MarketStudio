"use client";

import dynamic from "next/dynamic";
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
import type { ArtifactType, WorkspaceTab } from "./types";
import { parseArtifact } from "./artifact-schema";
import type { Offering } from "../client";
import { SimulationForm } from "./simulation-form";

const EmbeddedSheet = dynamic(() => import("./embedded-sheet"), {
  ssr: false,
  loading: () => (
    <div className="p-4 flex flex-col gap-2 h-full" aria-busy="true">
      <div className="skeleton h-7 w-full rounded" />
      <div className="skeleton flex-1 w-full rounded" />
    </div>
  ),
});
const MermaidDiagram = dynamic(() => import("./mermaid-diagram"), { ssr: false });

export const ARTIFACT_CATALOG: { type: ArtifactType; label: string }[] = [
  { type: "spreadsheet", label: "Spreadsheet (Univer)" },
  { type: "table", label: "Tabel Interaktif" },
  { type: "chart", label: "Grafik" },
  { type: "diagram", label: "Diagram Mermaid" },
];

const CHART_COLORS = [
  "var(--chart-1)",
  "var(--chart-2)",
  "var(--chart-3)",
  "var(--chart-4)",
  "var(--chart-5)",
];

export function WorkspaceComponentRenderer({ tab, offerings, workspaceId, token }: { tab: WorkspaceTab; offerings: Offering[]; workspaceId: string; token: string }) {
  const artifact = parseArtifact(tab.type, tab.data);
  if (!artifact) return <p role="alert" className="p-4 text-sm">Data artefak tidak valid atau melebihi batas.</p>;
  switch (artifact.type) {
    case "spreadsheet": {
      const { columns, rows } = artifact;
      return <div className="h-full min-h-[380px]">
        <p role="status" className="text-xs text-[var(--text-muted)]">Spreadsheet artefak baca-saja; pengeditan belum didukung.</p>
        <EmbeddedSheet sheetId={tab.id} sheetName={tab.title} columns={columns} rows={rows} />
      </div>;
    }

    case "table": {
      const { columns, rows } = artifact;
      return (
        <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] overflow-auto">
          {rows.length === 0 ? (
            <div className="state-box empty !py-10">
              <p className="text-xs text-[var(--text-muted)]">Belum ada baris data pada tabel ini.</p>
            </div>
          ) : (
            <table className="w-full">
              <thead>
                <tr>
                  {columns.map((c) => (
                    <th key={c}>{c}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i}>
                    {r.map((cell, j) => (
                      <td key={j} className="tabular-nums text-xs">
                        {String(cell)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      );
    }

    case "chart": {
      const { chartKind, series } = artifact;
      if (series.length === 0) {
        return (
          <div className="state-box empty h-full">
            <p className="text-sm font-medium text-[var(--text-primary)]">Belum ada data grafik</p>
            <p className="text-xs text-[var(--text-muted)] mt-1">
              Minta AI menampilkan grafik dari data usaha aktif Anda.
            </p>
          </div>
        );
      }
      return (
        <div className="p-4 rounded-xl border border-[var(--border)] bg-[var(--surface)] h-80">
          <ResponsiveContainer width="100%" height="100%">
            {chartKind === "line" ? (
              <LineChart data={series}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--chart-grid)" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--chart-axis)" }} />
                <YAxis tick={{ fontSize: 11, fill: "var(--chart-axis)" }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "var(--tooltip-bg)",
                    color: "var(--tooltip-fg)",
                    borderColor: "var(--border)",
                    borderRadius: "10px",
                    fontSize: "12px",
                  }}
                />
                <Line type="monotone" dataKey="value" stroke="var(--chart-1)" strokeWidth={2.5} dot={{ r: 3.5 }} />
              </LineChart>
            ) : chartKind === "pie" ? (
              <PieChart>
                <Tooltip
                  contentStyle={{
                    backgroundColor: "var(--tooltip-bg)",
                    color: "var(--tooltip-fg)",
                    borderColor: "var(--border)",
                    borderRadius: "10px",
                    fontSize: "12px",
                  }}
                />
                <Pie data={series} dataKey="value" nameKey="label" cx="50%" cy="50%" outerRadius={90}>
                  {series.map((_, idx) => (
                    <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                  ))}
                </Pie>
              </PieChart>
            ) : (
              <BarChart data={series}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--chart-grid)" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--chart-axis)" }} />
                <YAxis tick={{ fontSize: 11, fill: "var(--chart-axis)" }} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: "var(--tooltip-bg)",
                    color: "var(--tooltip-fg)",
                    borderColor: "var(--border)",
                    borderRadius: "10px",
                    fontSize: "12px",
                  }}
                />
                <Bar dataKey="value" fill="var(--chart-1)" radius={[4, 4, 0, 0]} />
              </BarChart>
            )}
          </ResponsiveContainer>
        </div>
      );
    }
    case "diagram":
      return <MermaidDiagram source={artifact.source} />;
    case "form":
      return <SimulationForm key={tab.id} data={artifact} offerings={offerings} workspaceId={workspaceId} token={token} />;
  }
}
