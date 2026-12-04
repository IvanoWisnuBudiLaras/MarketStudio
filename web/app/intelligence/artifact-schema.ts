/** Validate untrusted artifact data before passing it to visualization libraries. */
export type CellValue = string | number;
export type ArtifactData =
  | { type: "table" | "spreadsheet"; columns: string[]; rows: CellValue[][] }
  | { type: "chart"; chartKind: "bar" | "line" | "pie"; series: { label: string; value: number }[] }
  | { type: "diagram"; source: string };

const text = (value: unknown, max: number): value is string => typeof value === "string" && value.length <= max;
const cell = (value: unknown): value is CellValue => text(value, 1000) || (typeof value === "number" && Number.isFinite(value));

export function parseArtifact(type: unknown, data: unknown): ArtifactData | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const input = data as Record<string, unknown>;
  if (type === "table" || type === "spreadsheet") {
    const columns = input.columns ?? [];
    const rows = input.rows ?? [];
    if (!Array.isArray(columns) || columns.length > 50 || !columns.every((column) => text(column, 200))) return null;
    if (!Array.isArray(rows) || rows.length > 500 || !rows.every((row) => Array.isArray(row) && row.length <= 50 && row.every(cell))) return null;
    return { type, columns, rows };
  }
  if (type === "chart") {
    const chartKind = input.chartKind ?? "bar";
    const series = input.series ?? [];
    if (chartKind !== "bar" && chartKind !== "line" && chartKind !== "pie") return null;
    if (!Array.isArray(series) || series.length > 500 || !series.every((entry) =>
      entry && typeof entry === "object" && text(entry.label, 200) && typeof entry.value === "number" && Number.isFinite(entry.value))) return null;
    return { type, chartKind, series };
  }
  if (type === "diagram") {
    const source = input.source ?? "";
    if (!text(source, 8000) || source.split("\n").length > 120) return null;
    // Mermaid directives, markup, links and click handlers are never accepted.
    if (/%%\s*\{|<|\bclick\b|\bhref\b|\b(?:https?|data|blob|javascript)\s*:|\b(?:url|img|image)\s*[:(]/i.test(source)) return null;
    if (source && !/^\s*(?:flowchart\s+(?:TD|TB|BT|RL|LR)|graph\s+(?:TD|TB|BT|RL|LR)|sequenceDiagram|stateDiagram(?:-v2)?|erDiagram|gantt)\b/i.test(source)) return null;
    return { type, source };
  }
  return null;
}
