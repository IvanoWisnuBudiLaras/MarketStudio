/** Validate untrusted artifact data before passing it to visualization libraries. */
export type CellValue = string | number;
/** Model-supplied strings are literal cells, never executable spreadsheet formulas. */
export function artifactCell(value: CellValue): { v: CellValue; t: 2 | 4 } {
  return typeof value === "string" ? { v: value, t: 4 } : { v: value, t: 2 };
}
export type ArtifactData =
  | { type: "table" | "spreadsheet"; columns: string[]; rows: CellValue[][] }
  | { type: "chart"; chartKind: "bar" | "line" | "pie"; series: { label: string; value: number }[] }
  | { type: "form"; action: "simulate_offering_price"; offeringId?: string; price?: number; discount?: number }
  | { type: "diagram"; source: string };

const text = (value: unknown, max: number): value is string => typeof value === "string" && value.length <= max;
const cell = (value: unknown): value is CellValue => text(value, 1000) || (typeof value === "number" && Number.isFinite(value));

/** Only explicit Mermaid fences can be offered as an artifact; opening remains a user action. */
export function extractMermaid(content: string): string | null {
  const match = /```mermaid[ \t]*\r?\n([\s\S]{1,8000}?)```/i.exec(content);
  const source = match?.[1]?.trim();
  return source && parseArtifact("diagram", { source }) ? source : null;
}

/** Only allowlisted, bounded data can cross from an AI response into the registry. */
export function extractStructuredArtifact(content: string): ArtifactData | null {
  const match = /```marketstudio-artifact[ \t]*\r?\n([\s\S]{1,16000}?)```/i.exec(content);
  if (!match) return null;
  try {
    const envelope: unknown = JSON.parse(match[1]);
    if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) return null;
    const candidate = envelope as Record<string, unknown>;
    return parseArtifact(candidate.type, candidate.data);
  } catch {
    return null;
  }
}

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
  if (type === "form") {
    if (input.action !== "simulate_offering_price") return null;
    if (input.offeringId !== undefined && (!text(input.offeringId, 80) || !/^off_[A-Za-z0-9_-]+$/.test(input.offeringId))) return null;
    if (input.price !== undefined && (typeof input.price !== "number" || !Number.isSafeInteger(input.price) || input.price < 0)) return null;
    if (input.discount !== undefined && (typeof input.discount !== "number" || !Number.isFinite(input.discount) || input.discount < 0 || input.discount > 100)) return null;
    return { type, action: "simulate_offering_price", offeringId: input.offeringId as string | undefined, price: input.price as number | undefined, discount: input.discount as number | undefined };
  }
  return null;
}
