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
  Maximize2,
  Minimize2,
  RefreshCw,
} from "lucide-react";
import { createUniver, LocaleType, type IWorkbookData } from "@univerjs/presets";
import { BaseFunction, ErrorType, ErrorValueObject, UniverSheetsCorePreset } from "@univerjs/preset-sheets-core";
import enUS from "@univerjs/preset-sheets-core/locales/en-US";
import "@univerjs/preset-sheets-core/lib/index.css";
import { api, ApiError } from "../client";
import { useTheme } from "../theme";
import { buildUniverTheme, UNIVER_PRESET_PALETTES } from "./univer-theme";
import { csvField } from "./csv";
import { labelUniverControls } from "./univer-accessibility";
import {
  LEGACY_SHEET_ID,
  buildUniverLegacyWorksheet,
  buildUniverWorkbookFromResponse,
  collectLinkedSheetIds,
  extractCustomWorkbookForSave,
  extractLegacyWorksheetCells,
  getFirstCustomSheetId,
  hasLegacyWorksheetCells,
  isLinkedSheetId,
  isProtectedLinkedCommand,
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
}: {
  path: string;
  token: string;
  reportSummary?: string;
}) {
  const { preset, resolvedMode, primaryColor } = useTheme();
  const hostRef = useRef<HTMLDivElement>(null);
  const univerApiRef = useRef<ReturnType<typeof createUniver>["univerAPI"] | null>(null);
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
  const [legacyModeForPath, setLegacyModeForPath] = useState<string | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [unavailableSheets, setUnavailableSheets] = useState<string[]>([]);
  const [truncationNotices, setTruncationNotices] = useState<string[]>([]);
  const [bepFixedCost, setBepFixedCost] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [saveState, setSaveState] = useState<SpreadsheetSaveState>("idle");
  const [syncState, setSyncState] = useState<SpreadsheetSyncState>("not_integrated");
  const [exportState, setExportState] = useState<SpreadsheetExportState>("idle");

  conflictRef.current = conflict;
  confirmSwitchRef.current = confirmSwitch;

  const apiPath = toWorkbookApiPath(path);
  const legacyPath = toLegacyWorksheetApiPath(path);
  const isLegacyMode = legacyModeForPath === apiPath;

  const clearAutosaveTimer = useCallback(() => {
    if (saveTimerRef.current) {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = undefined;
    }
  }, []);

  const scheduleAutosave = useCallback((sessionId: number) => {
    clearAutosaveTimer();
    saveTimerRef.current = setTimeout(() => {
      if (activeSessionRef.current !== sessionId || savingRef.current || conflictRef.current || confirmSwitchRef.current) return;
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
    let active = true;
    const sessionId = ++sessionSeqRef.current;
    activeSessionRef.current = sessionId;
    const isCurrent = () => active && activeSessionRef.current === sessionId;

    clearAutosaveTimer();
    let dispose: (() => void) | undefined;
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
          locales: { [LocaleType.EN_US]: enUS },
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
        api<{ item: LegacyWorksheetDocument }>(legacyPath, token),
      ]);
      if (!isCurrent()) return;
      if (wbResult.status === "rejected") {
        throw wbResult.reason;
      }
      const { item } = wbResult.value;
      setUnavailableSheets((item.linked_sheets ?? []).filter((sheet) => !sheet.materialized).map((sheet) => sheet.name));
      if (legacyProbe.status === "fulfilled") {
        setHasLegacy(hasLegacyWorksheetCells(legacyProbe.value.item?.cells));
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

      const { univer, univerAPI } = createUniver({
        locale: LocaleType.EN_US,
        locales: { [LocaleType.EN_US]: enUS },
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
      });

      univerApiRef.current = univerAPI;
      univerAPI.setTheme(buildUniverTheme(preset, primaryColor));
      univerAPI.toggleDarkMode(resolvedMode === "dark");

      const workbook = univerAPI.createWorkbook(
        buildUniverWorkbookFromResponse(item, {
          tabColors: { linkedTab: pal.linkedTab, customTab: pal.customTab },
        }),
      );
      const firstCustomId = getFirstCustomSheetId(item);
      if (firstCustomId) {
        const customSheet = workbook.getSheetBySheetId(firstCustomId);
        if (customSheet && !customSheet.isSheetHidden()) workbook.setActiveSheet(customSheet);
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
      sheetSubscriptions.push(univerAPI.addEvent(univerAPI.Event.ActiveSheetChanged, syncSheetSelector));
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

      dispose = () => {
        clearAutosaveTimer();
        valueSub?.dispose?.();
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
        setUnavailableSheets(doc.linked_sheets.filter((sheet) => !sheet.materialized).map((sheet) => sheet.name));
        setTruncationNotices(doc.linked_sheets.filter((sheet) => sheet.truncated).map(
          (sheet) => `${sheet.name}: ${sheet.returned_rows} dari ${sheet.total_rows} baris`,
        ));
      };
      updateLinkedNotices(item);

      syncLinkedSheetsRef.current = async (fixedCost) => {
        const latestPath = fixedCost === "" ? apiPath : `${apiPath}?bep_fixed_cost_idr=${encodeURIComponent(fixedCost)}`;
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
  }, [apiPath, clearAutosaveTimer, legacyPath, markDirty, token, attempt, isLegacyMode]);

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

  async function handleExportClick(format: SpreadsheetExportFormat) {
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
        body: JSON.stringify({ snapshot }),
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
          ? "fixed inset-0 z-50 bg-[var(--background)] p-3 flex flex-col gap-2"
          : "flex flex-col gap-2.5 h-[calc(100vh-110px)] min-h-[560px]"
      }
    >
      {/* Compact Application Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)]">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="inline-flex items-center justify-center w-8 h-8 rounded-lg bg-[var(--brand-soft)] text-[var(--brand)] shrink-0">
            <FileSpreadsheet size={18} aria-hidden />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="m-0 text-base font-bold leading-tight text-[var(--text-primary)]">
                Spreadsheet Studio
              </h1>
              <span className="text-xs font-medium text-[var(--text-muted)]">· Data Usaha</span>
              <Badge variant="neutral" label={saveBadgeLabel} />
              <span className={`status-pill ${syncState === "connected" ? "ok" : syncState === "error" ? "danger" : "neutral"}`}>
                {syncBadgeLabel}
              </span>
            </div>
            {reportSummary ? (
              <p className="m-0 text-[11px] text-[var(--text-muted)] truncate" aria-label="Referensi laporan">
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

        <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
          {ready && !isLegacyMode && sheetSelector && (
            <div data-sheet-selector>
              <DropdownMenu
                button={{ label: "Daftar lembar", size: "sm", variant: "secondary" }}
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
          <Button
            variant="secondary"
            size="sm"
            icon={<RefreshCw size={14} aria-hidden />}
            label="Sinkronkan"
            isDisabled={!ready || isLegacyMode || syncState === "syncing"}
            onClick={() => void handleSyncClick()}
          />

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
                  onClick={() => void handleExportClick("csv")}
                >
                  Ekspor ke .csv
                </button>
              </div>
            )}
          </div>

          <Button
            variant="ghost"
            size="sm"
            isIconOnly
            icon={fullscreen ? <Minimize2 size={15} aria-hidden /> : <Maximize2 size={15} aria-hidden />}
            label={fullscreen ? "Keluar layar penuh" : "Layar penuh"}
            onClick={() => setFullscreen((v) => !v)}
          />
        </div>
      </div>

      {ready && sheetSelector?.active === "bep" && !unavailableSheets.includes("BEP") && (
        <form className="flex flex-wrap items-end gap-2 px-3" onSubmit={(event) => {
          event.preventDefault();
          void handleSyncClick();
        }}>
          <label className="text-xs">Biaya tetap untuk BEP (Rp)
            <input type="number" min={0} max={1_000_000_000_000} step={1} value={bepFixedCost}
              onChange={(event) => setBepFixedCost(event.target.value)} />
          </label>
          <Button type="submit" variant="secondary" size="sm" label="Hitung BEP" isDisabled={syncState === "syncing"} />
          <p className="text-xs">Per produk, memakai harga katalog dan estimasi HPP. Omzet memakai jumlah unit BEP yang dibulatkan ke atas.</p>
        </form>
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

      <div className="relative flex-1 min-h-0 rounded-xl overflow-hidden border border-[var(--border)] bg-[var(--surface)]">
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
        />
      </div>

      {/* Persistence, legacy & status bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 rounded-xl bg-[var(--surface)] border border-[var(--border)] text-xs">
        <div className="flex flex-wrap items-center gap-3">
          {ready && canEdit && (
            <button
              type="button"
              className="px-3 py-1.5 rounded-lg bg-[var(--brand)] text-white font-semibold disabled:opacity-50"
              disabled={busy}
              onClick={() => void save()}
            >
              Simpan lembar kerja
            </button>
          )}
          {ready && !canEdit && <p className="m-0 text-[var(--text-muted)]">Baca saja.</p>}
          {ready && !isLegacyMode && hasLegacy && (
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
          {ready && !isLegacyMode && legacyProbeError && (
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
