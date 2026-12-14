import { getOriginCellValue } from "@univerjs/presets";
import type { ICellData, IWorkbookData, IWorksheetData } from "@univerjs/presets";

export const MAX_CUSTOM_SHEETS = 20;
export const MAX_ROWS = 500;
export const MAX_COLUMNS = 52;
export const MAX_TOTAL_CELLS = 10_000;
export const MAX_CELL_TEXT_LEN = 4096;
export const MAX_STYLES = 256;

// Text that Univer / Excel would auto-cast into numbers or dates if saved
// without an explicit text type: leading zero or plus, very long digit runs
// (NIK, phone numbers, SKU), or a bare scientific-notation lookalike.
export const AUTO_CAST_SENSITIVE_TEXT = /^(?:0\d+|\+\d+|\d{12,}|\d+(?:[.,]\d+)?e[+-]?\d+)$/i;

export const DEFAULT_WORKBOOK_ID = "marketstudio-spreadsheet";
export const DEFAULT_WORKBOOK_NAME = "Data Usaha";

export const LINKED_SHEET_IDS: ReadonlySet<string> = new Set([
  "ringkasan",
  "produk-jasa",
  "pembelian",
  "penjualan",
  "persediaan",
  "keuangan",
]);

export const LINKED_SHEET_NAMES_LOWER: ReadonlySet<string> = new Set([
  "ringkasan",
  "produk & jasa",
  "pembelian",
  "penjualan",
  "persediaan",
  "keuangan",
]);

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const HEX_COLOR_RE = /^#[0-9A-Fa-f]{6}(?:[0-9A-Fa-f]{2})?$/;

export type WorkbookCellData = {
  v?: string | number | boolean;
  t?: 1 | 2 | 3 | 4;
  f?: string;
  s?: string | Record<string, unknown>;
};

export type WorkbookSheetData = {
  id: string;
  name: string;
  rowCount?: number;
  columnCount?: number;
  tabColor?: string;
  hidden?: IWorksheetData["hidden"];
  rowData?: IWorksheetData["rowData"];
  columnData?: IWorksheetData["columnData"];
  cellData?: Record<string, Record<string, WorkbookCellData>>;
};

export type WorkbookResource = { name: string; data: string };

export type WorkbookCustomData = {
  id: string;
  name: string;
  sheetOrder: string[];
  sheets: Record<string, WorkbookSheetData>;
  styles?: Record<string, Record<string, unknown>>;
  resources?: WorkbookResource[];
};

export const DRAWING_RESOURCE_NAME = "SHEET_DRAWING_PLUGIN";
// Server workbook JSON cap is 512 KiB; leave room for sheets/styles.
export const MAX_WORKBOOK_RESOURCE_BYTES = 384_000;

export type LinkedSheetDescriptor = {
  id: string;
  name: string;
  kind: "linked";
  read_only: boolean;
  server_owned: boolean;
  materialized: boolean;
  columns: string[];
  source_label?: string;
  snapshot_at?: string;
  column_methods?: string[];
  value_methods?: string[];
  rowCount?: number;
  columnCount?: number;
  cellData?: Record<string, Record<string, WorkbookCellData>>;
  period?: { date: string; timezone: string; start_utc?: string; end_utc?: string };
  total_rows?: number;
  returned_rows?: number;
  max_rows?: number;
  truncated?: boolean;
  limit_notice?: string;
  template_widths?: number[];
};

export type WorkbookDocumentResponse = {
  workbook: WorkbookCustomData;
  linked_sheets: LinkedSheetDescriptor[];
  linked_projections_status: string;
  revision: number;
  can_edit: boolean;
};

export type WorkbookSavePayload = {
  workbook: WorkbookCustomData;
  revision: number;
};

const STRUCTURAL_WRITE_COMMANDS: ReadonlySet<string> = new Set([
  "sheet.command.insert-sheet",
  "sheet.command.remove-sheet",
  "sheet.command.set-worksheet-name",
  "sheet.command.set-worksheet-order",
  "sheet.command.set-worksheet-hidden",
  "sheet.command.set-worksheet-show",
  "sheet.command.set-tab-color",
  "sheet.command.set-workbook-name",
]);

