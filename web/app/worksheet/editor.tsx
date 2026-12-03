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

type ConfirmTarget = "legacy" | "workbook" | null;

export default function Worksheet({ path, token }: { path: string; token: string }) {
  const host = useRef<HTMLDivElement>(null);
  const snapshot = useRef<() => Promise<IWorkbookData>>(null);
  const linkedIdsRef = useRef<Set<string>>(new Set());
  const revision = useRef(0);
  const saving = useRef(false);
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
    host.current!.append(container);
    setReady(false);
    setConflict(false);
    setConfirmSwitch(null);
    setLegacyProbeError("");
    setProbingLegacy(false);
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
        baselineRef.current = JSON.stringify(extractLegacyWorksheetCells(workbook.save()));
        revision.current = item.revision;
        canEditRef.current = item.can_edit;
        setHasLegacy(true);
        setCanEdit(item.can_edit);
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
          if (isCurrent() && item.can_edit && targetSheetId && isLinkedSheetId(targetSheetId, linkedIds)) {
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
      if (!isCurrent()) return;

      snapshot.current = async () => {
        if (workbook.isCellEditing() && !(await workbook.endEditingAsync())) {
          throw new Error("Active cell edit could not be committed.");
        }
        return workbook.save();
      };
      baselineRef.current = JSON.stringify(
        extractCustomWorkbookForSave(workbook.save(), 0, linkedIds).workbook,
      );
      revision.current = item.revision;
      canEditRef.current = item.can_edit;
      setCanEdit(item.can_edit);
      setReady(true);
    };

    loadWorkbook().catch((failure) => {
      if (isCurrent()) setError(failure instanceof ApiError ? failure.message : "Lembar kerja gagal dimuat.");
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

  async function retryLegacyProbe() {
    if (saving.current || busy || probingLegacy || isLegacyMode) return;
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
    if (saving.current || busy || !ready) return;
    if (!canEditRef.current || !snapshot.current) {
      applyModeSwitch(target);
      return;
    }
    const sessionId = activeSessionRef.current;
    try {
      const snap = await snapshot.current();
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

  async function save() {
    if (saving.current || busy || !snapshot.current) return;
    const sessionId = activeSessionRef.current;
    const expectedRevision = revision.current;
    const targetPath = isLegacyMode ? legacyPath : apiPath;
    const modeWasLegacy = isLegacyMode;
    const linkedIdsAtStart = linkedIdsRef.current;
    const snapFn = snapshot.current;

    saving.current = true;
    setBusy(true);
    setConfirmSwitch(null);
    setError("");
    setMessage("");
    setConflict(false);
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
      revision.current = item.revision;
      baselineRef.current = savedBaseline;
      setMessage("Lembar kerja tersimpan.");
    } catch (failure) {
      if (activeSessionRef.current !== sessionId || !mountedRef.current) return;
      if (failure instanceof ApiError) {
        if (failure.status === 409) setConflict(true);
        setError(failure.message);
      } else {
        setError(failure instanceof Error && failure.message ? failure.message : "Penyimpanan gagal. Coba simpan kembali.");
      }
    } finally {
      saving.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }

  return <>
    <p className="mb-3">
      {isLegacyMode
        ? "Menampilkan lembar kerja versi sebelumnya (data terpisah tanpa mengubah workbook baru)."
        : "Simpan nilai dan rumus sel pada tab kustom. Tab Ringkasan, Produk & Jasa, Pembelian, dan Penjualan bersifat baca-saja dari Business Studio."}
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
          disabled={busy}
          onClick={() => void requestModeSwitch("legacy")}
        >
          Buka lembar lama
        </button>
      </div>
    )}
    {ready && !isLegacyMode && legacyProbeError && (
      <div className="mt-3 flex flex-wrap items-center gap-3 text-sm" role="status" aria-label="Status pemeriksaan lembar lama">
        <span>{legacyProbeError}</span>
        <button
          type="button"
          disabled={busy || probingLegacy}
          onClick={() => void retryLegacyProbe()}
        >
          {probingLegacy ? "Memeriksa…" : "Coba cek ulang"}
        </button>
      </div>
    )}
    {isLegacyMode && (
      <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
        <button
          type="button"
          disabled={busy || (!ready && !error)}
          onClick={() => void requestModeSwitch("workbook")}
        >
          Kembali ke workbook baru
        </button>
      </div>
    )}
    {confirmSwitch && (
      <div className="mt-3 flex flex-wrap items-center gap-3 text-sm" role="alertdialog" aria-label="Konfirmasi perubahan belum disimpan">
        <span>Ada perubahan yang belum disimpan. Buang perubahan dan pindah tampilan?</span>
        <button
          type="button"
          disabled={busy}
          onClick={() => applyModeSwitch(confirmSwitch)}
        >
          Buang perubahan
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => setConfirmSwitch(null)}
        >
          Batal
        </button>
      </div>
    )}
    {message && <p role="status">{message}</p>}
    {error && <p role="alert">{error}</p>}
    {((!ready && error) || conflict) && (
      <button
        type="button"
        className="mt-2"
        disabled={busy}
        onClick={() => {
          if (saving.current || busy) return;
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
  </>;
}
