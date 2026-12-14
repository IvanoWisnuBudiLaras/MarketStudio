"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { DropdownMenu, DropdownMenuRadioGroup, DropdownMenuRadioItem } from "@astryxdesign/core/DropdownMenu";
import {
  ChevronDown,
  Cloud,
  Download,
  FileSpreadsheet,
  ArrowLeftRight,
  Maximize2,
  Minimize2,
  Upload,
  WrapText,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
} from "lucide-react";
import { createUniver, LocaleType, type ICellData, type IWorkbookData } from "@univerjs/presets";
import { UniverSheetsDrawingPlugin } from "@univerjs/sheets-drawing";
import "@univerjs/sheets-drawing/facade";
import { UniverSheetsDrawingUIPlugin } from "@univerjs/sheets-drawing-ui";
import { UniverDrawingUIPlugin } from "@univerjs/drawing-ui";
import { UniverDocsDrawingPlugin } from "@univerjs/docs-drawing";
import drawingEnUS from "@univerjs/sheets-drawing-ui/locale/en-US";
import drawingUiEnUS from "@univerjs/drawing-ui/locale/en-US";

const UNIVER_EN_US = { ...enUS, ...drawingEnUS, ...drawingUiEnUS };
import { BaseFunction, ErrorType, ErrorValueObject, UniverSheetsCorePreset } from "@univerjs/preset-sheets-core";
import enUS from "@univerjs/preset-sheets-core/locales/en-US";
import "@univerjs/preset-sheets-core/lib/index.css";
import { api, ApiError } from "../client";
import { ContextualHint } from "../onboarding/ContextualHint";
import { useTheme } from "../theme";
import { buildUniverTheme, UNIVER_PRESET_PALETTES } from "./univer-theme";
import { csvField } from "./csv";
import { CatalogGrid } from "./catalog-grid";
import { TransactionGrid } from "./transaction-grid";
import {
  EMPTY_FORMULA_CONTEXT,
  MARKETSTUDIO_FORMULAS,
  buildFormulaContext,
  evaluateMarketStudioFunction,
  marketStudioFunctionInfo,
  type FormulaContext,
} from "./formula-context";
import { labelUniverControls } from "./univer-accessibility";
import {
  LEGACY_SHEET_ID,
  MAX_ROWS,
  MAX_COLUMNS,
  MAX_TOTAL_CELLS,
  buildUniverLegacyWorksheet,
  buildUniverWorkbookFromResponse,
  collectLinkedSheetIds,
  describeOfficialCell,
  extractCustomWorkbookForSave,
  extractLegacyWorksheetCells,
  getFirstCustomSheetId,
  hasLegacyWorksheetCells,
  isLinkedSheetId,
  isProtectedLinkedCommand,
  pickExportSheets,
  toLegacyWorksheetApiPath,
  toWorkbookApiPath,
  type LegacyWorksheetDocument,
  type WorkbookDocumentResponse,
} from "./workbook-adapter";
import type {
  SpreadsheetExportFormat,
  SpreadsheetExportState,
  SpreadsheetSaveState,
  SpreadsheetSyncState,
} from "./types";

type ConfirmTarget = "legacy" | "workbook" | null;

type WorkbookEntry = { workbook_id: string; display_name: string; workbook_kind: "template" | "custom" };
type WorkbookList = { workbooks: WorkbookEntry[]; can_edit: boolean };

const AUTOSAVE_DEBOUNCE_MS = 15_000;

class DisabledExternalFormula extends BaseFunction {
  calculate() {
    return ErrorValueObject.create(ErrorType.NAME);
  }
}