const SHEET_MUTATION_COMMANDS: ReadonlySet<string> = new Set([
  "sheet.command.remove-sheet",
  "sheet.command.set-worksheet-name",
  "sheet.command.set-worksheet-order",
  "sheet.command.set-worksheet-hidden",
  "sheet.command.set-worksheet-show",
  "sheet.command.set-tab-color",
  "sheet.command.set-range-values",
  "sheet.command.clear-selection-all",
  "sheet.command.clear-selection-content",
  "sheet.command.clear-selection-format",
  "sheet.command.move-range",
  "sheet.command.move-rows",
  "sheet.command.move-cols",
  "sheet.command.reorder-range",
  "sheet.command.insert-row",
  "sheet.command.insert-row-by-range",
  "sheet.command.insert-row-before",
  "sheet.command.insert-row-after",
  "sheet.command.insert-multi-rows-above",
  "sheet.command.insert-multi-rows-after",
  "sheet.command.insert-col",
  "sheet.command.insert-col-by-range",
  "sheet.command.insert-col-before",
  "sheet.command.insert-col-after",
  "sheet.command.insert-multi-cols-before",
  "sheet.command.insert-multi-cols-right",
  "sheet.command.remove-row",
  "sheet.command.remove-row-by-range",
  "sheet.command.remove-col",
  "sheet.command.remove-col-by-range",
  "sheet.command.append-row",
  "sheet.command.set-style",
  "sheet.command.set-bold",
  "sheet.command.set-italic",
  "sheet.command.set-underline",
  "sheet.command.set-stroke",
  "sheet.command.set-overline",
  "sheet.command.set-font-family",
  "sheet.command.set-font-size",
  "sheet.command.set-text-color",
  "sheet.command.reset-text-color",
  "sheet.command.set-background-color",
  "sheet.command.reset-background-color",
  "sheet.command.set-vertical-text-align",
  "sheet.command.set-horizontal-text-align",
  "sheet.command.set-text-wrap",
  "sheet.command.set-shrink-to-fit",
  "sheet.command.set-text-rotation",
  "sheet.command.set-border",
  "sheet.command.set-border-position",
  "sheet.command.set-border-style",
  "sheet.command.set-border-color",
  "sheet.command.set-border-basic",
  "sheet.command.auto-fill",
  "sheet.command.copy-down",
  "sheet.command.copy-right",
  "sheet.command.auto-clear-content",
  "sheet.command.add-worksheet-merge",
  "sheet.command.add-worksheet-merge-all",
  "sheet.command.add-worksheet-merge-vertical",
  "sheet.command.add-worksheet-merge-horizontal",
  "sheet.command.remove-worksheet-merge",
  "sheet.command.split-text-to-columns",
  "sheet.command.text-to-number",
  "sheet.command.toggle-cell-checkbox",
]);

/** Normalize legacy `/worksheet` wiring path to `/workbook` without modifying legacy backend routes. */
export function toWorkbookApiPath(path: string): string {
  return path.replace(/\/worksheet(?=$|\?)/, "/workbook");
}

/** Normalize `/workbook` wiring path to legacy `/worksheet` path for explicit opt-in legacy access. */
export function pickExportSheets(
  snapshot: { sheetOrder?: string[]; sheets?: Record<string, { name?: string }> } | undefined,
  selectedNames: string[],
): { sheetOrder: string[]; sheets: Record<string, { name?: string }> } | null {
  if (!snapshot?.sheets) return null;
  const wanted = new Set(selectedNames.map((name) => name.trim()).filter(Boolean));
  if (wanted.size === 0) return null;
  const sheets: Record<string, { name?: string }> = {};
  const sheetOrder: string[] = [];
  for (const sheetId of snapshot.sheetOrder ?? Object.keys(snapshot.sheets)) {
    const sheet = snapshot.sheets[sheetId];
    if (sheet && wanted.has(String(sheet.name ?? ""))) {
      sheets[sheetId] = sheet;
      sheetOrder.push(sheetId);
      wanted.delete(String(sheet.name));
    }
  }
  return wanted.size > 0 || sheetOrder.length === 0 ? null : { sheetOrder, sheets };
}

