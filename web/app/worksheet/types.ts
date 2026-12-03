import type { IWorkbookData } from "@univerjs/presets";

export type SpreadsheetSaveState = "idle" | "unsaved" | "saving" | "saved" | "error";

export type SpreadsheetSyncState = "not_integrated" | "connected" | "syncing" | "error";

export type SpreadsheetExportFormat = "xlsx" | "csv";

export type SpreadsheetExportState = "idle" | "exporting" | "error" | "not_integrated";

export type WorksheetKind = "linked" | "custom";

export interface WorksheetTabDef {
  id: string;
  name: string;
  kind: WorksheetKind;
  columns: string[];
  description: string;
}

/**
 * Handover contract for future backend integration (Business Studio data,
 * linked worksheets, workbook persistence, autosave, real-time sync, export).
 */
export interface SpreadsheetIntegrationContract {
  workbookId: string;
  workbookName: string;
  isReadOnlyLinked: boolean;
  saveState: SpreadsheetSaveState;
  syncState: SpreadsheetSyncState;
  exportState: SpreadsheetExportState;
  onSyncRequest?: () => Promise<void>;
  onExportRequest?: (format: SpreadsheetExportFormat, snapshot: IWorkbookData) => Promise<void>;
}
