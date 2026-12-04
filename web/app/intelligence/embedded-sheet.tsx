"use client";

import { useEffect, useRef, useState } from "react";
import { createUniver, LocaleType, type ICellData } from "@univerjs/presets";
import { UniverSheetsCorePreset } from "@univerjs/preset-sheets-core";
import enUS from "@univerjs/preset-sheets-core/locales/en-US";
import "@univerjs/preset-sheets-core/lib/index.css";
import { useTheme } from "../theme";
import { buildUniverTheme } from "../worksheet/univer-theme";
import { artifactCell } from "./artifact-schema";
import { labelUniverControls } from "../worksheet/univer-accessibility";

export interface EmbeddedSheetProps {
  sheetId: string;
  sheetName: string;
  columns?: string[];
  rows?: (string | number)[][];
  minimal?: boolean;
}

export default function EmbeddedSheet({ sheetId, sheetName, columns = [], rows = [], minimal = false }: EmbeddedSheetProps) {
  const { preset, resolvedMode } = useTheme();
  const hostRef = useRef<HTMLDivElement>(null);
  const univerApiRef = useRef<ReturnType<typeof createUniver>["univerAPI"] | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let active = true;
    let dispose: (() => void) | undefined;
    const container = document.createElement("div");
    container.style.height = "100%";
    container.style.width = "100%";
    container.style.position = "relative";
    hostRef.current?.append(container);
    const stopLabeling = hostRef.current ? labelUniverControls(hostRef.current) : undefined;

    const cellData: Record<number, Record<number, ICellData>> = {};
    if (columns.length > 0) {
      cellData[0] = {};
      columns.forEach((col, cIdx) => {
        cellData[0][cIdx] = { ...artifactCell(col), s: { bl: 1 } };
      });
    }
    rows.forEach((r, rIdx) => {
      const targetRow = columns.length > 0 ? rIdx + 1 : rIdx;
      cellData[targetRow] = {};
      r.forEach((val, cIdx) => {
        cellData[targetRow][cIdx] = artifactCell(val);
      });
    });

    const { univer, univerAPI } = createUniver({
      locale: LocaleType.EN_US,
      locales: { [LocaleType.EN_US]: enUS },
      presets: [
        UniverSheetsCorePreset({
          container,
          header: !minimal,
          toolbar: !minimal,
          footer: minimal ? false : {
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

    const workbook = univerAPI.createWorkbook({
      id: `intel-${sheetId}`,
      name: sheetName,
      sheetOrder: [sheetId],
      sheets: {
        [sheetId]: {
          id: sheetId,
          name: sheetName,
          rowCount: 100,
          columnCount: 26,
          cellData,
        },
      },
    });
    // Artifact storage currently persists the supplied cells, not Univer edits.
    workbook.setEditable(false);

    dispose = () => univer.dispose();
    if (active) setReady(true);

    return () => {
      active = false;
      stopLabeling?.();
      univerApiRef.current = null;
      queueMicrotask(() => {
        dispose?.();
        container.remove();
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sheetId, minimal]);

  useEffect(() => {
    const api = univerApiRef.current;
    if (!api) return;
    api.setTheme(buildUniverTheme(preset));
    api.toggleDarkMode(resolvedMode === "dark");
  }, [preset, resolvedMode]);

  return (
    <div className="relative w-full h-full min-h-[380px] rounded-lg overflow-hidden border border-[var(--border)] bg-[var(--surface)]">
      <p className="sr-only">Spreadsheet artefak ini baca-saja; pengeditan belum didukung.</p>
      {!ready && (
        <div className="absolute inset-0 z-10 p-4 bg-[var(--surface)] flex flex-col gap-2" aria-busy="true">
          <div className="skeleton h-7 w-full rounded" />
          <div className="skeleton flex-1 w-full rounded" />
        </div>
      )}
      <div ref={hostRef} className="worksheet-editor w-full h-full" aria-label={`Spreadsheet ${sheetName}`} />
    </div>
  );
}