export function toLegacyWorksheetApiPath(path: string): string {
  return path.replace(/\/workbook(?=$|\?)/, "/worksheet");
}

export const LEGACY_SHEET_ID = "planning";
export const LEGACY_SHEET_NAME = "Perencanaan";
export const LEGACY_MAX_ROWS = 100;
export const LEGACY_MAX_COLUMNS = 26;

export type LegacyCells = Record<string, Record<string, Pick<WorkbookCellData, "v" | "t" | "f">>>;

export type LegacyWorksheetDocument = {
  cells: LegacyCells;
  revision: number;
  can_edit: boolean;
};

export function hasLegacyWorksheetCells(cells: LegacyCells | null | undefined): boolean {
  if (!cells || typeof cells !== "object") return false;
  for (const rowObj of Object.values(cells)) {
    if (!rowObj || typeof rowObj !== "object") continue;
    for (const cell of Object.values(rowObj)) {
      if (cell && (cell.v !== undefined || cell.f !== undefined)) return true;
    }
  }
  return false;
}

export function buildUniverLegacyWorksheet(doc: LegacyWorksheetDocument): Partial<IWorkbookData> {
  return {
    id: "marketstudio-worksheet",
    name: LEGACY_SHEET_NAME,
    sheetOrder: [LEGACY_SHEET_ID],
    sheets: {
      [LEGACY_SHEET_ID]: {
        id: LEGACY_SHEET_ID,
        name: LEGACY_SHEET_NAME,
        rowCount: LEGACY_MAX_ROWS,
        columnCount: LEGACY_MAX_COLUMNS,
        cellData: (doc.cells ?? {}) as unknown as Record<number, Record<number, ICellData>>,
      },
    },
  };
}

export function extractLegacyWorksheetCells(snapshot: IWorkbookData): LegacyCells {
  const cells: LegacyCells = {};
  const source = snapshot.sheets?.[LEGACY_SHEET_ID]?.cellData ?? {};
  for (const rKey of Object.keys(source)) {
    const rIdx = Number(rKey);
    if (!Number.isInteger(rIdx) || rIdx < 0 || rIdx >= LEGACY_MAX_ROWS) continue;
    const columns = source[rIdx];
    if (!columns || typeof columns !== "object") continue;
    for (const cKey of Object.keys(columns)) {
      const cIdx = Number(cKey);
      if (!Number.isInteger(cIdx) || cIdx < 0 || cIdx >= LEGACY_MAX_COLUMNS) continue;
      const cell = columns[cIdx];
      if (!cell || typeof cell !== "object") continue;
      if (typeof cell.f === "string" && cell.f.startsWith("=")) {
        (cells[String(rIdx)] ??= {})[String(cIdx)] = { f: cell.f };
      } else if (cell.v != null) {
        if (typeof cell.v === "number" && !Number.isFinite(cell.v)) continue;
        const entry: Pick<WorkbookCellData, "v" | "t"> = { v: cell.v as string | number | boolean };
        if (cell.t === 1 || cell.t === 2 || cell.t === 3 || cell.t === 4) {
          entry.t = cell.t;
        }
        (cells[String(rIdx)] ??= {})[String(cIdx)] = entry;
      }
    }
  }
  return cells;
}

export function collectLinkedSheetIds(doc: Pick<WorkbookDocumentResponse, "linked_sheets">): Set<string> {
  const ids = new Set<string>(LINKED_SHEET_IDS);
  for (const sheet of doc.linked_sheets ?? []) {
    if (sheet.id) ids.add(sheet.id.toLowerCase());
  }
  return ids;
}

export function isLinkedSheetId(sheetId: string, linkedIds?: ReadonlySet<string>): boolean {
  const key = sheetId.toLowerCase();
  return LINKED_SHEET_IDS.has(key) || (linkedIds ? linkedIds.has(key) : false);
}

