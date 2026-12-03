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
import { createInitialWorkbookData, WORKSHEET_TABS } from "./sheets-schema";
import { useTheme } from "../theme";
import { buildUniverTheme } from "./univer-theme";
import type {
  SpreadsheetExportFormat,
  SpreadsheetExportState,
  SpreadsheetSaveState,
  SpreadsheetSyncState,
} from "./types";

export default function Worksheet({ path: _path, token: _token }: { path: string; token: string }) {
  const { preset, resolvedMode } = useTheme();
  const hostRef = useRef<HTMLDivElement>(null);
  const univerApiRef = useRef<ReturnType<typeof createUniver>["univerAPI"] | null>(null);
  const snapshotRef = useRef<(() => Promise<IWorkbookData>) | null>(null);
  const [ready, setReady] = useState(false);
  const [initError, setInitError] = useState("");
  const [fullscreen, setFullscreen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [notice, setNotice] = useState("");

  const [saveState, setSaveState] = useState<SpreadsheetSaveState>("idle");
  const revisionRef = useRef<number>(0);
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

    try {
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
          }),
        ],
      });

      univerApiRef.current = univerAPI;
      univerAPI.setTheme(buildUniverTheme(preset));
      univerAPI.toggleDarkMode(resolvedMode === "dark");

      const workbook = univerAPI.createWorkbook(createInitialWorkbookData(preset));
      const protectedIds = new Set(WORKSHEET_TABS.map((t) => t.id));
      const beforeDisposable = univerAPI.addEvent(univerAPI.Event.BeforeCommandExecute, (event) => {
        if (event.id === "sheet.command.remove-sheet") {
          const targetId =
            (event.params as { subUnitId?: string } | undefined)?.subUnitId ??
            workbook.getActiveSheet()?.getSheetId();
          if (targetId && protectedIds.has(targetId)) {
            if (active) setNotice("Sheet template bawaan tidak dapat dihapus.");
            event.cancel = true;
          }
        }
      });
      univerApiRef.current = univerAPI;
      const authHdrs: Record<string, string> = _token
        ? { Authorization: `Bearer ${_token}`, "x-session-token": _token }
        : {};
      if (_path) {
        fetch(`${_path}/worksheet`, { headers: authHdrs })
          .then((r) => (r.ok ? r.json() : null))
          .then((res) => {
            if (!active || !res?.data) return;
            if (typeof res.data.revision === "number") revisionRef.current = res.data.revision;
            if (res.data.cells_json) {
              try {
                const parsed = JSON.parse(res.data.cells_json);
                if (parsed?.sheets) univerAPI.createWorkbook(parsed);
              } catch {
                // ignore invalid snapshot
              }
            }
            setSaveState("saved");
          })
          .catch(() => {});
      }

      let saveTimer: ReturnType<typeof setTimeout> | undefined;
      const valueSub = univerAPI.addEvent(univerAPI.Event.SheetValueChanged, () => {
        if (!_path) return;
        setSaveState("unsaved");
        if (saveTimer) clearTimeout(saveTimer);
        saveTimer = setTimeout(async () => {
          const snap = univerAPI.getActiveWorkbook()?.save();
          if (!snap) return;
          setSaveState("saving");
          try {
            const putRes = await fetch(`${_path}/worksheet`, {
              method: "PUT",
              headers: { "Content-Type": "application/json", ...authHdrs },
              body: JSON.stringify({ expected_revision: revisionRef.current, cells_json: JSON.stringify(snap) }),
            });
            if (putRes.ok) {
              const json = (await putRes.json().catch(() => null)) as { data?: { revision?: number } } | null;
              if (typeof json?.data?.revision === "number") revisionRef.current = json.data.revision;
              setSaveState("saved");
            } else {
              setSaveState("error");
            }
          } catch {
            setSaveState("error");
          }
        }, 1200);
      });

      dispose = () => {
        if (saveTimer) clearTimeout(saveTimer);
        valueSub?.dispose?.();
        univerApiRef.current = null;
        beforeDisposable.dispose();
        univer.dispose();
      };
      snapshotRef.current = async () => {
        if (workbook.isCellEditing() && !(await workbook.endEditingAsync())) {
          throw new Error("Active cell edit could not be committed.");
        }
        return workbook.save();
      };

      if (active) setReady(true);
    } catch (err) {
      if (active) {
        setInitError(err instanceof Error ? err.message : "Gagal memuat editor spreadsheet.");
      }
    }

    return () => {
      active = false;
      univerApiRef.current = null;
      snapshotRef.current = null;
      queueMicrotask(() => {
        dispose?.();
        container.remove();
      });
    };
  }, []);

  useEffect(() => {
    const api = univerApiRef.current;
    if (!api) return;
    api.setTheme(buildUniverTheme(preset));
    api.toggleDarkMode(resolvedMode === "dark");
  }, [preset, resolvedMode]);

  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setFullscreen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [fullscreen]);

  function handleSyncClick() {
    setSyncState("not_integrated");
    setNotice("Sinkronisasi otomatis dengan Business Studio belum terintegrasi pada tahap frontend ini.");
  }

  async function handleExportClick(format: SpreadsheetExportFormat) {
    setExportMenuOpen(false);
    const workbook = univerApiRef.current?.getActiveWorkbook();
    const snapshot = workbook?.save() as
      | { name?: string; sheetOrder?: string[]; sheets?: Record<string, { name?: string; cellData?: Record<string, Record<string, { v?: unknown; f?: string }>> }> }
      | undefined;
    if (!snapshot?.sheets) {
      setExportState("error");
      setNotice("Workbook belum siap diekspor.");
      return;
    }

    if (format === "csv") {
      const firstId = snapshot.sheetOrder?.[0] ?? Object.keys(snapshot.sheets)[0];
      const cellData = (firstId && snapshot.sheets[firstId]?.cellData) || {};
      const rowIndices = Object.keys(cellData).map(Number).filter((n) => !Number.isNaN(n));
      const maxRow = rowIndices.length ? Math.max(...rowIndices) : 0;
      const csvRows: string[] = [];
      for (let r = 0; r <= maxRow; r++) {
        const rowObj = cellData[String(r)] || {};
        const colIndices = Object.keys(rowObj).map(Number).filter((n) => !Number.isNaN(n));
        const maxCol = colIndices.length ? Math.max(...colIndices) : -1;
        const cols: string[] = [];
        for (let c = 0; c <= maxCol; c++) {
          const raw = rowObj[String(c)]?.v ?? "";
          let str = String(raw);
          if (/^[=+\-@\t\r]/.test(str)) str = `'${str}`;
          cols.push(`"${str.replace(/"/g, '""')}"`);
        }
        csvRows.push(cols.join(","));
      }
      const blob = new Blob(["\uFEFF" + csvRows.join("\r\n")], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${snapshot.name || "marketstudio-sheet"}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      setExportState("idle");
      setNotice("Ekspor .csv berhasil diunduh.");
      return;
    }

    try {
      setExportState("exporting");
      const res = await fetch(`${_path}/worksheet/export`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(_token ? { Authorization: `Bearer ${_token}`, "x-session-token": _token } : {}),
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
              <Badge
                variant={syncState === "connected" ? "success" : syncState === "error" ? "error" : "info"}
                label={syncBadgeLabel}
              />
            </div>
            <p className="m-0 text-[11px] text-[var(--text-muted)] truncate">
              Kelola dan analisis data usaha dalam satu spreadsheet terintegrasi.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <Button
            variant="secondary"
            size="sm"
            icon={<RefreshCw size={14} aria-hidden />}
            label="Sinkronkan"
            onClick={handleSyncClick}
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
                  onClick={() => handleExportClick("xlsx")}
                >
                  Ekspor ke .xlsx
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="w-full text-left px-3 py-2 text-xs hover:bg-[var(--surface-elevated)] text-[var(--text-primary)]"
                  onClick={() => handleExportClick("csv")}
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

      {initError ? (
        <div className="state-box error" role="alert">
          <p className="text-sm font-medium">{initError}</p>
        </div>
      ) : (
        <div className="relative flex-1 min-h-0 rounded-xl overflow-hidden border border-[var(--border)] bg-[var(--surface)]">
          {!ready && (
            <div className="absolute inset-0 z-10 p-4 bg-[var(--surface)] flex flex-col gap-3" aria-busy="true">
              <div className="skeleton h-8 w-full rounded-lg" />
              <div className="skeleton h-8 w-3/4 rounded-lg" />
              <div className="skeleton flex-1 w-full rounded-lg" />
            </div>
          )}
          <div ref={hostRef} aria-label="Editor spreadsheet Univer" className="worksheet-editor w-full h-full" />
        </div>
      )}
    </div>
  );
}
