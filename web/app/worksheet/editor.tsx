"use client";

import { useEffect, useRef, useState } from "react";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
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
import { UniverSheetsCorePreset } from "@univerjs/preset-sheets-core";
import enUS from "@univerjs/preset-sheets-core/locales/en-US";
import "@univerjs/preset-sheets-core/lib/index.css";
import { api, ApiError } from "../client";
import { useTheme } from "../theme";
import { buildUniverTheme, UNIVER_PRESET_PALETTES } from "./univer-theme";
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

export default function Worksheet({ path, token }: { path: string; token: string }) {
  const { preset, resolvedMode } = useTheme();
  const hostRef = useRef<HTMLDivElement>(null);
  const univerApiRef = useRef<ReturnType<typeof createUniver>["univerAPI"] | null>(null);
  const snapshotRef = useRef<(() => Promise<IWorkbookData>) | null>(null);
  const linkedIdsRef = useRef<Set<string>>(new Set());
  const revisionRef = useRef(0);
  const savingRef = useRef(false);
  const baselineRef = useRef("");
  const sessionSeqRef = useRef(0);
  const activeSessionRef = useRef(0);
  const canEditRef = useRef(false);
  const mountedRef = useRef(true);

  const [attempt, setAttempt] = useState(0);
  const [ready, setReady] = useState(false);
  const [canEdit, setCanEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [hasLegacy, setHasLegacy] = useState(false);
  const [legacyProbeError, setLegacyProbeError] = useState("");
  const [probingLegacy, setProbingLegacy] = useState(false);
  const [confirmSwitch, setConfirmSwitch] = useState<ConfirmTarget>(null);
  const [legacyModeForPath, setLegacyModeForPath] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [fullscreen, setFullscreen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [saveState, setSaveState] = useState<SpreadsheetSaveState>("idle");
  const [syncState, setSyncState] = useState<SpreadsheetSyncState>("not_integrated");
  const [exportState, setExportState] = useState<SpreadsheetExportState>("idle");

  const apiPath = toWorkbookApiPath(path);
  const legacyPath = toLegacyWorksheetApiPath(path);
  const isLegacyMode = legacyModeForPath === apiPath;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    const sessionId = ++sessionSeqRef.current;
    activeSessionRef.current = sessionId;
    const isCurrent = () => active && activeSessionRef.current === sessionId;

    let dispose: (() => void) | undefined;
    const container = document.createElement("div");
    container.style.height = "100%";
    container.style.width = "100%";
    container.style.position = "relative";
    hostRef.current?.append(container);

    setReady(false);
    setConflict(false);
    setConfirmSwitch(null);
    setLegacyProbeError("");
    setProbingLegacy(false);
    setError("");
    setSaveState("idle");
    setSyncState(isLegacyMode ? "not_integrated" : "syncing");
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
        univerAPI.setTheme(buildUniverTheme(preset));
        univerAPI.toggleDarkMode(resolvedMode === "dark");

        const workbook = univerAPI.createWorkbook(buildUniverLegacyWorksheet(item));
        workbook.setEditable(item.can_edit);
        const commandGuard = univerAPI.addEvent(univerAPI.Event.BeforeCommandExecute, (event) => {
          if (!item.can_edit && isProtectedLinkedCommand(event.id, LEGACY_SHEET_ID, new Set(), false)) {
            event.cancel = true;
          }
        });
        const valueSub = univerAPI.addEvent(univerAPI.Event.SheetValueChanged, () => {
          if (isCurrent() && canEditRef.current) setSaveState("unsaved");
        });
        dispose = () => {
          valueSub?.dispose?.();
          commandGuard.dispose();
          univerApiRef.current = null;
          univer.dispose();
        };
        snapshotRef.current = async () => {
          if (workbook.isCellEditing() && !(await workbook.endEditingAsync())) {
            throw new Error("Active cell edit could not be committed.");
          }
          return workbook.save();
        };
        baselineRef.current = JSON.stringify(extractLegacyWorksheetCells(workbook.save()));
        revisionRef.current = item.revision;
        canEditRef.current = item.can_edit;
        setHasLegacy(true);
        setCanEdit(item.can_edit);
        setSaveState("saved");
        setSyncState("not_integrated");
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

      const { univer, univerAPI } = createUniver({
        locale: LocaleType.EN_US,
        locales: { [LocaleType.EN_US]: enUS },
        presets: [
          UniverSheetsCorePreset({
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
      univerAPI.setTheme(buildUniverTheme(preset));
      univerAPI.toggleDarkMode(resolvedMode === "dark");

      const workbook = univerAPI.createWorkbook(
        buildUniverWorkbookFromResponse(item, {
          tabColors: UNIVER_PRESET_PALETTES[preset],
        }),
      );
      const firstCustomId = getFirstCustomSheetId(item);
      if (firstCustomId) {
        const customSheet = workbook.getSheetBySheetId(firstCustomId);
        if (customSheet) workbook.setActiveSheet(customSheet);
      }

      workbook.setEditable(item.can_edit);

      const commandGuard = univerAPI.addEvent(univerAPI.Event.BeforeCommandExecute, (event) => {
        const params = event.params as { subUnitId?: string } | undefined;
        const targetSheetId = params?.subUnitId ?? workbook.getActiveSheet()?.getSheetId();
        if (isProtectedLinkedCommand(event.id, targetSheetId, linkedIds, item.can_edit)) {
          event.cancel = true;
          if (isCurrent() && item.can_edit && targetSheetId && isLinkedSheetId(targetSheetId, linkedIds)) {
            setMessage("Sheet terhubung Business Studio bersifat baca-saja.");
          }
        }
      });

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
      if (!isCurrent()) {
        commandGuard.dispose();
        univerApiRef.current = null;
        univer.dispose();
        return;
      }

      const valueSub = univerAPI.addEvent(univerAPI.Event.SheetValueChanged, () => {
        if (isCurrent() && canEditRef.current) setSaveState("unsaved");
      });

      dispose = () => {
        valueSub?.dispose?.();
        commandGuard.dispose();
        univerApiRef.current = null;
        univer.dispose();
      };

      snapshotRef.current = async () => {
        if (workbook.isCellEditing() && !(await workbook.endEditingAsync())) {
          throw new Error("Active cell edit could not be committed.");
        }
        return workbook.save();
      };
      baselineRef.current = JSON.stringify(
        extractCustomWorkbookForSave(workbook.save(), 0, linkedIds).workbook,
      );
      revisionRef.current = item.revision;
      canEditRef.current = item.can_edit;
      setCanEdit(item.can_edit);
      setSaveState("saved");
      setSyncState("connected");
      setReady(true);
    };

    loadWorkbook().catch((failure) => {
      if (!isCurrent()) return;
      setSyncState("error");
      setSaveState("error");
      setError(failure instanceof ApiError ? failure.message : "Lembar kerja gagal dimuat.");
    });

    return () => {
      active = false;
      univerApiRef.current = null;
      snapshotRef.current = null;
      queueMicrotask(() => {
        dispose?.();
        container.remove();
      });
    };
  }, [apiPath, legacyPath, token, attempt, isLegacyMode]);

  useEffect(() => {
    const apiInst = univerApiRef.current;
    if (!apiInst) return;
    apiInst.setTheme(buildUniverTheme(preset));
    apiInst.toggleDarkMode(resolvedMode === "dark");
  }, [preset, resolvedMode]);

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
      const snap = await snapshotRef.current();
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
    if (savingRef.current || busy || !ready) return;
    if (isLegacyMode) {
      setMessage("Sinkronisasi data Business Studio tersedia pada tampilan workbook baru.");
      return;
    }
    if (canEditRef.current && snapshotRef.current) {
      try {
        const snap = await snapshotRef.current();
        const currentKey = JSON.stringify(
          extractCustomWorkbookForSave(snap, 0, linkedIdsRef.current).workbook,
        );
        if (currentKey !== baselineRef.current) {
          setMessage("Simpan atau buang perubahan sebelum menyinkronkan data.");
          return;
        }
      } catch {
        setMessage("Selesaikan pengeditan sel sebelum menyinkronkan data.");
        return;
      }
    }
    setMessage("");
    setError("");
    setSyncState("syncing");
    setAttempt((n) => n + 1);
  }

  async function handleExportClick(format: SpreadsheetExportFormat) {
    setExportMenuOpen(false);
    const workbook = univerApiRef.current?.getActiveWorkbook();
    let snapshot: IWorkbookData | undefined;
    try {
      snapshot = snapshotRef.current ? await snapshotRef.current() : workbook?.save();
    } catch {
      snapshot = workbook?.save();
    }
    if (!snapshot?.sheets) {
      setExportState("error");
      setMessage("Workbook belum siap diekspor.");
      return;
    }

    if (format === "csv") {
      const activeId = workbook?.getActiveSheet()?.getSheetId();
      const firstId = activeId ?? snapshot.sheetOrder?.[0] ?? Object.keys(snapshot.sheets)[0];
      const cellData = (firstId && snapshot.sheets[firstId]?.cellData) || {};
      const rowIndices = Object.keys(cellData)
        .map(Number)
        .filter((n) => !Number.isNaN(n));
      const maxRow = rowIndices.length ? Math.max(...rowIndices) : 0;
      const csvRows: string[] = [];
      for (let r = 0; r <= maxRow; r++) {
        const rowObj = cellData[r] || {};
        const colIndices = Object.keys(rowObj)
          .map(Number)
          .filter((n) => !Number.isNaN(n));
        const maxCol = colIndices.length ? Math.max(...colIndices) : -1;
        const cols: string[] = [];
        for (let c = 0; c <= maxCol; c++) {
          const raw = rowObj[c]?.v ?? "";
          let str = String(raw);
          if (/^[=+\-@\t\r]/.test(str)) str = `'${str}`;
          cols.push(`"${str.replace(/"/g, '""')}"`);
        }
        csvRows.push(cols.join(","));
      }
      const blob = new Blob(["﻿" + csvRows.join("\r\n")], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${snapshot.name || "marketstudio-sheet"}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      setExportState("idle");
      setMessage("Ekspor .csv berhasil diunduh.");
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
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${snapshot.name || "marketstudio-workbook"}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
      setExportState("idle");
      setMessage("Ekspor .xlsx berhasil diunduh.");
    } catch {
      setExportState("error");
      setMessage("Gagal mengekspor .xlsx.");
    }
  }

  async function save() {
    if (savingRef.current || busy || !snapshotRef.current) return;
    const sessionId = activeSessionRef.current;
    const expectedRevision = revisionRef.current;
    const targetPath = isLegacyMode ? legacyPath : apiPath;
    const modeWasLegacy = isLegacyMode;
    const linkedIdsAtStart = linkedIdsRef.current;
    const snapFn = snapshotRef.current;

    savingRef.current = true;
    setBusy(true);
    setConfirmSwitch(null);
    setError("");
    setMessage("");
    setConflict(false);
    setSaveState("saving");
    try {
      const snap = await snapFn();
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
      setSaveState("saved");
      setMessage("Lembar kerja tersimpan.");
    } catch (failure) {
      if (activeSessionRef.current !== sessionId || !mountedRef.current) return;
      setSaveState("error");
      if (failure instanceof ApiError) {
        if (failure.status === 409) setConflict(true);
        setError(failure.message);
      } else {
        setError(
          failure instanceof Error && failure.message ? failure.message : "Penyimpanan gagal. Coba simpan kembali.",
        );
      }
    } finally {
      savingRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }

  const saveBadgeLabel =
    !ready
      ? "Memuat..."
      : !canEdit
      ? "Baca saja"
      : saveState === "saving"
      ? "Menyimpan..."
      : saveState === "saved"
      ? "Tersimpan"
      : saveState === "unsaved"
      ? "Perubahan belum disimpan"
      : saveState === "error"
      ? "Gagal menyimpan"
      : "Siap";

  const syncBadgeLabel =
    syncState === "syncing"
      ? "Menyinkronkan..."
      : syncState === "connected"
      ? "Data terhubung"
      : syncState === "error"
      ? "Gagal sinkron"
      : "Mode arsip lama";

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
              <Badge
                variant={syncState === "connected" ? "success" : syncState === "error" ? "error" : "info"}
                label={syncBadgeLabel}
              />
            </div>
            <p className="m-0 text-[11px] text-[var(--text-muted)] truncate">
              {isLegacyMode
                ? "Menampilkan lembar kerja versi sebelumnya (data terpisah tanpa mengubah workbook baru)."
                : "Simpan nilai dan rumus sel pada tab kustom. Tab Ringkasan, Produk & Jasa, Pembelian, dan Penjualan bersifat baca-saja dari Business Studio."}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {ready && canEdit && (
            <Button
              variant="primary"
              size="sm"
              label="Simpan lembar kerja"
              isDisabled={busy}
              onClick={() => void save()}
            />
          )}
          {ready && !canEdit && <span className="text-xs font-medium text-[var(--text-muted)]">Baca saja.</span>}

          <Button
            variant="secondary"
            size="sm"
            icon={<RefreshCw size={14} aria-hidden />}
            label="Sinkronkan"
            isDisabled={busy || !ready}
            onClick={() => void handleSyncClick()}
          />

          <div className="relative">
            <Button
              variant="secondary"
              size="sm"
              icon={<Download size={14} aria-hidden />}
              endContent={<ChevronDown size={13} aria-hidden />}
              label="Ekspor"
              isDisabled={!ready || exportState === "exporting"}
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

      {ready && !isLegacyMode && hasLegacy && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-xs"
          role="region"
          aria-label="Lembar kerja versi lama"
        >
          <span>Tersedia data lembar kerja versi sebelumnya.</span>
          <button
            type="button"
            className="font-semibold underline"
            disabled={busy}
            onClick={() => void requestModeSwitch("legacy")}
          >
            Buka lembar lama
          </button>
        </div>
      )}

      {ready && !isLegacyMode && legacyProbeError && (
        <div
          className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-xs"
          role="status"
          aria-label="Status pemeriksaan lembar lama"
        >
          <span>{legacyProbeError}</span>
          <button
            type="button"
            className="font-semibold underline"
            disabled={busy || probingLegacy}
            onClick={() => void retryLegacyProbe()}
          >
            {probingLegacy ? "Memeriksa…" : "Coba cek ulang"}
          </button>
        </div>
      )}

      {isLegacyMode && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-xs">
          <span>Mode lembar kerja versi sebelumnya aktif.</span>
          <button
            type="button"
            className="font-semibold underline"
            disabled={busy || (!ready && !error)}
            onClick={() => void requestModeSwitch("workbook")}
          >
            Kembali ke workbook baru
          </button>
        </div>
      )}

      {confirmSwitch && (
        <div
          className="flex flex-wrap items-center justify-between gap-3 px-3 py-2 rounded-lg bg-[var(--info-bg)] border border-[var(--info-border)] text-xs text-[var(--info-text)]"
          role="alertdialog"
          aria-label="Konfirmasi perubahan belum disimpan"
        >
          <span>Ada perubahan yang belum disimpan. Buang perubahan dan pindah tampilan?</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="font-semibold underline"
              disabled={busy}
              onClick={() => applyModeSwitch(confirmSwitch)}
            >
              Buang perubahan
            </button>
            <button
              type="button"
              className="font-semibold"
              disabled={busy}
              onClick={() => setConfirmSwitch(null)}
            >
              Batal
            </button>
          </div>
        </div>
      )}

      {message && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-[var(--info-bg)] border border-[var(--info-border)] text-xs text-[var(--info-text)]"
        >
          <span className="flex items-center gap-1.5">
            <Cloud size={14} aria-hidden />
            {message}
          </span>
          <button type="button" className="font-semibold underline" onClick={() => setMessage("")}>
            Tutup
          </button>
        </div>
      )}

      {error && (
        <div className="state-box error flex flex-wrap items-center justify-between gap-2">
          <p role="alert" className="text-sm font-medium m-0">
            {error}
          </p>
          {(conflict || !ready) && (
            <button
              type="button"
              className="font-semibold underline text-xs"
              disabled={busy}
              onClick={() => setAttempt((n) => n + 1)}
            >
              Muat ulang lembar kerja
            </button>
          )}
        </div>
      )}

      <div className="relative flex-1 min-h-0 rounded-xl overflow-hidden border border-[var(--border)] bg-[var(--surface)]">
        {!ready && !error && (
          <div className="absolute inset-0 z-10 p-4 bg-[var(--surface)] flex flex-col gap-3" aria-busy="true">
            <p role="status" className="m-0 text-xs text-[var(--text-muted)]">
              Memuat lembar kerja…
            </p>
            <div className="skeleton h-8 w-full rounded-lg" />
            <div className="skeleton h-8 w-3/4 rounded-lg" />
            <div className="skeleton flex-1 w-full rounded-lg" />
          </div>
        )}
        <div
          ref={hostRef}
          aria-label="Editor lembar kerja"
          className="worksheet-editor w-full h-full"
        />
      </div>
    </div>
  );
}
