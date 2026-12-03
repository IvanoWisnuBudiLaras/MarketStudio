"use client";

import { useEffect, useRef, useState } from "react";
import { createUniver, LocaleType, type IWorkbookData } from "@univerjs/presets";
import { UniverSheetsCorePreset } from "@univerjs/preset-sheets-core";
import enUS from "@univerjs/preset-sheets-core/locales/en-US";
import "@univerjs/preset-sheets-core/lib/index.css";
import { api, ApiError } from "../client";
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

export default function Worksheet({ path, token }: { path: string; token: string }) {
  const host = useRef<HTMLDivElement>(null);
  const snapshot = useRef<() => Promise<IWorkbookData>>(null);
  const linkedIdsRef = useRef<Set<string>>(new Set());
  const revision = useRef(0);
  const saving = useRef(false);
  const [attempt, setAttempt] = useState(0);
  const [ready, setReady] = useState(false);
  const [canEdit, setCanEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [hasLegacy, setHasLegacy] = useState(false);
  const [legacyModeForPath, setLegacyModeForPath] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  const apiPath = toWorkbookApiPath(path);
  const legacyPath = toLegacyWorksheetApiPath(path);
  const isLegacyMode = legacyModeForPath === apiPath;

  useEffect(() => {
    let active = true;
    let dispose: (() => void) | undefined;
    const container = document.createElement("div");
    container.style.height = "100%";
    host.current!.append(container);
    setReady(false);
    setConflict(false);
    if (!isLegacyMode) setHasLegacy(false);

    const loadWorkbook = async () => {
      if (isLegacyMode) {
        const { item } = await api<{ item: LegacyWorksheetDocument }>(legacyPath, token);
        if (!active) return;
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
        const workbook = univerAPI.createWorkbook(buildUniverLegacyWorksheet(item));
        workbook.setEditable(item.can_edit);
        const commandGuard = univerAPI.addEvent(univerAPI.Event.BeforeCommandExecute, (event) => {
          if (!item.can_edit && isProtectedLinkedCommand(event.id, LEGACY_SHEET_ID, new Set(), false)) {
            event.cancel = true;
          }
        });
        dispose = () => {
          commandGuard.dispose();
          univer.dispose();
        };
        snapshot.current = async () => {
          if (workbook.isCellEditing() && !(await workbook.endEditingAsync())) {
            throw new Error("Active cell edit could not be committed.");
          }
          return workbook.save();
        };
        revision.current = item.revision;
        setHasLegacy(true);
        setCanEdit(item.can_edit);
        setReady(true);
        return;
      }

      const [wbResult, legacyProbe] = await Promise.allSettled([
        api<{ item: WorkbookDocumentResponse }>(apiPath, token),
        api<{ item: LegacyWorksheetDocument }>(legacyPath, token),
      ]);
      if (!active) return;
      if (wbResult.status === "rejected") {
        throw wbResult.reason;
      }
      const { item } = wbResult.value;
      const legacyFound =
        legacyProbe.status === "fulfilled" && hasLegacyWorksheetCells(legacyProbe.value.item?.cells);
      setHasLegacy(legacyFound);

      const linkedIds = collectLinkedSheetIds(item);
      linkedIdsRef.current = linkedIds;

      const { univer, univerAPI } = createUniver({
        locale: LocaleType.EN_US,
        locales: { [LocaleType.EN_US]: enUS },
        presets: [
          UniverSheetsCorePreset({
            container,
            header: false,
            toolbar: false,
            footer: {
              sheetBar: true,
              statisticBar: false,
              menus: false,
              zoomSlider: false,
            },
            contextMenu: false,
            disableAutoFocus: true,
          }),
        ],
      });

      const workbook = univerAPI.createWorkbook(buildUniverWorkbookFromResponse(item));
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
          if (active && item.can_edit && targetSheetId && isLinkedSheetId(targetSheetId, linkedIds)) {
            setMessage("Sheet terhubung Business Studio bersifat baca-saja.");
          }
        }
      });

      dispose = () => {
        commandGuard.dispose();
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
      if (!active) return;

      snapshot.current = async () => {
        if (workbook.isCellEditing() && !(await workbook.endEditingAsync())) {
          throw new Error("Active cell edit could not be committed.");
        }
        return workbook.save();
      };
      revision.current = item.revision;
      setCanEdit(item.can_edit);
      setReady(true);
    };

    loadWorkbook().catch((failure) => {
      if (active) setError(failure instanceof ApiError ? failure.message : "Lembar kerja gagal dimuat.");
    });
    return () => {
      active = false;
      snapshot.current = null;
      queueMicrotask(() => {
        dispose?.();
        container.remove();
      });
    };
  }, [apiPath, legacyPath, token, attempt, isLegacyMode]);

  async function save() {
    if (saving.current || !snapshot.current) return;
    saving.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    setConflict(false);
    try {
      const snap = await snapshot.current();
      const targetPath = isLegacyMode ? legacyPath : apiPath;
      const body = isLegacyMode
        ? { cells: extractLegacyWorksheetCells(snap), revision: revision.current }
        : extractCustomWorkbookForSave(snap, revision.current, linkedIdsRef.current);
      const { item } = await api<{ item: { revision: number } }>(targetPath, token, body, undefined, "PUT");
      revision.current = item.revision;
      setMessage("Lembar kerja tersimpan.");
    } catch (failure) {
      if (failure instanceof ApiError) {
        if (failure.status === 409) setConflict(true);
        setError(failure.message);
      } else {
        setError(failure instanceof Error && failure.message ? failure.message : "Penyimpanan gagal. Coba simpan kembali.");
      }
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }

  return <>
    <p className="mb-3">
      {isLegacyMode
        ? "Menampilkan lembar kerja versi sebelumnya (data terpisah tanpa mengubah workbook baru)."
        : "Simpan nilai dan rumus sel pada tab kustom. Tab Ringkasan dan Produk & Jasa bersifat baca-saja dari Business Studio."}
    </p>
    {!ready && !error && <p role="status">Memuat lembar kerja…</p>}
    <div className="worksheet-editor relative h-[420px] min-w-0 overflow-hidden rounded-lg border border-slate-200"
      aria-label="Editor lembar kerja" ref={host} />
    {ready && canEdit && <button className="mt-3" disabled={busy} onClick={save}>Simpan lembar kerja</button>}
    {ready && !canEdit && <p>Baca saja.</p>}
    {ready && !isLegacyMode && hasLegacy && (
      <div className="mt-3 flex flex-wrap items-center gap-3 text-sm" role="region" aria-label="Lembar kerja versi lama">
        <span>Tersedia data lembar kerja versi sebelumnya.</span>
        <button
          type="button"
          onClick={() => {
            setError("");
            setMessage("");
            setConflict(false);
            setLegacyModeForPath(apiPath);
          }}
        >
          Buka lembar lama
        </button>
      </div>
    )}
    {isLegacyMode && (
      <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
        <button
          type="button"
          onClick={() => {
            setError("");
            setMessage("");
            setConflict(false);
            setLegacyModeForPath(null);
          }}
        >
          Kembali ke workbook baru
        </button>
      </div>
    )}
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
    {((!ready && error) || conflict) && (
      <button
        type="button"
        className="mt-2"
        onClick={() => {
          setConflict(false);
          setError("");
          setMessage("");
          setAttempt((n) => n + 1);
        }}
      >
        Muat ulang lembar kerja
      </button>
    )}
  </>;
}