function buildHeaderCells(columns: string[]): Record<string, Record<string, ICellData>> {
  if (!columns.length) return {};
  const row0: Record<string, ICellData> = {};
  columns.forEach((col, idx) => {
    row0[String(idx)] = { v: col, t: 1, s: { bl: 1 } };
  });
  return { "0": row0 };
}

/** Apply presentation only; keep every authoritative value and coordinate unchanged. */
function styleLinkedHeaders(cells: Record<number, Record<number, ICellData>>): Record<number, Record<number, ICellData>> {
  const header = cells[0];
  if (!header) return cells;
  const styled: Record<number, ICellData> = {};
  for (const [column, cell] of Object.entries(header)) {
    const existing = cell.s && typeof cell.s === "object" ? cell.s : {};
    styled[Number(column)] = { ...cell, s: { ...existing, bl: 1, bg: { rgb: "#DCEFF1" }, cl: { rgb: "#102E3B" } } };
  }
  return { ...cells, 0: styled };
}

export function getFirstCustomSheetId(doc: WorkbookDocumentResponse): string | null {
  const linkedIds = collectLinkedSheetIds(doc);
  for (const sid of doc.workbook?.sheetOrder ?? []) {
    if (!isLinkedSheetId(sid, linkedIds) && doc.workbook?.sheets?.[sid]) {
      return sid;
    }
  }
  return null;
}

/**
 * Merge server-projected read-only linked sheets with persisted custom sheets
 * into a Univer `IWorkbookData` snapshot ready for `univerAPI.createWorkbook(...)`.
 */
export function buildUniverWorkbookFromResponse(
  doc: WorkbookDocumentResponse,
  options?: {
    tabColors?: { linkedTab?: string; customTab?: string };
    includeUnmaterializedLinked?: boolean;
  },
): Partial<IWorkbookData> {
  const linkedIds = collectLinkedSheetIds(doc);
  const includeUnmaterialized = options?.includeUnmaterializedLinked ?? true;
  const sheets: Record<string, Partial<IWorksheetData>> = {};
  const sheetOrder: string[] = [];

  for (const linked of doc.linked_sheets ?? []) {
    if (!includeUnmaterialized && !linked.materialized) continue;
    sheetOrder.push(linked.id);
    const cellData =
      linked.materialized && linked.cellData
        ? (linked.cellData as unknown as Record<number, Record<number, ICellData>>)
        : (buildHeaderCells(linked.columns ?? []) as unknown as Record<number, Record<number, ICellData>>);
    sheets[linked.id] = {
      id: linked.id,
      name: linked.name,
      rowCount: linked.rowCount ?? 20,
      columnCount: Math.max(linked.columnCount ?? 0, linked.columns?.length ?? 0, 6),
      ...(options?.tabColors?.linkedTab ? { tabColor: options.tabColors.linkedTab } : {}),
      cellData: styleLinkedHeaders(cellData),
      ...(linked.template_widths ? {
        columnData: Object.fromEntries(linked.template_widths.map((width, index) => [index, { w: width }])),
        rowData: { 0: { h: 32 } },
        defaultRowHeight: 24,
      } : {}),
      freeze: { xSplit: 0, ySplit: 1, startRow: 1, startColumn: 0 },
    };
  }

  const customWb = doc.workbook;
  for (const sid of customWb?.sheetOrder ?? []) {
    if (isLinkedSheetId(sid, linkedIds)) continue;
    const raw = customWb?.sheets?.[sid];
    if (!raw) continue;
    sheetOrder.push(sid);
    sheets[sid] = {
      id: sid,
      name: raw.name,
      rowCount: raw.rowCount ?? 100,
      columnCount: raw.columnCount ?? 26,
      hidden: raw.hidden,
      rowData: raw.rowData,
      columnData: raw.columnData,
      ...(raw.tabColor
        ? { tabColor: raw.tabColor }
        : options?.tabColors?.customTab
          ? { tabColor: options.tabColors.customTab }
          : {}),
      cellData: (raw.cellData ?? {}) as unknown as Record<number, Record<number, ICellData>>,
    };
  }

  return {
    id: customWb?.id || DEFAULT_WORKBOOK_ID,
    name: customWb?.name || DEFAULT_WORKBOOK_NAME,
    sheetOrder,
    sheets,
    styles: (customWb?.styles ?? {}) as IWorkbookData["styles"],
    ...(customWb?.resources?.length
      ? { resources: customWb.resources as unknown as IWorkbookData["resources"] }
      : {}),
  };
}

