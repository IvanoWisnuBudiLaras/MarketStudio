export const SPLIT_MIN_RIGHT_PCT = 25;
export const SPLIT_MAX_RIGHT_PCT = 60;
export const SPLIT_DEFAULT_RIGHT_PCT = 48;
export const SPLIT_KEYBOARD_STEP_PCT = 2;
export const SPLIT_KEYBOARD_LARGE_STEP_PCT = 5;

export type SplitWorkspacePrefs = {
  open: boolean;
  rightWidthPct: number;
};

export const DEFAULT_SPLIT_PREFS: SplitWorkspacePrefs = {
  open: false,
  rightWidthPct: SPLIT_DEFAULT_RIGHT_PCT,
};

export function clampRightPanePct(value: number): number {
  if (!Number.isFinite(value)) return SPLIT_DEFAULT_RIGHT_PCT;
  const rounded = Math.round(value);
  return Math.min(SPLIT_MAX_RIGHT_PCT, Math.max(SPLIT_MIN_RIGHT_PCT, rounded));
}

export function computeRightPanePctFromPointer(
  clientX: number,
  containerLeft: number,
  containerWidth: number,
): number {
  if (!Number.isFinite(clientX) || !Number.isFinite(containerLeft) || !Number.isFinite(containerWidth) || containerWidth <= 0) {
    return SPLIT_DEFAULT_RIGHT_PCT;
  }
  const rawPct = ((containerLeft + containerWidth - clientX) / containerWidth) * 100;
  return clampRightPanePct(rawPct);
}

export function stepRightPanePct(currentPct: number, key: string, shiftKey = false): number | null {
  const step = shiftKey ? SPLIT_KEYBOARD_LARGE_STEP_PCT : SPLIT_KEYBOARD_STEP_PCT;
  if (key === "ArrowLeft") return clampRightPanePct(currentPct + step);
  if (key === "ArrowRight") return clampRightPanePct(currentPct - step);
  if (key === "Home") return SPLIT_MIN_RIGHT_PCT;
  if (key === "End") return SPLIT_MAX_RIGHT_PCT;
  return null;
}

export function getSplitPrefsStorageKey(accountId: string, workspaceId: string): string | null {
  const a = accountId.trim();
  const w = workspaceId.trim();
  if (!a || !w) return null;
  return `marketstudio.intel_split:${encodeURIComponent(a)}::${encodeURIComponent(w)}`;
}

function resolveStorage(override?: Pick<Storage, "getItem" | "setItem"> | null): Storage | null {
  if (override !== undefined) return override as Storage | null;
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function loadSplitWorkspacePrefs(
  accountId: string,
  workspaceId: string,
  storage?: Pick<Storage, "getItem"> | null,
): SplitWorkspacePrefs {
  const key = getSplitPrefsStorageKey(accountId, workspaceId);
  if (!key) return { ...DEFAULT_SPLIT_PREFS };
  const target = storage === undefined ? resolveStorage() : storage;
  if (!target) return { ...DEFAULT_SPLIT_PREFS };

  try {
    const raw = target.getItem(key);
    if (!raw) return { ...DEFAULT_SPLIT_PREFS };
    const parsed = JSON.parse(raw) as Partial<SplitWorkspacePrefs> | null;
    if (!parsed || typeof parsed !== "object") return { ...DEFAULT_SPLIT_PREFS };
    return {
      open: typeof parsed.open === "boolean" ? parsed.open : DEFAULT_SPLIT_PREFS.open,
      rightWidthPct: clampRightPanePct(Number(parsed.rightWidthPct)),
    };
  } catch {
    return { ...DEFAULT_SPLIT_PREFS };
  }
}

export function saveSplitWorkspacePrefs(
  accountId: string,
  workspaceId: string,
  prefs: SplitWorkspacePrefs,
  storage?: Pick<Storage, "setItem"> | null,
): void {
  const key = getSplitPrefsStorageKey(accountId, workspaceId);
  if (!key) return;
  const target = storage === undefined ? resolveStorage() : storage;
  if (!target) return;

  try {
    target.setItem(
      key,
      JSON.stringify({
        open: Boolean(prefs.open),
        rightWidthPct: clampRightPanePct(prefs.rightWidthPct),
      }),
    );
  } catch {
    // Ignore storage quota or private-mode restriction
  }
}
