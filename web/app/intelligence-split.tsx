"use client";

import { Maximize2, Minimize2, PanelRightClose, PanelRightOpen, RotateCcw } from "lucide-react";
import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import {
  clampRightPanePct,
  computeRightPanePctFromPointer,
  loadSplitWorkspacePrefs,
  saveSplitWorkspacePrefs,
  SPLIT_DEFAULT_RIGHT_PCT,
  SPLIT_MAX_RIGHT_PCT,
  SPLIT_MIN_RIGHT_PCT,
  stepRightPanePct,
  type SplitWorkspacePrefs,
} from "./intelligence-split-prefs";

export function IntelligenceSplitWorkspace({
  accountId,
  workspaceId,
  primary,
  secondary,
  toolbarLeading,
  openSignal = 0,
}: {
  accountId: string;
  workspaceId: string;
  primary: ReactNode;
  secondary: ReactNode;
  toolbarLeading?: ReactNode;
  openSignal?: number;
}) {
  const panelId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const latestPctRef = useRef(SPLIT_DEFAULT_RIGHT_PCT);

  const [prefs, setPrefs] = useState<SplitWorkspacePrefs>(() =>
    loadSplitWorkspacePrefs(accountId, workspaceId),
  );
  const [resizing, setResizing] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);

  latestPctRef.current = prefs.rightWidthPct;

  useEffect(() => {
    setPrefs(loadSplitWorkspacePrefs(accountId, workspaceId));
    draggingRef.current = false;
    setResizing(false);
  }, [accountId, workspaceId]);

  useEffect(() => {
    if (openSignal <= 0) return;
    setPrefs((prev) => {
      if (prev.open) return prev;
      const next = { ...prev, open: true };
      saveSplitWorkspacePrefs(accountId, workspaceId, next);
      return next;
    });
  }, [openSignal, accountId, workspaceId]);

  useEffect(() => {
    const onPointerMove = (e: globalThis.PointerEvent) => {
      if (!draggingRef.current || !containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const nextPct = computeRightPanePctFromPointer(e.clientX, rect.left, rect.width);
      latestPctRef.current = nextPct;
      setPrefs((prev) => (prev.rightWidthPct === nextPct ? prev : { ...prev, rightWidthPct: nextPct }));
    };

    const finishDrag = () => {
      if (!draggingRef.current) return;
      draggingRef.current = false;
      setResizing(false);
      setPrefs((prev) => {
        const next = { ...prev, rightWidthPct: clampRightPanePct(latestPctRef.current) };
        saveSplitWorkspacePrefs(accountId, workspaceId, next);
        return next;
      });
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", finishDrag);
    window.addEventListener("pointercancel", finishDrag);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", finishDrag);
      window.removeEventListener("pointercancel", finishDrag);
    };
  }, [accountId, workspaceId]);

  function togglePanel() {
    setPrefs((prev) => {
      const next = { ...prev, open: !prev.open };
      saveSplitWorkspacePrefs(accountId, workspaceId, next);
      return next;
    });
  }

  function resetWidth() {
    setPrefs((prev) => {
      const next = { ...prev, rightWidthPct: SPLIT_DEFAULT_RIGHT_PCT };
      saveSplitWorkspacePrefs(accountId, workspaceId, next);
      return next;
    });
  }

  function handlePointerDown(e: PointerEvent<HTMLDivElement>) {
    if (!prefs.open || e.button !== 0) return;
    e.preventDefault();
    draggingRef.current = true;
    setResizing(true);
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // Ignore capture errors on synthetic pointers
    }
  }

  function handleSeparatorKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const nextPct = stepRightPanePct(prefs.rightWidthPct, e.key, e.shiftKey);
    if (nextPct === null) return;
    e.preventDefault();
    setPrefs((prev) => {
      const next = { ...prev, rightWidthPct: nextPct };
      saveSplitWorkspacePrefs(accountId, workspaceId, next);
      return next;
    });
  }

  const splitStyle = {
    "--intel-right-width": `${prefs.rightWidthPct}%`,
  } as CSSProperties;

  return (
    <div
      className="intel-split-shell"
      data-testid="intelligence-split-workspace"
      data-open={prefs.open}
      data-resizing={resizing}
    >
      <div className="intel-split-toolbar">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {toolbarLeading}
          <div className="intel-split-status text-xs text-[var(--text-secondary)] min-w-0">
            <span>
              Tata letak split: <strong>{prefs.open ? "Chat + Panel Kanan" : "Fokus Chat"}</strong>
            </span>
            {prefs.open && (
              <span className="intel-split-ratio tabular-nums" data-testid="intelligence-split-ratio">
                Panel kanan {prefs.rightWidthPct}%
              </span>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {prefs.open && prefs.rightWidthPct !== SPLIT_DEFAULT_RIGHT_PCT && (
            <button
              type="button"
              className="btn-secondary intel-split-reset text-xs"
              onClick={resetWidth}
              aria-label="Reset lebar panel AI Business Review"
            >
              <RotateCcw size={14} aria-hidden />
              <span>Reset ukuran</span>
            </button>
          )}
          {prefs.open && (
            <button
              type="button"
              className="btn-secondary text-xs"
              onClick={() => setFullscreen((v) => !v)}
              aria-label={fullscreen ? "Kembali ke Percakapan" : "Layar penuh panel analisis"}
            >
              {fullscreen ? <Minimize2 size={14} aria-hidden /> : <Maximize2 size={14} aria-hidden />}
              <span>{fullscreen ? "Kembali ke Percakapan" : "Fullscreen"}</span>
            </button>
          )}
          <button
            type="button"
            className="btn-secondary !min-h-[44px] text-xs"
            aria-expanded={prefs.open}
            aria-controls={panelId}
            data-testid="intelligence-split-toggle"
            onClick={() => {
              if (prefs.open) setFullscreen(false);
              togglePanel();
            }}
          >
            {prefs.open ? <PanelRightClose size={15} aria-hidden /> : <PanelRightOpen size={15} aria-hidden />}
            <span>{prefs.open ? "Tutup Canvas" : "Canvas Analisis"}</span>
          </button>
        </div>
      </div>

      <div
        ref={containerRef}
        className="intel-split-body"
        data-open={prefs.open}
        data-fullscreen={fullscreen}
        data-resizing={resizing}
        style={splitStyle}
      >
        <div className="intel-split-primary min-w-0" hidden={prefs.open && fullscreen} data-testid="intelligence-split-primary">
          {primary}
        </div>

        {prefs.open && !fullscreen && (
          <div
            role="separator"
            tabIndex={0}
            aria-orientation="vertical"
            aria-label="Ubah lebar panel AI Business Review"
            aria-controls={panelId}
            aria-valuemin={SPLIT_MIN_RIGHT_PCT}
            aria-valuemax={SPLIT_MAX_RIGHT_PCT}
            aria-valuenow={prefs.rightWidthPct}
            aria-valuetext={`${prefs.rightWidthPct}%`}
            data-testid="intelligence-split-handle"
            className="intel-split-handle"
            onPointerDown={handlePointerDown}
            onKeyDown={handleSeparatorKeyDown}
          >
            <span className="intel-split-grip" aria-hidden="true" />
          </div>
        )}

        <aside
          id={panelId}
          className="intel-split-secondary min-w-0"
          data-testid="intelligence-split-secondary"
          hidden={!prefs.open}
          aria-label="Panel AI Business Review"
        >
          {secondary}
        </aside>
      </div>
    </div>
  );
}