function normalizeCustomSheetId(rawId: string, used: Set<string>): string {
  const cleaned = rawId.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 64);
  let candidate = cleaned && ID_RE.test(cleaned) && !isLinkedSheetId(cleaned) ? cleaned : "sheet-kustom";
  let suffix = 2;
  while (used.has(candidate) || isLinkedSheetId(candidate)) {
    const tag = `-${suffix}`;
    candidate = `${candidate.slice(0, 64 - tag.length)}${tag}`;
    suffix += 1;
  }
  used.add(candidate);
  return candidate;
}

/**
 * Extract only custom sheets from a Univer `workbook.save()` snapshot for CAS `PUT /workbook`.
 * - Linked sheets are never sent as custom sheets.
 * - Formula cells strip cached `v`/`t` so reload always recalculates against fresh linked projections.
 */
export function extractCustomWorkbookForSave(
  snapshot: IWorkbookData,
  revision: number,
  extraLinkedIds?: ReadonlySet<string>,
): WorkbookSavePayload {
  const order = Array.isArray(snapshot.sheetOrder) ? snapshot.sheetOrder : [];
  const rawSheets = snapshot.sheets ?? {};

  const customSheetOrder: string[] = [];
  const customSheets: Record<string, WorkbookSheetData> = {};
  const rawToSavedId = new Map<string, string>();
  const usedIds = new Set<string>();
  const seenNames = new Set<string>();
  let totalCells = 0;

  for (const rawSid of order) {
    if (isLinkedSheetId(rawSid, extraLinkedIds)) continue;
    const rawSheet = rawSheets[rawSid];
    if (!rawSheet) continue;

    if (customSheetOrder.length >= MAX_CUSTOM_SHEETS) {
      throw new Error(`Jumlah lembar kustom maksimal ${MAX_CUSTOM_SHEETS}.`);
    }

    const sid = ID_RE.test(rawSid) && !usedIds.has(rawSid)
      ? (usedIds.add(rawSid), rawSid)
      : normalizeCustomSheetId(rawSid, usedIds);
    rawToSavedId.set(rawSid, sid);

    const trimmedName = String(rawSheet.name ?? "").trim();
    if (!trimmedName || trimmedName.length > 80 || /[\r\n\0]/.test(trimmedName)) {
      throw new Error(`Nama lembar '${sid}' tidak valid (1..80 karakter).`);
    }
    const lowerName = trimmedName.toLowerCase();
    if (LINKED_SHEET_NAMES_LOWER.has(lowerName)) {
      throw new Error(`Nama lembar '${trimmedName}' dicadangkan untuk data Business Studio baca-saja.`);
    }
    if (seenNames.has(lowerName)) {
      throw new Error(`Nama lembar '${trimmedName}' duplikat.`);
    }
    seenNames.add(lowerName);

    const rowCount = Math.min(MAX_ROWS, Math.max(1, Number(rawSheet.rowCount) || 100));
    const columnCount = Math.min(MAX_COLUMNS, Math.max(1, Number(rawSheet.columnCount) || 26));
    const cellData: Record<string, Record<string, WorkbookCellData>> = {};

    const source = rawSheet.cellData ?? {};
    for (const rKey of Object.keys(source)) {
      const rIdx = Number(rKey);
      if (!Number.isInteger(rIdx) || rIdx < 0 || rIdx >= rowCount) continue;
      const rowObj = source[rIdx];
      if (!rowObj || typeof rowObj !== "object") continue;

      const normRow: Record<string, WorkbookCellData> = {};
      for (const cKey of Object.keys(rowObj)) {
        const cIdx = Number(cKey);
        if (!Number.isInteger(cIdx) || cIdx < 0 || cIdx >= columnCount) continue;
        const cell = rowObj[cIdx];
        if (!cell || typeof cell !== "object") continue;

        const nextCell: WorkbookCellData = {};
        // Univer can move edited text to its rich-text document when wrapping.
        const value = cell.p?.body ? getOriginCellValue(cell) : cell.v;
        if (typeof cell.f === "string" && cell.f.startsWith("=")) {
          if (cell.f.length > MAX_CELL_TEXT_LEN) {
            throw new Error("Rumus sel melebihi batas panjang.");
          }
          nextCell.f = cell.f;
        } else if (value != null) {
          if (typeof value === "string") {
            if (value.length > MAX_CELL_TEXT_LEN) {
              throw new Error("Teks sel melebihi batas panjang.");
            }
            nextCell.v = value;
          } else if (typeof value === "number") {
            if (!Number.isFinite(value)) continue;
            nextCell.v = value;
          } else if (typeof value === "boolean") {
            nextCell.v = value;
          }
          if (cell.t === 1 || cell.t === 2 || cell.t === 3 || cell.t === 4) {
            nextCell.t = cell.t;
          }
        }

                // Force a text-format cell when the user typed a value Univer would
        // otherwise auto-cast (leading zero / plus, long digit runs such as NIK
        // or phone numbers), so product IDs and codes survive the round trip.
        if (
          nextCell.v !== undefined &&
          typeof nextCell.v === "string" &&
          nextCell.t === undefined &&
          AUTO_CAST_SENSITIVE_TEXT.test(nextCell.v)
        ) {
          nextCell.t = 1;
        }

if (typeof cell.s === "string" && ID_RE.test(cell.s)) {
          nextCell.s = cell.s;
        } else if (cell.s && typeof cell.s === "object" && !Array.isArray(cell.s)) {
          nextCell.s = cell.s as Record<string, unknown>;
        }

        if (nextCell.f !== undefined || nextCell.v !== undefined || nextCell.s !== undefined) {
          totalCells += 1;
          if (totalCells > MAX_TOTAL_CELLS) {
            throw new Error(`Total sel terisi melebihi batas ${MAX_TOTAL_CELLS}.`);
          }
          normRow[String(cIdx)] = nextCell;
        }
      }
      if (Object.keys(normRow).length > 0) {
        cellData[String(rIdx)] = normRow;
      }
    }

    const sheetEntry: WorkbookSheetData = {
      id: sid,
      name: trimmedName,
      rowCount,
      columnCount,
      cellData,
    };
    const rowData = Object.fromEntries(Object.entries(rawSheet.rowData ?? {}).flatMap(([index, row]) => {
      if (!row || !/^(0|[1-9]\d*)$/.test(index) || Number(index) >= rowCount) return [];
      const { h, ah, ia } = row;
      return h === undefined && ah === undefined && ia === undefined ? [] : [[index, { h, ah, ia }]];
    }));
    const columnData = Object.fromEntries(Object.entries(rawSheet.columnData ?? {}).flatMap(([index, column]) => {
      if (column?.w === undefined || !/^(0|[1-9]\d*)$/.test(index) || Number(index) >= columnCount) return [];
      return [[index, { w: column.w }]];
    }));
    if (Object.keys(rowData).length > 0) sheetEntry.rowData = rowData;
    if (Object.keys(columnData).length > 0) sheetEntry.columnData = columnData;
    if (rawSheet.hidden === 1 || rawSheet.hidden === 2) sheetEntry.hidden = rawSheet.hidden;
    if (typeof rawSheet.tabColor === "string" && HEX_COLOR_RE.test(rawSheet.tabColor)) {
      sheetEntry.tabColor = rawSheet.tabColor;
    }
    customSheetOrder.push(sid);
    customSheets[sid] = sheetEntry;
  }

  const styles: Record<string, Record<string, unknown>> = {};
  if (snapshot.styles && typeof snapshot.styles === "object") {
    let count = 0;
    for (const [k, v] of Object.entries(snapshot.styles)) {
      if (count >= MAX_STYLES) break;
      if (ID_RE.test(k) && v && typeof v === "object" && !Array.isArray(v)) {
        styles[k] = v as Record<string, unknown>;
        count += 1;
      }
    }
  }

  const resources: WorkbookResource[] = [];
  if (Array.isArray(snapshot.resources)) {
    let totalBytes = 0;
    for (const res of snapshot.resources) {
      if (!res || res.name !== DRAWING_RESOURCE_NAME || typeof res.data !== "string" || !res.data) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(res.data);
      } catch {
        continue;
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
      const filtered: Record<string, unknown> = {};
      for (const [subId, val] of Object.entries(parsed as Record<string, unknown>)) {
        const savedId = rawToSavedId.get(subId);
        if (savedId) filtered[savedId] = val;
      }
      if (Object.keys(filtered).length === 0) continue;
      const data = JSON.stringify(filtered);
      totalBytes += data.length;
      if (totalBytes > MAX_WORKBOOK_RESOURCE_BYTES) {
        throw new Error("Ukuran gambar pada workbook melebihi batas. Hapus atau perkecil gambar.");
      }
      resources.push({ name: DRAWING_RESOURCE_NAME, data });
    }
  }

  const rawName = String(snapshot.name ?? "").trim();
  const wbName = rawName && rawName.length <= 120 && !/[\r\n\0]/.test(rawName) ? rawName : DEFAULT_WORKBOOK_NAME;
  const wbId = typeof snapshot.id === "string" && ID_RE.test(snapshot.id) ? snapshot.id : DEFAULT_WORKBOOK_ID;

  return {
    workbook: {
      id: wbId,
      name: wbName,
      sheetOrder: customSheetOrder,
      sheets: customSheets,
      styles,
      ...(resources.length > 0 ? { resources } : {}),
    },
    revision,
  };
}