export default function Worksheet({
  path,
  token,
  reportSummary,
  actorId = "",
}: {
  path: string;
  token: string;
  reportSummary?: string;
  actorId?: string;
}) {
  const { preset, resolvedMode, primaryColor } = useTheme();
  const workspaceId = /^workspaces\/([^/]+)\/workbook(?:[?]|$)/.exec(path)?.[1];
  const hostRef = useRef<HTMLDivElement>(null);
  const workbookDocRef = useRef<WorkbookDocumentResponse | null>(null);
  const univerApiRef = useRef<ReturnType<typeof createUniver>["univerAPI"] | null>(null);
  const formulaContextRef = useRef<FormulaContext>(EMPTY_FORMULA_CONTEXT);
  const snapshotRef = useRef<(() => Promise<{ snapshot: IWorkbookData; generation: number }>) | null>(null);
  const syncLinkedSheetsRef = useRef<((fixedCost: string) => Promise<string>) | null>(null);
  const syncingRef = useRef(false);
  const linkedIdsRef = useRef<Set<string>>(new Set());
  const revisionRef = useRef<number>(0);
  const savingRef = useRef(false);
  const changeGenerationRef = useRef(0);
  const persistedGenerationRef = useRef(0);
  const baselineRef = useRef("");
  const sessionSeqRef = useRef(0);
  const activeSessionRef = useRef(0);
  const canEditRef = useRef(false);
  const mountedRef = useRef(true);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const conflictRef = useRef(false);
  const confirmSwitchRef = useRef<ConfirmTarget>(null);
  const confirmResetRef = useRef(false);

  const [attempt, setAttempt] = useState(0);
  const [sheetListOpen, setSheetListOpen] = useState(false);
  const [sheetSelector, setSheetSelector] = useState<{
    active: string;
    sheets: { id: string; name: string; hidden: boolean; disabled: boolean }[];
    select: (id: string) => void;
  } | null>(null);
  const [ready, setReady] = useState(false);
  const [canEdit, setCanEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [hasLegacy, setHasLegacy] = useState(false);
  const [legacyProbeError, setLegacyProbeError] = useState("");
  const [probingLegacy, setProbingLegacy] = useState(false);
  const [confirmSwitch, setConfirmSwitch] = useState<ConfirmTarget>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [legacyModeForPath, setLegacyModeForPath] = useState<string | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exportSheetPick, setExportSheetPick] = useState<{ all: string[]; selected: string[] } | null>(null);
  const [notice, setNotice] = useState("");
  const [formulaDocsOpen, setFormulaDocsOpen] = useState(false);
  const [officialCell, setOfficialCell] = useState<{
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
  } | null>(null);
  const [unavailableSheets, setUnavailableSheets] = useState<string[]>([]);
  const [truncationNotices, setTruncationNotices] = useState<string[]>([]);
  const [bepFixedCost, setBepFixedCost] = useState("");
  const [bepPanelOpen, setBepPanelOpen] = useState(true);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [saveState, setSaveState] = useState<SpreadsheetSaveState>("idle");
  const [syncState, setSyncState] = useState<SpreadsheetSyncState>("not_integrated");
  const [exportState, setExportState] = useState<SpreadsheetExportState>("idle");
  const [importing, setImporting] = useState(false);
  const importInputRef = useRef<HTMLInputElement>(null);
  const [pendingImport, setPendingImport] = useState<{
    fileName: string;
    overlap: string[];
    snapshot: {
      sheetOrder: string[];
      sheets: Record<string, { name: string; cellData: Record<string, Record<string, ICellData>> }>;
    };
    limitations: string[];
  } | null>(null);
  const [importSummary, setImportSummary] = useState<{
    fileName: string;
    mode: string;
    applied: number;
    notes: string[];
  } | null>(null);

  conflictRef.current = conflict;
  confirmSwitchRef.current = confirmSwitch;
  confirmResetRef.current = confirmReset;

  const defaultPath = toWorkbookApiPath(path);
  const catalogPath = `${defaultPath}s`;
  const [workbookCatalog, setWorkbookCatalog] = useState<WorkbookList | null>(null);
  const [workbookSelection, setWorkbookSelection] = useState({ path: "", id: "default" });
  const selectedWorkbook = workbookSelection.path === path ? workbookSelection.id : "default";
  const catalogScope = useRef("");
  catalogScope.current = `${path}:${actorId}`;
  const [manageWorkbook, setManageWorkbook] = useState<"new" | "rename" | "duplicate" | null>(null);
  const [catalogBusy, setCatalogBusy] = useState(false);
  const [catalogError, setCatalogError] = useState("");
  const workbookPreference = actorId ? `marketstudio.worksheet.workbook:${actorId}:${path}` : "";
  const apiPath = selectedWorkbook === "default" ? defaultPath : `${defaultPath}?workbook_id=${selectedWorkbook}`;
  const legacyPath = toLegacyWorksheetApiPath(path);
  const isLegacyMode = selectedWorkbook === "default" && legacyModeForPath === apiPath;
  const catalogReady = workbookCatalog !== null || catalogError !== "";
  const selectedEntry = workbookCatalog?.workbooks.find((entry) => entry.workbook_id === selectedWorkbook);
  const selectedKind = selectedEntry?.workbook_kind;

  useEffect(() => {
    let current = true;
    setWorkbookCatalog(null);
    setWorkbookSelection({ path, id: "default" });
    setManageWorkbook(null);
    setCatalogBusy(false);
    setCatalogError("");
    void api<{ item: WorkbookList }>(catalogPath, token).then(({ item }) => {
      if (!current) return;
      setWorkbookCatalog(item);
      try {
        const previous = workbookPreference ? localStorage.getItem(workbookPreference) : null;
        if (previous && item.workbooks.some((entry) => entry.workbook_id === previous)) setWorkbookSelection({ path, id: previous });
      } catch {
        // A blocked preference store does not prevent workbook access.
      }
    }).catch(() => {
      if (current) setCatalogError("Daftar workbook tidak dapat dimuat.");
    });
    return () => { current = false; };
  }, [catalogPath, path, token, workbookPreference]);

  function selectWorkbook(id: string) {
    setWorkbookSelection({ path, id });
    setManageWorkbook(null);
    try {
      if (workbookPreference) localStorage.setItem(workbookPreference, id);
    } catch {
      // A blocked preference store does not prevent switching.
    }
  }

  async function submitWorkbookName(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!workbookCatalog || catalogBusy || changeGenerationRef.current !== persistedGenerationRef.current) return;
    const fields = new FormData(event.currentTarget);
    const create = manageWorkbook !== "rename";
    const name = String(fields.get("name") ?? "").trim();
    const kind = fields.get("kind") === "template" ? "template" : "custom";
    const scope = catalogScope.current;
    setCatalogBusy(true);
    setCatalogError("");
    try {
      const { item } = await api<{ item: WorkbookEntry }>(
        create ? catalogPath : `${catalogPath}?workbook_id=${selectedWorkbook}`, token,
        { name, kind, ...(manageWorkbook === "duplicate" ? { source_workbook_id: selectedWorkbook } : {}) },
        undefined, create ? "POST" : "PUT",
      );
      if (!mountedRef.current || scope !== catalogScope.current) return;
      setWorkbookCatalog({
        ...workbookCatalog,
        workbooks: create ? [...workbookCatalog.workbooks, item]
          : workbookCatalog.workbooks.map((entry) => entry.workbook_id === item.workbook_id
            ? { ...entry, display_name: item.display_name } : entry),
      });
      if (changeGenerationRef.current === persistedGenerationRef.current) selectWorkbook(item.workbook_id);
      else setManageWorkbook(null);
    } catch (error) {
      if (scope === catalogScope.current) setCatalogError(error instanceof Error ? error.message : "Workbook tidak dapat disimpan.");
    } finally {
      if (scope === catalogScope.current) setCatalogBusy(false);
    }
  }

  const clearAutosaveTimer = useCallback(() => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = undefined;
    }
  }, []);

  const scheduleAutosave = useCallback((sessionId: number) => {
    clearAutosaveTimer();
    saveTimerRef.current = setTimeout(() => {
      if (activeSessionRef.current !== sessionId || savingRef.current || conflictRef.current || confirmSwitchRef.current || confirmResetRef.current) return;
      void saveRef.current({ isAutosave: true });
    }, AUTOSAVE_DEBOUNCE_MS);
  }, [clearAutosaveTimer]);

  const markDirty = useCallback((sessionId: number) => {
    changeGenerationRef.current += 1;
    setSaveState("unsaved");
    scheduleAutosave(sessionId);
  }, [scheduleAutosave]);

  const save = useCallback(
    async (opts?: { isAutosave?: boolean }) => {
      if (savingRef.current || !snapshotRef.current || !canEditRef.current) return;
      clearAutosaveTimer();
      const sessionId = activeSessionRef.current;
      const expectedRevision = revisionRef.current;
      const targetPath = isLegacyMode ? legacyPath : apiPath;
      const modeWasLegacy = isLegacyMode;
      const linkedIdsAtStart = linkedIdsRef.current;
      const snapFn = snapshotRef.current;

      savingRef.current = true;
      setBusy(true);
      setSaveState("saving");
      setConfirmSwitch(null);
      setError("");
      if (!opts?.isAutosave) setMessage("");
      setConflict(false);
      try {
        const { snapshot: snap, generation } = await snapFn();
        if (activeSessionRef.current !== sessionId || !mountedRef.current) return;
        const body = modeWasLegacy
          ? { cells: extractLegacyWorksheetCells(snap), revision: expectedRevision }
          : extractCustomWorkbookForSave(snap, expectedRevision, linkedIdsAtStart);
        const savedBaseline = modeWasLegacy
          ? JSON.stringify((body as { cells: unknown }).cells)
          : JSON.stringify((body as { workbook: unknown }).workbook);
        const { item } = await api<{ item: { revision: number } }>(targetPath, token, body, undefined, "PUT");
        if (activeSessionRef.current !== sessionId || !mountedRef.current) return;
        revisionRef.current = item.revision;
        baselineRef.current = savedBaseline;
        persistedGenerationRef.current = generation;
        if (changeGenerationRef.current === generation) {
          setSaveState("saved");
          if (!opts?.isAutosave) setMessage("Lembar kerja tersimpan.");
        } else {
          setSaveState("unsaved");
          scheduleAutosave(sessionId);
        }
      } catch (failure) {
        if (activeSessionRef.current !== sessionId || !mountedRef.current) return;
        setSaveState("error");
        if (failure instanceof ApiError) {
          if (failure.status === 409) setConflict(true);
          setError(failure.message);
        } else {
          setError(
            failure instanceof Error && failure.message
              ? failure.message
              : "Penyimpanan gagal. Coba simpan kembali.",
          );
        }
      } finally {
        if (activeSessionRef.current === sessionId && mountedRef.current) {
          savingRef.current = false;
          setBusy(false);
        }
      }
    },
    [apiPath, clearAutosaveTimer, isLegacyMode, legacyPath, scheduleAutosave, token],
  );

  const saveRef = useRef(save);
  saveRef.current = save;

  useEffect(() => {
    mountedRef.current = true;
    const stopLabeling = hostRef.current ? labelUniverControls(hostRef.current) : undefined;
    return () => {
      mountedRef.current = false;
      clearAutosaveTimer();
      stopLabeling?.();
    };
  }, [clearAutosaveTimer]);

  useEffect(() => {
    if (!catalogReady) return;
    let active = true;
    const sessionId = ++sessionSeqRef.current;
    activeSessionRef.current = sessionId;
    const isCurrent = () => active && activeSessionRef.current === sessionId;

    clearAutosaveTimer();
    let dispose: (() => void) | undefined;
    formulaContextRef.current = EMPTY_FORMULA_CONTEXT;
    const container = document.createElement("div");
    container.style.height = "100%";
    container.style.width = "100%";
    container.style.position = "relative";
    hostRef.current?.append(container);

    setReady(false);
    setSyncState("not_integrated");
    setSheetSelector(null);
    setSheetListOpen(false);
    setUnavailableSheets([]);
    setTruncationNotices([]);
    setBepFixedCost("");
    changeGenerationRef.current = 0;
    persistedGenerationRef.current = 0;
    savingRef.current = false;
    setBusy(false);
    setConflict(false);
    setConfirmSwitch(null);
    setLegacyProbeError("");
    setProbingLegacy(false);
    setSaveState("idle");
    canEditRef.current = false;
    baselineRef.current = "";
    if (!isLegacyMode) setHasLegacy(false);

    const loadWorkbook = async () => {
      if (isLegacyMode) {
        const { item } = await api<{ item: LegacyWorksheetDocument }>(legacyPath, token);
        if (!isCurrent()) return;
        const { univer, univerAPI } = createUniver({
          locale: LocaleType.EN_US,
          locales: { [LocaleType.EN_US]: UNIVER_EN_US },
          presets: [
            UniverSheetsCorePreset({
              formula: { function: [[DisabledExternalFormula, "IMAGE"], [DisabledExternalFormula, "HYPERLINK"]] },
              container,
              header: false,
              toolbar: false,
              footer: false,
              contextMenu: false,
              disableAutoFocus: true,
            }),
          ],
        });
        univerApiRef.current = univerAPI;
        univerAPI.setTheme(buildUniverTheme(preset, primaryColor));
        univerAPI.toggleDarkMode(resolvedMode === "dark");

        workbookDocRef.current = null;
        setOfficialCell(null);
        const workbook = univerAPI.createWorkbook(buildUniverLegacyWorksheet(item));
        workbook.setEditable(item.can_edit);
        const commandGuard = univerAPI.addEvent(univerAPI.Event.BeforeCommandExecute, (event) => {
          if (!item.can_edit && isProtectedLinkedCommand(event.id, LEGACY_SHEET_ID, new Set(), false)) {
            event.cancel = true;
          }
        });
        const valueSub = univerAPI.addEvent(univerAPI.Event.SheetValueChanged, () => {
          if (!isCurrent() || !item.can_edit) return;
          markDirty(sessionId);
        });
        dispose = () => {
          clearAutosaveTimer();
          valueSub?.dispose?.();
          commandGuard.dispose();
          univerApiRef.current = null;
          univer.dispose();
        };
        snapshotRef.current = async () => {
          if (workbook.isCellEditing() && !(await workbook.endEditingAsync())) {
            throw new Error("Active cell edit could not be committed.");
          }
          return { snapshot: workbook.save(), generation: changeGenerationRef.current };
        };
        baselineRef.current = JSON.stringify(extractLegacyWorksheetCells(workbook.save()));
        revisionRef.current = item.revision;
        canEditRef.current = item.can_edit;
        setHasLegacy(true);
        setCanEdit(item.can_edit);
        setSaveState("saved");
        setReady(true);
        return;
      }

      const [wbResult, legacyProbe] = await Promise.allSettled([
        api<{ item: WorkbookDocumentResponse }>(apiPath, token),
        selectedWorkbook === "default"
          ? api<{ item: LegacyWorksheetDocument }>(legacyPath, token)
          : Promise.resolve(null),
      ]);
      if (!isCurrent()) return;
      if (wbResult.status === "rejected") {
        throw wbResult.reason;
      }
      const { item } = wbResult.value;
      workbookDocRef.current = item;
      setUnavailableSheets((item.linked_sheets ?? []).filter((sheet) => !sheet.materialized).map((sheet) => sheet.name));
      if (legacyProbe.status === "fulfilled") {
        setHasLegacy(hasLegacyWorksheetCells(legacyProbe.value?.item?.cells));
        setLegacyProbeError("");
      } else {
        setHasLegacy(false);
        const probeErr = legacyProbe.reason;
        setLegacyProbeError(
          probeErr instanceof ApiError && probeErr.message
            ? `Gagal memeriksa lembar lama: ${probeErr.message}`
            : "Gagal memeriksa data lembar kerja versi sebelumnya.",
        );
      }

      const linkedIds = collectLinkedSheetIds(item);
      linkedIdsRef.current = linkedIds;
      const pal = UNIVER_PRESET_PALETTES[preset];

      // Satu kali ambil konteks usaha; fungsi MS_* membaca cache ini, bukan API per sel.
      const workspacePath = path.replace(/\/workbook(?=$|\?)/, "");
      const [offeringsResult, dailyReportResult] = await Promise.allSettled([
        api<{ items: unknown[] }>(`${workspacePath}/offerings`, token),
        api<{ report: unknown }>(`${workspacePath}/reports/daily`, token),
      ]);
      if (!isCurrent()) return;
      formulaContextRef.current = buildFormulaContext(
        offeringsResult.status === "fulfilled" ? offeringsResult.value : null,
        dailyReportResult.status === "fulfilled" ? dailyReportResult.value : null,
      );

      const { univer, univerAPI } = createUniver({
        locale: LocaleType.EN_US,
        locales: { [LocaleType.EN_US]: UNIVER_EN_US },
        presets: [
          UniverSheetsCorePreset({
              formula: { function: [[DisabledExternalFormula, "IMAGE"], [DisabledExternalFormula, "HYPERLINK"]] },
            container,
            header: true,
            toolbar: true,
            footer: {
              sheetBar: true,
              statisticBar: true,
              menus: true,
              zoomSlider: true,
            },
            contextMenu: true,
            disableAutoFocus: true,
          }),
        ],
        plugins: [
          UniverSheetsDrawingPlugin,
          UniverSheetsDrawingUIPlugin,
          UniverDrawingUIPlugin,
          UniverDocsDrawingPlugin,
        ],
      });

      univerApiRef.current = univerAPI;
      univerAPI.setTheme(buildUniverTheme(preset, primaryColor));
      univerAPI.toggleDarkMode(resolvedMode === "dark");
      if (process.env.NEXT_PUBLIC_MARKETSTUDIO_ENV === "development") {
        (window as unknown as { __marketstudioUniverAPI?: typeof univerAPI }).__marketstudioUniverAPI = univerAPI;
      }

      const formulaEngine = univerAPI.getFormula();
      for (const formula of MARKETSTUDIO_FORMULAS) {
        formulaEngine.registerFunction(
          formula.name,
          (...args) => evaluateMarketStudioFunction(formula.name, args, formulaContextRef.current),
          { description: marketStudioFunctionInfo(formula) },
        );
      }

      const workbook = univerAPI.createWorkbook(
        buildUniverWorkbookFromResponse(item, {
          tabColors: { linkedTab: pal.linkedTab, customTab: pal.customTab },
        }),
      );
      const firstCustomId = getFirstCustomSheetId(item);
      if (firstCustomId) {
        const navigationKey = actorId ? `marketstudio.worksheet.active:${actorId}:${apiPath}` : "";
        let savedId: string | null = null;
        try {
          if (navigationKey) savedId = localStorage.getItem(navigationKey);
        } catch {
          // The editor remains usable when the browser blocks local storage.
        }
        const preferred = savedId ? workbook.getSheetBySheetId(savedId) : null;
        const active = preferred && !preferred.isSheetHidden() ? preferred : workbook.getSheetBySheetId(firstCustomId);
        if (active && !active.isSheetHidden()) workbook.setActiveSheet(active);
      }

      workbook.setEditable(item.can_edit);

      canEditRef.current = item.can_edit;
      const canUnhide = (id: string) => canEditRef.current && !linkedIds.has(id)
        && workbook.getWorkbookPermission().getPoint(univerAPI.Enum.WorkbookPermissionPoint.HideSheet);
      const selectSheet = (id: string) => {
        if (!isCurrent()) return;
        const sheet = workbook.getSheetBySheetId(id);
        if (!sheet || sheet.getHiddenState() === univerAPI.Enum.WorksheetHiddenState.VERY_HIDDEN) return;
        if (sheet.isSheetHidden()) {
          if (canUnhide(id)) sheet.showSheet();
        } else {
          workbook.setActiveSheet(sheet);
        }
      };
      const syncSheetSelector = () => {
        if (!isCurrent()) return;
        setSheetSelector({
          active: workbook.getActiveSheet()?.getSheetId() ?? "",
          sheets: workbook.getSheets()
            .filter((sheet) => sheet.getHiddenState() !== univerAPI.Enum.WorksheetHiddenState.VERY_HIDDEN)
            .map((sheet) => ({
              id: sheet.getSheetId(),
              name: sheet.getSheetName(),
              hidden: sheet.isSheetHidden(),
              disabled: sheet.isSheetHidden() && !canUnhide(sheet.getSheetId()),
            })),
          select: selectSheet,
        });
      };
      const sheetSubscriptions = [
        univerAPI.Event.SheetCreated,
        univerAPI.Event.SheetDeleted,
        univerAPI.Event.SheetMoved,
        univerAPI.Event.SheetNameChanged,
        univerAPI.Event.SheetHideChanged,
      ].map((event) => univerAPI.addEvent(event, () => {
        syncSheetSelector();
        if (isCurrent() && snapshotRef.current && canEditRef.current) markDirty(sessionId);
      }));
      sheetSubscriptions.push(univerAPI.addEvent(univerAPI.Event.ActiveSheetChanged, () => {
        if (!isCurrent()) return;
        syncSheetSelector();
        const activeId = workbook.getActiveSheet()?.getSheetId();
        if (!actorId || !activeId) return;
        try {
          localStorage.setItem(`marketstudio.worksheet.active:${actorId}:${apiPath}`, activeId);
        } catch {
          // Browser preferences are optional.
        }
      }));
      syncSheetSelector();


      const commandGuard = univerAPI.addEvent(univerAPI.Event.BeforeCommandExecute, (event) => {
        // Keep Univer's "Unhide" context action wired to the replacement menu.
        if (event.id === "ui-sheet.command.show-menu-list") {
          event.cancel = true;
          if (isCurrent()) queueMicrotask(() => { if (isCurrent()) setSheetListOpen(true); });
          return;
        }
        const params = event.params as { subUnitId?: string } | undefined;
        const targetSheetId = params?.subUnitId ?? workbook.getActiveSheet()?.getSheetId();
        if (isProtectedLinkedCommand(event.id, targetSheetId, linkedIds, canEditRef.current)) {
          event.cancel = true;
          if (isCurrent() && canEditRef.current && targetSheetId && isLinkedSheetId(targetSheetId, linkedIds)) {
            setMessage("Sheet terhubung Business Studio bersifat baca-saja.");
          }
        }
      });

      let applyingLinkedProjection = false;
      const valueSub = univerAPI.addEvent(univerAPI.Event.SheetValueChanged, () => {
        if (!isCurrent() || applyingLinkedProjection || !canEditRef.current) return;
        markDirty(sessionId);
      });

      const dimensionSub = univerAPI.addEvent(univerAPI.Event.CommandExecuted, (event) => {
        const sheetId = event.params?.subUnitId;
        if (
          !isCurrent() || !snapshotRef.current || !canEditRef.current
          || typeof sheetId !== "string" || linkedIds.has(sheetId)
        ) return;
        if (
          event.id === "sheet.mutation.set-worksheet-row-height"
          || event.id === "sheet.mutation.set-worksheet-row-is-auto-height"
          || event.id === "sheet.mutation.set-worksheet-col-width"
        ) markDirty(sessionId);
      });

      dispose = () => {
        clearAutosaveTimer();
        valueSub?.dispose?.();
        dimensionSub.dispose();
        sheetSubscriptions.forEach((subscription) => subscription.dispose());
        commandGuard.dispose();
        univerApiRef.current = null;
        univer.dispose();
      };

      for (const sheet of workbook.getSheets()) {
        if (isLinkedSheetId(sheet.getSheetId(), linkedIds)) {
          try {
            const perm = sheet.getWorksheetPermission();
            if (!perm.isProtected()) {
              await perm.protect({ name: "Sheet terhubung Business Studio (Baca-saja)" });
            }
            await perm.setReadOnly();
            await perm.setPoint(univerAPI.Enum.WorksheetPermissionPoint.SelectProtectedCells, true);
            await perm.setPoint(univerAPI.Enum.WorksheetPermissionPoint.Copy, true);
          } catch {
            // BeforeCommandExecute guard remains active synchronously.
          }
        }
      }
      if (!isCurrent()) return;

      snapshotRef.current = async () => {
        if (workbook.isCellEditing() && !(await workbook.endEditingAsync())) {
          throw new Error("Active cell edit could not be committed.");
        }
        return { snapshot: workbook.save(), generation: changeGenerationRef.current };
      };
      const updateLinkedNotices = (doc: WorkbookDocumentResponse) => {
        workbookDocRef.current = doc;
        setUnavailableSheets(doc.linked_sheets.filter((sheet) => !sheet.materialized).map((sheet) => sheet.name));
        setTruncationNotices(doc.linked_sheets.filter((sheet) => sheet.truncated).map(
          (sheet) => `${sheet.name}: ${sheet.returned_rows} dari ${sheet.total_rows} baris`,
        ));
      };
      updateLinkedNotices(item);

      syncLinkedSheetsRef.current = async (fixedCost) => {
        const latestPath = fixedCost === "" ? apiPath : `${apiPath}${apiPath.includes("?") ? "&" : "?"}bep_fixed_cost_idr=${encodeURIComponent(fixedCost)}`;
        const { item: latest } = await api<{ item: WorkbookDocumentResponse }>(latestPath, token).catch((failure) => {
          if (isCurrent() && failure instanceof ApiError && [401, 403, 404].includes(failure.status)) {
            canEditRef.current = false;
            clearAutosaveTimer();
            workbook.setEditable(false);
            setCanEdit(false);
            syncSheetSelector();
          }
          throw failure;
        });
        if (!isCurrent()) return "";
        let uncommittedEdit = false;
        if (!latest.can_edit && workbook.isCellEditing()) {
          uncommittedEdit = !(await workbook.endEditingAsync());
          if (!isCurrent()) return "";
        }
        canEditRef.current = latest.can_edit;
        if (!latest.can_edit) clearAutosaveTimer();
        workbook.setEditable(latest.can_edit);
        setCanEdit(latest.can_edit);
        syncSheetSelector();

        const next = buildUniverWorkbookFromResponse(latest);
        const previous = structuredClone(workbook.save());
        const updates = Array.from(linkedIds, (sheetId) => {
          const sheet = workbook.getSheetBySheetId(sheetId);
          const nextSheet = next.sheets?.[sheetId];
          if (!sheet || !nextSheet) throw new Error("Proyeksi lembar terhubung tidak lengkap.");
          const rowCount = sheet.getMaxRows();
          const before = previous.sheets?.[sheetId]?.cellData ?? {};
          const after = nextSheet.cellData ?? {};
          const replace = (from: typeof before, to: typeof after) => {
            const cells: Record<string, Record<string, unknown>> = {};
            for (const [row, values] of Object.entries(from)) {
              cells[row] = Object.fromEntries(Object.keys(values).map((col) => [col, null]));
            }
            for (const [row, values] of Object.entries(to)) cells[row] = { ...cells[row], ...values };
            return cells;
          };
          const apply = (cellValue: ReturnType<typeof replace>) => {
            if (!univerAPI.syncExecuteCommand("sheet.mutation.set-range-values", {
              unitId: workbook.getId(), subUnitId: sheetId, cellValue, isOverrideStyle: true,
            })) throw new Error("Proyeksi lembar terhubung gagal diperbarui.");
          };
          const staged = replace(before, after);
          const restore = replace(after, before);
          const resize = (rows: number) => {
            if (!univerAPI.syncExecuteCommand("sheet.mutation.set-worksheet-row-count", {
              unitId: workbook.getId(), subUnitId: sheetId, rowCount: rows,
            })) throw new Error("Ukuran lembar terhubung gagal diperbarui.");
          };
          return {
            apply() {
              if (nextSheet.rowCount && rowCount < nextSheet.rowCount) resize(nextSheet.rowCount);
              apply(staged);
            },
            rollback() {
              try {
                apply(restore);
              } finally {
                if (sheet.getMaxRows() !== rowCount) resize(rowCount);
              }
            },
          };
        });
        let applied = 0;
        applyingLinkedProjection = true;
        try {
          for (const update of updates) {
            applied += 1;
            update.apply();
          }
        } catch (failure) {
          let rollbackFailed = false;
          while (applied > 0) {
            try {
              updates[--applied].rollback();
            } catch {
              rollbackFailed = true;
            }
          }
          if (rollbackFailed) throw new Error("Data terhubung mungkin belum lengkap. Sinkronkan ulang sebelum menggunakannya.");
          throw failure;
        } finally {
          applyingLinkedProjection = false;
        }
        updateLinkedNotices(latest);
        if (uncommittedEdit) return "Izin tulis dicabut. Edit sel belum tersimpan.";
        if (!latest.can_edit && changeGenerationRef.current > persistedGenerationRef.current) {
          return "Izin tulis dicabut. Perubahan lokal belum tersimpan.";
        }
        return "Data terhubung diperbarui.";
      };
      setSyncState("connected");
      baselineRef.current = JSON.stringify(
        extractCustomWorkbookForSave(workbook.save(), 0, linkedIds).workbook,
      );
      revisionRef.current = item.revision;
      canEditRef.current = item.can_edit;
      setCanEdit(item.can_edit);
      setSaveState("saved");
      setReady(true);
    };

    loadWorkbook().catch((failure) => {
      if (isCurrent()) {
        setError(failure instanceof ApiError ? failure.message : "Lembar kerja gagal dimuat.");
        setSaveState("error");
      }
    });
    return () => {
      active = false;
      activeSessionRef.current = 0;
      clearAutosaveTimer();
      univerApiRef.current = null;
      snapshotRef.current = null;
      syncLinkedSheetsRef.current = null;
      syncingRef.current = false;
      queueMicrotask(() => {
        dispose?.();
        container.remove();
      });
    };
  }, [actorId, apiPath, catalogReady, clearAutosaveTimer, selectedWorkbook, legacyPath, markDirty, path, token, attempt, isLegacyMode]);

  useEffect(() => {
    const univerAPI = univerApiRef.current;
    if (!univerAPI) return;
    univerAPI.setTheme(buildUniverTheme(preset, primaryColor));
    univerAPI.toggleDarkMode(resolvedMode === "dark");
  }, [preset, resolvedMode, primaryColor]);

  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFullscreen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fullscreen]);

  function inspectOfficialCell() {
    window.setTimeout(() => {
      const doc = workbookDocRef.current;
      const api = univerApiRef.current;
      if (!doc || !api) {
        setOfficialCell(null);
        return;
      }
      const workbook = api.getActiveWorkbook();
      const sheet = workbook?.getActiveSheet();
      const range = sheet?.getActiveRange();
      if (!sheet || !range) {
        setOfficialCell(null);
        return;
      }
      const descriptor = doc.linked_sheets.find((entry) => entry.id === sheet.getSheetId());
      if (!descriptor) {
        setOfficialCell(null);
        return;
      }
      setOfficialCell(describeOfficialCell(descriptor, range.getRow(), range.getColumn(), range.getValue(), range.getFormula()));
    }, 0);
  }

  async function retryLegacyProbe() {
    if (savingRef.current || busy || probingLegacy || isLegacyMode) return;
    const sessionId = activeSessionRef.current;
    setProbingLegacy(true);
    try {
      const { item } = await api<{ item: LegacyWorksheetDocument }>(legacyPath, token);
      if (activeSessionRef.current !== sessionId || !mountedRef.current) return;
      setHasLegacy(hasLegacyWorksheetCells(item?.cells));
      setLegacyProbeError("");
    } catch (failure) {
      if (activeSessionRef.current !== sessionId || !mountedRef.current) return;
      setLegacyProbeError(
        failure instanceof ApiError && failure.message
          ? `Gagal memeriksa lembar lama: ${failure.message}`
          : "Gagal memeriksa data lembar kerja versi sebelumnya.",
      );
    } finally {
      if (mountedRef.current) setProbingLegacy(false);
    }
  }

  function applyModeSwitch(target: Exclude<ConfirmTarget, null>) {
    clearAutosaveTimer();
    setConfirmSwitch(null);
    setError("");
    setMessage("");
    setConflict(false);
    setLegacyModeForPath(target === "legacy" ? apiPath : null);
  }

  async function requestModeSwitch(target: Exclude<ConfirmTarget, null>) {
    if (savingRef.current || busy || !ready) return;
    if (!canEditRef.current || !snapshotRef.current) {
      applyModeSwitch(target);
      return;
    }
    const sessionId = activeSessionRef.current;
    try {
      const { snapshot: snap } = await snapshotRef.current();
      if (activeSessionRef.current !== sessionId || !mountedRef.current) return;
      const currentKey = isLegacyMode
        ? JSON.stringify(extractLegacyWorksheetCells(snap))
        : JSON.stringify(extractCustomWorkbookForSave(snap, 0, linkedIdsRef.current).workbook);
      if (currentKey !== baselineRef.current) {
        setConfirmSwitch(target);
        return;
      }
    } catch {
      if (activeSessionRef.current !== sessionId || !mountedRef.current) return;
      setConfirmSwitch(target);
      return;
    }
    applyModeSwitch(target);
  }

  async function handleSyncClick() {
    const sync = syncLinkedSheetsRef.current;
    if (!sync || syncingRef.current) return;
    const sessionId = activeSessionRef.current;
    syncingRef.current = true;
    setSyncState("syncing");
    setNotice("");
    try {
      const result = await sync(bepFixedCost);
      if (activeSessionRef.current === sessionId) {
        setSyncState("connected");
        setNotice(result);
      }
    } catch (failure) {
      if (activeSessionRef.current === sessionId) {
        setSyncState("error");
        setNotice(failure instanceof Error ? failure.message : "Sinkronisasi gagal. Coba lagi.");
      }
    } finally {
      if (activeSessionRef.current === sessionId) syncingRef.current = false;
    }
  }

  async function handleExportClick(format: SpreadsheetExportFormat, selectedSheetNames?: string[]) {
    setExportMenuOpen(false);
    let snap: IWorkbookData | undefined;
    try {
      snap = snapshotRef.current
        ? (await snapshotRef.current()).snapshot
        : univerApiRef.current?.getActiveWorkbook()?.save();
    } catch {
      snap = univerApiRef.current?.getActiveWorkbook()?.save();
    }
    const snapshot = snap as
      | {
          name?: string;
          sheetOrder?: string[];
          sheets?: Record<
            string,
            { name?: string; cellData?: Record<string, Record<string, { v?: unknown; f?: string }>> }
          >;
        }
      | undefined;
    if (!snapshot?.sheets) {
      setExportState("error");
      setNotice("Workbook belum siap diekspor.");
      return;
    }
    let exportSnapshot = snapshot;
    if (format === "xlsx" && selectedSheetNames) {
      const picked = pickExportSheets(snapshot, selectedSheetNames);
      if (!picked) {
        setExportState("error");
        setNotice("Pilih minimal satu lembar yang ada untuk diekspor.");
        return;
      }
      exportSnapshot = { ...snapshot, ...picked };
    }

    if (format === "csv") {
      const activeId = univerApiRef.current?.getActiveWorkbook()?.getActiveSheet()?.getSheetId();
      const sheetId = activeId && snapshot.sheets[activeId] ? activeId : (snapshot.sheetOrder?.[0] ?? Object.keys(snapshot.sheets)[0]);
      const cellData = (sheetId && snapshot.sheets[sheetId]?.cellData) || {};
      const rowIndices = Object.keys(cellData).map(Number).filter((n) => !Number.isNaN(n));
      const maxRow = rowIndices.length ? Math.max(...rowIndices) : 0;
      const csvRows: string[] = [];
      for (let r = 0; r <= maxRow; r++) {
        const rowObj = cellData[String(r)] || {};
        const colIndices = Object.keys(rowObj).map(Number).filter((n) => !Number.isNaN(n));
        const maxCol = colIndices.length ? Math.max(...colIndices) : -1;
        const cols: string[] = [];
        for (let c = 0; c <= maxCol; c++) {
          cols.push(csvField(rowObj[String(c)]?.v));
        }
        csvRows.push(cols.join(","));
      }
      const blob = new Blob(["﻿" + csvRows.join("\r\n")], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      const safeSheetName = String((sheetId && snapshot.sheets[sheetId]?.name) || "marketstudio-sheet")
        .replace(/[\u0000-\u001f\\/:*?"<>|]/g, "-").trim() || "marketstudio-sheet";
      a.download = `${safeSheetName}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      setExportState("idle");
      setNotice("Ekspor .csv berhasil diunduh.");
      return;
    }

    try {
      setExportState("exporting");
      const res = await fetch(`/api/${legacyPath}/export`, {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}`, "x-session-token": token } : {}),
        },
        body: JSON.stringify({ snapshot: exportSnapshot }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const signature = new Uint8Array(await blob.slice(0, 4).arrayBuffer());
      if (!res.headers.get("content-type")?.toLowerCase().startsWith("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet") ||
          signature.length !== 4 || signature[0] !== 0x50 || signature[1] !== 0x4b || signature[2] !== 0x03 || signature[3] !== 0x04) {
        throw new Error("Invalid XLSX response");
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${snapshot.name || "marketstudio-workbook"}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
      setExportState("idle");
      setNotice("Ekspor .xlsx berhasil diunduh.");
    } catch {
      setExportState("error");
      setNotice("Gagal mengekspor .xlsx.");
    }
  }

  async function handleImportFile(file: File) {
    setNotice("");
    try {
      if (file.size > 3 * 1024 * 1024) throw new Error("Maksimal 3 MB.");
      setImporting(true);
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = "";
      for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      }
      const res = await fetch(`/api/${legacyPath}/import`, {
        method: "POST",
        credentials: "same-origin",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: `Bearer ${token}`, "x-session-token": token } : {}),
        },
        body: JSON.stringify({ file: btoa(binary) }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = (await res.json()) as {
        item: {
          snapshot: {
            sheetOrder: string[];
            sheets: Record<string, { name: string; cellData: Record<string, Record<string, ICellData>> }>;
          };
          limitations: string[];
        };
      };
      const existingNames = new Set(univerApiRef.current?.getActiveWorkbook()?.getSheets().map((sheet) => sheet.getSheetName()) ?? []);
      const overlap = payload.item.snapshot.sheetOrder
        .map((sheetId) => payload.item.snapshot.sheets[sheetId].name)
        .filter((name) => existingNames.has(name));
      setPendingImport({ fileName: file.name, overlap, ...payload.item });
    } catch (error) {
      setNotice(error instanceof Error && error.message ? `Impor gagal: ${error.message}` : "Impor .xlsx gagal.");
    } finally {
      setImporting(false);
    }
  }

  function applyPendingImport(mode: "replace" | "merge" | "new") {
    const pending = pendingImport;
    const univerAPI = univerApiRef.current;
    const workbook = univerAPI?.getActiveWorkbook();
    if (!pending || !univerAPI || !workbook) return;
    const notes = [...pending.limitations];
    let applied = 0;
    try {
      for (const sheetId of pending.snapshot.sheetOrder) {
        const source = pending.snapshot.sheets[sheetId];
        const existing = workbook.getSheets().find((sheet) => sheet.getSheetName() === source.name);
        if (existing && mode !== "new") {
          if (mode === "replace") {
            existing.getRange(0, 0, existing.getMaxRows(), existing.getMaxColumns()).clearContent();
          }
          if (!univerAPI.syncExecuteCommand("sheet.mutation.set-range-values", {
            unitId: workbook.getId(),
            subUnitId: existing.getSheetId(),
            cellValue: source.cellData,
            isOverrideStyle: true,
          })) throw new Error("Gagal menulis isi lembar impor.");
        } else {
          let name = existing ? `${source.name} (impor)` : source.name;
          let suffix = 2;
          while (workbook.getSheets().some((sheet) => sheet.getSheetName() === name)) {
            name = `${source.name} (impor ${suffix})`;
            suffix += 1;
          }
          workbook.insertSheet(name, { sheet: { cellData: source.cellData } });
        }
        applied += 1;
      }
      setImportSummary({
        fileName: pending.fileName,
        mode: mode === "replace" ? "ganti isi" : mode === "merge" ? "gabung" : "lembar baru",
        applied,
        notes,
      });
      setNotice(`Impor .xlsx diterapkan: ${applied} lembar (${mode === "replace" ? "ganti isi" : mode === "merge" ? "gabung" : "lembar baru"}).`);
    } catch (error) {
      notes.push(error instanceof Error && error.message ? error.message : "Gagal menerapkan impor.");
      setImportSummary({ fileName: pending.fileName, mode: mode === "replace" ? "ganti isi" : mode === "merge" ? "gabung" : "lembar baru", applied, notes });
      setNotice("Impor .xlsx gagal sebagian. Lihat ringkasan.");
    } finally {
      setPendingImport(null);
    }
  }

  const activeCustomSheet = !!sheetSelector?.active
    && !isLinkedSheetId(sheetSelector.active, linkedIdsRef.current);
  const visibleCustomSheets = sheetSelector?.sheets.filter((sheet) =>
    !sheet.hidden && !isLinkedSheetId(sheet.id, linkedIdsRef.current)) ?? [];
  const activeCustomIndex = visibleCustomSheets.findIndex((sheet) => sheet.id === sheetSelector?.active);

  function handleMoveSheet(offset: number) {
    const workbook = univerApiRef.current?.getActiveWorkbook();
    const neighbor = visibleCustomSheets[activeCustomIndex + offset];
    if (!workbook || !canEdit || activeCustomIndex < 0 || !neighbor) return;
    const targetIndex = workbook.getSheets().findIndex((sheet) => sheet.getSheetId() === neighbor.id);
    if (targetIndex < 0 || workbook.getActiveSheet()?.getSheetId() !== sheetSelector?.active) return;
    workbook.moveActiveSheet(targetIndex);
  }

  function handleAutoFitColumns() {
    const sheet = univerApiRef.current?.getActiveWorkbook()?.getActiveSheet();
    if (!sheet) return;
    const maxRows = Math.min(sheet.getLastRow() + 1, MAX_ROWS);
    const maxColumns = Math.min(sheet.getLastColumn() + 1, MAX_COLUMNS);
    const widths = new Array<number>(maxColumns).fill(0);
    for (const row of sheet.getRange(0, 0, maxRows, maxColumns).getDisplayValues()) {
      row.forEach((text, column) => {
        const longest = Math.max(...text.split("\n").map((line) => line.length));
        widths[column] = Math.max(widths[column], longest);
      });
    }
    widths.forEach((longest, column) => {
      // Batas 320 px hanya untuk penyesuaian otomatis; pengguna tetap bebas mengatur lebar manual.
      if (longest > 0) sheet.setColumnWidth(column, Math.min(320, Math.max(72, longest * 8 + 20)));
    });
    markDirty(activeSessionRef.current);
    setNotice("Lebar kolom disesuaikan dengan isi.");
  }

  function handleAutoFitRows() {
    const sheet = univerApiRef.current?.getActiveWorkbook()?.getActiveSheet();
    if (!sheet) return;
    const rowCount = Math.min(sheet.getLastRow() + 1, sheet.getMaxRows(), MAX_ROWS);
    if (rowCount < 1) return;
    sheet.autoResizeRows(0, rowCount);
    markDirty(activeSessionRef.current);
    setNotice("Tinggi baris disesuaikan dengan isi.");
  }

  function handleToggleWrap() {
    const range = univerApiRef.current?.getActiveWorkbook()?.getActiveSheet()?.getActiveRange();
    if (!range) {
      setNotice("Pilih sel yang ingin dibungkus.");
      return;
    }
    const { startRow, endRow, startColumn, endColumn } = range.getRange();
    if ((endRow - startRow + 1) * (endColumn - startColumn + 1) > MAX_TOTAL_CELLS) {
      setNotice("Pilih rentang yang lebih kecil untuk membungkus teks.");
      return;
    }
    const enabled = !range.getWrap();
    range.setWrap(enabled);
    markDirty(activeSessionRef.current);
    setNotice(enabled ? "Teks dalam sel yang dipilih dibungkus." : "Pembungkusan teks pada sel yang dipilih dimatikan.");
  }

  const saveBadgeLabel =
    saveState === "saving"
      ? "Menyimpan..."
      : saveState === "saved"
      ? "Tersimpan"
      : saveState === "unsaved"
      ? "Perubahan lokal"
      : saveState === "error"
      ? "Gagal menyimpan"
      : "Mode lokal (belum tersambung)";

  const syncBadgeLabel =
    syncState === "syncing"
      ? "Menyinkronkan..."
      : syncState === "connected"
      ? "Data terhubung"
      : syncState === "error"
      ? "Gagal sinkron"
      : "Sinkronisasi belum terintegrasi";

  return (
    <div
      className={
        fullscreen
          ? "fixed inset-0 z-50 overflow-y-auto bg-[var(--background)] p-3 flex flex-col gap-2"
          : "flex flex-col gap-2.5 lg:h-[calc(100dvh-110px)] lg:min-h-[560px]"
      }
    >
      {workbookCatalog && !isLegacyMode && (
        <section aria-label="Kelola workbook" className="grid shrink-0 gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
          <div className="flex flex-wrap items-end gap-2">
            <label className="min-w-0 grow text-xs font-medium">
              Workbook
              <select value={selectedWorkbook}
                disabled={busy || catalogBusy || saveState === "unsaved" || saveState === "error" || conflict}
                onChange={(event) => selectWorkbook(event.target.value)}>
                {workbookCatalog.workbooks.map((entry) => (
                  <option key={entry.workbook_id} value={entry.workbook_id}>
                    {entry.display_name} · {entry.workbook_kind === "template" ? "Template" : "Kustom"}
                  </option>
                ))}
              </select>
            </label>
            {workbookCatalog.can_edit && (
              <>
                <button type="button" className="btn-secondary text-xs"
                  disabled={catalogBusy || busy || saveState === "unsaved" || saveState === "error" || conflict}
                  onClick={() => setManageWorkbook("new")}>Tambah workbook</button>
                <button type="button" className="btn-secondary text-xs"
                  disabled={catalogBusy || busy || saveState === "unsaved" || saveState === "error" || conflict}
                  onClick={() => setManageWorkbook("rename")}>Ubah nama workbook</button>
                <button type="button" className="btn-secondary text-xs"
                  disabled={catalogBusy || busy || saveState === "unsaved" || saveState === "error" || conflict}
                  onClick={() => setManageWorkbook("duplicate")}>Duplikat workbook</button>
              </>
            )}
          </div>
          {manageWorkbook && (
            <form key={manageWorkbook} onSubmit={submitWorkbookName} className="flex flex-wrap items-end gap-2">
              <label className="grow text-xs">
                Nama workbook
                <input name="name" required maxLength={80} defaultValue={manageWorkbook === "new" ? "" : selectedEntry?.display_name} />
              </label>
              {manageWorkbook === "new" && (
                <label className="text-xs">Jenis
                  <select name="kind"><option value="custom">Kustom</option><option value="template">Template</option></select>
                </label>
              )}
              <button type="submit" disabled={catalogBusy || busy || saveState === "unsaved" || saveState === "error"}>Simpan nama</button>
              <button type="button" className="btn-secondary" disabled={catalogBusy} onClick={() => setManageWorkbook(null)}>Batal</button>
            </form>
          )}
        </section>
      )}
      {workspaceId && workbookCatalog?.can_edit && !isLegacyMode && (
        <CatalogGrid key={`${actorId}:${workspaceId}`} workspaceId={workspaceId} actorId={actorId} token={token} sync={handleSyncClick} />
      )}
      {workspaceId && workbookCatalog?.can_edit && !isLegacyMode && (
        <TransactionGrid key={`transactions:${actorId}:${workspaceId}`} workspaceId={workspaceId} actorId={actorId} token={token} sync={handleSyncClick} />
      )}
      {catalogError && <p role="alert" className="auth-alert error">{catalogError}</p>}
      {/* Compact Application Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)]">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-[var(--primary-subtle)] text-[var(--primary)] shrink-0">
            <FileSpreadsheet size={18} aria-hidden />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="m-0 text-base font-bold leading-tight text-[var(--text-primary)]">
                Spreadsheet
              </h1>
              <span className="text-xs font-medium text-[var(--text-muted)]">· Data Usaha</span>
              <Badge variant="neutral" label={saveBadgeLabel} />
              <span className={`status-pill ${syncState === "connected" ? "ok" : syncState === "error" ? "danger" : "neutral"}`}>
                {syncBadgeLabel}
              </span>
            </div>
            {reportSummary ? (
              <p className="m-0 text-[11px] text-[var(--text-muted)] break-words" aria-label="Referensi laporan">
                {reportSummary}
              </p>
            ) : (
              <p className="m-0 text-[11px] text-[var(--text-muted)] truncate">
                {isLegacyMode
                  ? "Menampilkan lembar kerja versi sebelumnya (data terpisah tanpa mengubah workbook baru)."
                  : "Simpan nilai dan rumus sel pada tab kustom. Tab terhubung ke Business Studio bersifat baca-saja."}
              </p>
            )}
          </div>
        </div>

        {exportSheetPick && (
          <div
            role="dialog"
            aria-label="Pilih lembar untuk diekspor"
            className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 flex flex-col gap-2 text-xs"
          >
            <p className="m-0 text-[var(--text-primary)]">Pilih lembar yang akan diekspor ke .xlsx:</p>
            <ul className="m-0 p-0 list-none flex flex-wrap gap-2">
              {exportSheetPick.all.map((name) => {
                const inputId = `export-sheet-${name.replace(/\W+/g, "-")}`;
                return (
                  <li key={name}>
                    <label htmlFor={inputId} className="flex items-center gap-1.5 cursor-pointer text-[var(--text-primary)]">
                      <input
                        id={inputId}
                        type="checkbox"
                        checked={exportSheetPick.selected.includes(name)}
                        onChange={(event) =>
                          setExportSheetPick((current) => {
                            if (!current) return current;
                            const selected = event.target.checked
                              ? [...new Set([...current.selected, name])]
                              : current.selected.filter((item) => item !== name);
                            return { ...current, selected };
                          })
                        }
                      />
                      {name}
                    </label>
                  </li>
                );
              })}
            </ul>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                size="sm"
                label="Ekspor terpilih"
                isDisabled={exportSheetPick.selected.length === 0}
                onClick={() => {
                  const chosen = exportSheetPick.selected;
                  setExportSheetPick(null);
                  void handleExportClick("xlsx", chosen);
                }}
              />
              <Button variant="ghost" size="sm" label="Batal" onClick={() => setExportSheetPick(null)} />
            </div>
          </div>
        )}
        {pendingImport && (
          <div
            role="dialog"
            aria-label="Pilihan impor XLSX"
            className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 flex flex-col gap-2 text-xs"
          >
            <p className="m-0 text-[var(--text-primary)]">
              Impor <strong>{pendingImport.fileName}</strong>: {pendingImport.snapshot.sheetOrder.length} lembar terbaca.
              {pendingImport.overlap.length
                ? ` ${pendingImport.overlap.length} lembar bernama sama (${pendingImport.overlap.join(", ")}). Pilih cara menerapkan.`
                : " Tidak ada nama lembar yang bentrok; impor akan membuat lembar baru."}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" label="Ganti isi lembar" isDisabled={pendingImport.overlap.length === 0} onClick={() => applyPendingImport("replace")} />
              <Button variant="secondary" size="sm" label="Gabungkan" isDisabled={pendingImport.overlap.length === 0} onClick={() => applyPendingImport("merge")} />
              <Button variant="primary" size="sm" label="Buat lembar baru" onClick={() => applyPendingImport("new")} />
              <Button variant="ghost" size="sm" label="Batal" onClick={() => setPendingImport(null)} />
            </div>
          </div>
        )}
        {importSummary && (
          <div
            role="status"
            className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 flex flex-col gap-2 text-xs"
          >
            <p className="m-0 text-[var(--text-primary)]">
              Impor <strong>{importSummary.fileName}</strong> ({importSummary.mode}): {importSummary.applied} lembar diterapkan.
            </p>
            {importSummary.notes.length > 0 && (
              <ul className="m-0 pl-5 list-disc text-[var(--text-muted)]">
                {importSummary.notes.map((note, index) => (
                  <li key={index}>{note}</li>
                ))}
              </ul>
            )}
            <div>
              <Button variant="ghost" size="sm" label="Tutup ringkasan" onClick={() => setImportSummary(null)} />
            </div>
          </div>
        )}

        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          {ready && !isLegacyMode && sheetSelector && (
            <div data-sheet-selector>
              <DropdownMenu
                button={{ label: "Daftar lembar", size: "sm", variant: "secondary", className: "btn-secondary" }}
                isMenuOpen={sheetListOpen}
                onOpenChange={setSheetListOpen}
              >
                <DropdownMenuRadioGroup value={sheetSelector.active} onChange={sheetSelector.select} label="Lembar workbook">
                  {sheetSelector.sheets.map((sheet) => (
                    <DropdownMenuRadioItem
                      key={sheet.id}
                      value={sheet.id}
                      label={sheet.name}
                      description={sheet.hidden ? "Tersembunyi" : undefined}
                      isDisabled={sheet.disabled}
                    />
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenu>
            </div>
          )}
          {ready && canEdit && !isLegacyMode && activeCustomIndex >= 0 && visibleCustomSheets.length > 1 && (
            <div role="group" aria-label="Urutan lembar" className="flex flex-wrap gap-1">
              <Button variant="secondary" className="btn-secondary" size="sm" label="Geser lembar ke kiri"
                isDisabled={importing || activeCustomIndex === 0} onClick={() => handleMoveSheet(-1)} />
              <Button variant="secondary" className="btn-secondary" size="sm" label="Geser lembar ke kanan"
                isDisabled={importing || activeCustomIndex === visibleCustomSheets.length - 1} onClick={() => handleMoveSheet(1)} />
            </div>
          )}
          <Button
            variant="secondary"
            className="btn-secondary"
            size="sm"
            icon={<RefreshCw size={14} aria-hidden />}
            label="Sinkronkan"
            isDisabled={!ready || isLegacyMode || selectedKind === "custom" || syncState === "syncing"}
            onClick={() => void handleSyncClick()}
          />

          <Button
            variant="secondary"
            className="btn-secondary"
            size="sm"
            icon={<ArrowLeftRight size={14} aria-hidden />}
            label="Lebar otomatis"
            isDisabled={!ready || isLegacyMode || importing || !canEdit || !activeCustomSheet}
            onClick={handleAutoFitColumns}
          />
          <Button
            variant="secondary"
            className="btn-secondary"
            size="sm"
            label="Tinggi otomatis"
            isDisabled={!ready || isLegacyMode || importing || !canEdit || !activeCustomSheet}
            onClick={handleAutoFitRows}
          />
          <Button
            variant="secondary"
            className="btn-secondary"
            size="sm"
            icon={<WrapText size={14} aria-hidden />}
            label="Bungkus teks"
            isDisabled={!ready || isLegacyMode || importing || !canEdit || !activeCustomSheet}
            onClick={handleToggleWrap}
          />
          <Button
            variant="secondary"
            className="btn-secondary"
            size="sm"
            icon={<FileSpreadsheet size={14} aria-hidden />}
            label="Rumus"
            onClick={() => setFormulaDocsOpen((open) => !open)}
          />

          <div className="relative">
            <input
              ref={importInputRef}
              type="file"
              accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void handleImportFile(file);
              }}
            />
            <Button
              variant="secondary"
              className="btn-secondary"
              size="sm"
              icon={<Upload size={14} aria-hidden />}
              label="Impor"
              isDisabled={!ready || isLegacyMode || importing || !canEdit}
              onClick={() => importInputRef.current?.click()}
            />
          </div>

          <div className="relative">
            <Button
              variant="primary"
              size="sm"
              icon={<Download size={14} aria-hidden />}
              endContent={<ChevronDown size={13} aria-hidden />}
              label="Ekspor"
              onClick={() => setExportMenuOpen((v) => !v)}
            />
            {exportMenuOpen && (
              <div
                role="menu"
                className="absolute right-0 mt-1.5 w-44 rounded-xl bg-[var(--surface)] border border-[var(--border)] shadow-lg py-1 z-30"
              >
                <button
                  type="button"
                  role="menuitem"
                  className="w-full text-left px-3 py-2 text-xs hover:bg-[var(--surface-elevated)] text-[var(--text-primary)]"
                  onClick={() => void handleExportClick("xlsx")}
                >
                  Ekspor ke .xlsx
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="w-full text-left px-3 py-2 text-xs hover:bg-[var(--surface-elevated)] text-[var(--text-primary)]"
                  onClick={() => {
                    setExportMenuOpen(false);
                    const names = univerApiRef.current?.getActiveWorkbook()?.getSheets().map((sheet) => sheet.getSheetName()) ?? [];
                    setExportSheetPick({ all: names, selected: names });
                  }}
                >
                  Pilih lembar…
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="w-full text-left px-3 py-2 text-xs hover:bg-[var(--surface-elevated)] text-[var(--text-primary)]"
                  onClick={() => void handleExportClick("csv")}
                >
                  Ekspor ke .csv
                </button>
              </div>
            )}
          </div>

          <Button
            variant="ghost"
            className="btn-secondary"
            size="sm"
            isIconOnly
            icon={fullscreen ? <Minimize2 size={15} aria-hidden /> : <Maximize2 size={15} aria-hidden />}
            label={fullscreen ? "Keluar layar penuh" : "Layar penuh"}
            onClick={() => setFullscreen((v) => !v)}
          />
        </div>
      </div>

      {ready && sheetSelector?.active === "bep" && !unavailableSheets.includes("BEP") && !bepPanelOpen && (
        <div className="flex items-center justify-between px-3 py-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] text-xs">
          <span className="text-[var(--text-muted)]">Panel hitung BEP disembunyikan.</span>
          <button
            type="button"
            className="btn-secondary text-xs"
            onClick={() => setBepPanelOpen(true)}
          >
            <PanelLeftOpen size={14} aria-hidden /> Buka Form BEP
          </button>
        </div>
      )}

      {ready && !isLegacyMode && unavailableSheets.length > 0 && (
        <p role="status" className="m-0 px-3 py-1.5 text-xs text-[var(--text-muted)]">
          Data sheet {unavailableSheets.join(", ")} belum terhubung; header tidak menunjukkan stok atau keuangan aktual.
        </p>
      )}

      {ready && !isLegacyMode && truncationNotices.length > 0 && (
        <p role="status" className="m-0 px-3 py-1.5 text-xs text-[var(--text-muted)]">
          {truncationNotices.join(" · ")}. Rumus yang memakai baris ini dapat berbeda dari agregat laporan server.
        </p>
      )}

      {actorId && <ContextualHint actorId={actorId} hintId="spreadsheet" />}

      {notice && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-[var(--info-bg)] border border-[var(--info-border)] text-xs text-[var(--info-text)]"
        >
          <span className="flex items-center gap-1.5">
            <Cloud size={14} aria-hidden />
            {notice}
            {exportState === "not_integrated" && " (Backend ekspor belum tersedia)"}
          </span>
          <button type="button" className="font-semibold underline" onClick={() => setNotice("")}>
            Tutup
          </button>
        </div>
      )}

      <div
        className={`grid flex-1 min-h-[360px] gap-3 ${
          ready && sheetSelector?.active === "bep" && !unavailableSheets.includes("BEP") && bepPanelOpen
            ? "lg:grid-cols-[300px_minmax(0,1fr)]"
            : "grid-cols-1"
        }`}
      >
        {ready && sheetSelector?.active === "bep" && !unavailableSheets.includes("BEP") && bepPanelOpen && (
          <aside className="bento-card h-full flex flex-col justify-between gap-3 overflow-y-auto" aria-label="Form Hitung BEP">
            <form
              className="grid gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                void handleSyncClick();
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="m-0 text-sm font-bold text-[var(--text-primary)]">Hitung BEP</h2>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label="Tutup form BEP"
                  title="Tutup form BEP"
                  onClick={() => setBepPanelOpen(false)}
                >
                  <PanelLeftClose size={15} aria-hidden />
                </button>
              </div>
              <label className="text-xs font-medium">
                Biaya tetap untuk BEP (Rp)
                <input
                  type="number"
                  min={0}
                  max={1_000_000_000_000}
                  step={1}
                  value={bepFixedCost}
                  onChange={(event) => setBepFixedCost(event.target.value)}
                />
              </label>
              <Button type="submit" variant="primary" size="sm" label="Hitung BEP" isDisabled={syncState === "syncing"} />
              <p className="text-xs text-[var(--text-muted)] m-0 leading-relaxed">
                Per produk, memakai harga katalog dan estimasi HPP. Omzet memakai jumlah unit BEP yang dibulatkan ke atas.
              </p>
            </form>
          </aside>
        )}

        <div className="flex min-h-0 min-w-0 flex-col gap-2">
        <div className={`relative min-w-0 flex-1 overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] ${
          fullscreen ? "min-h-[240px]" : "h-[min(60dvh,32rem)] min-h-[360px] lg:h-auto lg:min-h-[240px]"
        }`}>
        {!ready && !error && (
          <div className="absolute inset-0 z-10 p-4 bg-[var(--surface)] flex flex-col gap-3" aria-busy="true">
            <div className="h-7 w-64 rounded-lg bg-[var(--surface-elevated)] animate-pulse" />
            <div className="flex-1 rounded-lg bg-[var(--surface-elevated)] animate-pulse" />
            <p role="status" className="m-0 text-xs text-[var(--text-muted)]">
              Memuat lembar kerja…
            </p>
          </div>
        )}
        <div
          className="worksheet-editor w-full h-full min-w-0"
          data-replace-sheet-list={!isLegacyMode ? "" : undefined}
          aria-label="Editor lembar kerja"
          ref={hostRef}
          onClick={inspectOfficialCell}
        />
        </div>
        {officialCell && (
          <aside
            className="max-h-[min(30dvh,12rem)] min-w-0 shrink-0 overflow-auto rounded-lg border border-[var(--border)] bg-[var(--surface)] p-3 text-xs"
            aria-label="Detail sel resmi"
          >
            <div className="flex items-start justify-between gap-2">
              <strong className="text-[var(--text-primary)]">Detail sel resmi</strong>
              <button
                type="button"
                className="link-btn subtle"
                onClick={() => setOfficialCell(null)}
                aria-label="Tutup detail sel"
              >
                Tutup
              </button>
            </div>
            <dl className="m-0 mt-2 grid grid-cols-[auto_1fr] gap-x-2 gap-y-1">
              <dt className="text-[var(--text-muted)]">Sumber</dt>
              <dd className="m-0">{officialCell.source ?? officialCell.sheetName}</dd>
              <dt className="text-[var(--text-muted)]">Kolom</dt>
              <dd className="m-0">{officialCell.column} · baris {officialCell.row}</dd>
              {officialCell.period && (
                <>
                  <dt className="text-[var(--text-muted)]">Periode</dt>
                  <dd className="m-0">{officialCell.period}{officialCell.timezone ? ` (${officialCell.timezone})` : ""}</dd>
                </>
              )}
              <dt className="text-[var(--text-muted)]">Nilai</dt>
              <dd className="m-0 break-all">{officialCell.value || "—"}</dd>
              {officialCell.method && <>
                <dt className="text-[var(--text-muted)]">Metode</dt>
                <dd className="m-0">{officialCell.method}</dd>
              </>}
              <dt className="text-[var(--text-muted)]">Rumus</dt>
              <dd className="m-0 break-all">{officialCell.formula || "Nilai dari server"}</dd>
              <dt className="text-[var(--text-muted)]">Akses</dt>
              <dd className="m-0">{officialCell.readOnly ? "Baca saja (data resmi)" : "Dapat diedit"}</dd>
            </dl>
          </aside>
        )}
        </div>
      </div>

      {/* Persistence, legacy & status bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-xs">
        <div className="flex flex-wrap items-center gap-3">
          {ready && canEdit && (
            <button
              type="button"
              className="btn-primary !min-h-[34px] !py-1.5 text-xs"
              disabled={busy}
              onClick={() => void save()}
            >
              Simpan lembar kerja
            </button>
          )}
          {ready && canEdit && !isLegacyMode && (
            <button
              type="button"
              className="px-2.5 py-1 rounded-lg border border-[var(--border)] hover:bg-[var(--surface-elevated)] disabled:opacity-50 text-xs"
              disabled={busy || conflict}
              onClick={() => {
                if (savingRef.current || busy) return;
                clearAutosaveTimer();
                setConfirmReset(true);
              }}
            >
              Reset draf
            </button>
          )}
          {ready && !canEdit && <p className="m-0 text-[var(--text-muted)]">Baca saja.</p>}
          {ready && selectedWorkbook === "default" && !isLegacyMode && hasLegacy && (
            <div className="flex flex-wrap items-center gap-2" role="region" aria-label="Lembar kerja versi lama">
              <span className="text-[var(--text-muted)]">Tersedia data lembar kerja versi sebelumnya.</span>
              <button
                type="button"
                className="px-2.5 py-1 rounded-lg border border-[var(--border)] hover:bg-[var(--surface-elevated)] disabled:opacity-50"
                disabled={busy}
                onClick={() => void requestModeSwitch("legacy")}
              >
                Buka lembar lama
              </button>
            </div>
          )}
          {ready && selectedWorkbook === "default" && !isLegacyMode && legacyProbeError && (
            <div className="flex flex-wrap items-center gap-2" role="status" aria-label="Status pemeriksaan lembar lama">
              <span className="text-[var(--danger)]">{legacyProbeError}</span>
              <button
                type="button"
                className="px-2.5 py-1 rounded-lg border border-[var(--border)] hover:bg-[var(--surface-elevated)] disabled:opacity-50"
                disabled={busy || probingLegacy}
                onClick={() => void retryLegacyProbe()}
              >
                {probingLegacy ? "Memeriksa…" : "Coba cek ulang"}
              </button>
            </div>
          )}
          {isLegacyMode && (
            <button
              type="button"
              className="px-2.5 py-1 rounded-lg border border-[var(--border)] hover:bg-[var(--surface-elevated)] disabled:opacity-50"
              disabled={busy || (!ready && !error)}
              onClick={() => void requestModeSwitch("workbook")}
            >
              Kembali ke workbook baru
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {message && (
            <p role="status" className="m-0 text-[var(--text-secondary)]">
              {message}
            </p>
          )}
          {error && (
            <p role="alert" className="m-0 text-[var(--danger)] font-medium">
              {error}
            </p>
          )}
          {((!ready && error) || conflict) && (
            <button
              type="button"
              className="px-2.5 py-1 rounded-lg border border-[var(--border)] hover:bg-[var(--surface-elevated)] disabled:opacity-50"
              disabled={busy}
              onClick={() => {
                if (savingRef.current || busy) return;
                clearAutosaveTimer();
                setConfirmSwitch(null);
                setConflict(false);
                setError("");
                setMessage("");
                setAttempt((n) => n + 1);
              }}
            >
              Muat ulang lembar kerja
            </button>
          )}
        </div>
      </div>

      {formulaDocsOpen && (
        <div
          className="px-3 py-2 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] text-xs"
          aria-label="Dokumentasi rumus MarketStudio"
        >
          <div className="flex items-center justify-between gap-2 mb-2">
            <strong>Rumus MarketStudio</strong>
            <Button variant="ghost" size="sm" label="Tutup" onClick={() => setFormulaDocsOpen(false)} />
          </div>
          <ul className="m-0 pl-4 grid gap-1">
            {MARKETSTUDIO_FORMULAS.map((formula) => (
              <li key={formula.name}>
                <code>{formula.signature}</code> — {formula.description} Contoh: <code>{formula.example}</code>
              </li>
            ))}
          </ul>
        </div>
      )}

      {confirmReset && (
        <div
          className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] text-xs"
          role="alertdialog"
          aria-label="Konfirmasi reset draf"
        >
          <span>Buang draf lokal yang belum disimpan dan muat ulang lembar kerja dari server?</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="px-2.5 py-1 rounded-lg bg-[var(--danger)] text-white font-semibold disabled:opacity-50"
              disabled={busy}
              onClick={() => {
                setConfirmReset(false);
                setConflict(false);
                setError("");
                setMessage("");
                setOfficialCell(null);
                setAttempt((n) => n + 1);
              }}
            >
              Muat ulang dari server
            </button>
            <button
              type="button"
              className="px-2.5 py-1 rounded-lg border border-[var(--border)] hover:bg-[var(--surface)] disabled:opacity-50"
              disabled={busy}
              onClick={() => setConfirmReset(false)}
            >
              Batal
            </button>
          </div>
        </div>
      )}

      {confirmSwitch && (
        <div
          className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 rounded-xl border border-[var(--border)] bg-[var(--surface-elevated)] text-xs"
          role="alertdialog"
          aria-label="Konfirmasi perubahan belum disimpan"
        >
          <span>Ada perubahan yang belum disimpan. Buang perubahan dan pindah tampilan?</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="px-2.5 py-1 rounded-lg bg-[var(--danger)] text-white font-semibold disabled:opacity-50"
              disabled={busy}
              onClick={() => applyModeSwitch(confirmSwitch)}
            >
              Buang perubahan
            </button>
            <button
              type="button"
              className="px-2.5 py-1 rounded-lg border border-[var(--border)] hover:bg-[var(--surface)] disabled:opacity-50"
              disabled={busy}
              onClick={() => setConfirmSwitch(null)}
            >
              Batal
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