/**
 * Guard Univer `BeforeCommandExecute` events so linked sheets stay strictly read-only
 * and non-owner viewers cannot mutate any sheet.
 */
export function isProtectedLinkedCommand(
  commandId: string,
  targetSheetId: string | undefined,
  linkedIds: ReadonlySet<string>,
  canEditWorkbook: boolean,
): boolean {
  if (!canEditWorkbook) {
    return STRUCTURAL_WRITE_COMMANDS.has(commandId) || SHEET_MUTATION_COMMANDS.has(commandId);
  }
  if (!targetSheetId) return false;
  if (!isLinkedSheetId(targetSheetId, linkedIds)) return false;
  return SHEET_MUTATION_COMMANDS.has(commandId);
}

export type OfficialCellDetail = {
  sheetName: string;
  source?: string;
  method?: string;
  column: string;
  row: number;
  period: string;
  timezone: string;
  value: string;
  formula: string;
  readOnly: boolean;
};

/** Panel metadata for a cell on a server-owned linked sheet. */
export function describeOfficialCell(
  descriptor: LinkedSheetDescriptor,
  row: number,
  column: number,
  rawValue: unknown,
  rangeFormula: string,
): OfficialCellDetail {
  const cell = descriptor.cellData?.[row]?.[column];
  const serverValue = descriptor.source_label ? cell?.v : rawValue;
  const method = row === 0 ? "Judul kolom proyeksi." :
    (column === 2 ? descriptor.value_methods?.[row - 1] : undefined) ?? descriptor.column_methods?.[column];
  const value =
    serverValue === null || serverValue === undefined
      ? ""
      : typeof serverValue === "object"
        ? JSON.stringify(serverValue)
        : String(serverValue);
  return {
    sheetName: descriptor.name,
    ...(descriptor.source_label ? { source: descriptor.source_label } : {}),
    ...(descriptor.column_methods && method ? { method } : {}),
    column: descriptor.columns[column] ?? `Kolom ${column + 1}`,
    row: row + 1,
    period: descriptor.period?.date ?? descriptor.snapshot_at ?? "",
    timezone: descriptor.period?.timezone ?? "",
    value,
    formula: descriptor.source_label ? cell?.f ?? "" : rangeFormula || cell?.f || "",
    readOnly: descriptor.read_only || descriptor.server_owned,
  };
}
