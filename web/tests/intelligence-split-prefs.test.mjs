import test from "node:test";
import assert from "node:assert/strict";
import {
  clampRightPanePct,
  computeRightPanePctFromPointer,
  DEFAULT_SPLIT_PREFS,
  getSplitPrefsStorageKey,
  loadSplitWorkspacePrefs,
  saveSplitWorkspacePrefs,
  SPLIT_DEFAULT_RIGHT_PCT,
  SPLIT_MAX_RIGHT_PCT,
  SPLIT_MIN_RIGHT_PCT,
  stepRightPanePct,
} from "../app/intelligence-split-prefs.ts";

function createMemoryStorage() {
  const map = new Map();
  return {
    map,
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, val) {
      map.set(key, String(val));
    },
  };
}

test("clampRightPanePct enforces bounds and handles non-finite numbers", () => {
  assert.equal(clampRightPanePct(10), SPLIT_MIN_RIGHT_PCT);
  assert.equal(clampRightPanePct(90), SPLIT_MAX_RIGHT_PCT);
  assert.equal(clampRightPanePct(38.6), 39);
  assert.equal(clampRightPanePct(Number.NaN), SPLIT_DEFAULT_RIGHT_PCT);
  assert.equal(clampRightPanePct(Number.POSITIVE_INFINITY), SPLIT_DEFAULT_RIGHT_PCT);
});

test("computeRightPanePctFromPointer computes right pane percentage and clamps", () => {
  // Container [100..1100] width 1000, pointer at 700 => right pane = 400 / 1000 = 40%
  assert.equal(computeRightPanePctFromPointer(700, 100, 1000), 40);
  // Pointer near left edge => clamped to max 55%
  assert.equal(computeRightPanePctFromPointer(150, 100, 1000), SPLIT_MAX_RIGHT_PCT);
  // Pointer near right edge => clamped to min 25%
  assert.equal(computeRightPanePctFromPointer(1050, 100, 1000), SPLIT_MIN_RIGHT_PCT);
  // Invalid width falls back to default
  assert.equal(computeRightPanePctFromPointer(500, 0, 0), SPLIT_DEFAULT_RIGHT_PCT);
});

test("stepRightPanePct supports ArrowLeft, ArrowRight, Shift, Home, and End", () => {
  assert.equal(stepRightPanePct(35, "ArrowLeft", false), 37);
  assert.equal(stepRightPanePct(35, "ArrowLeft", true), 40);
  assert.equal(stepRightPanePct(35, "ArrowRight", false), 33);
  assert.equal(stepRightPanePct(35, "ArrowRight", true), 30);
  assert.equal(stepRightPanePct(35, "Home", false), SPLIT_MIN_RIGHT_PCT);
  assert.equal(stepRightPanePct(35, "End", false), SPLIT_MAX_RIGHT_PCT);
  assert.equal(stepRightPanePct(SPLIT_MIN_RIGHT_PCT, "ArrowRight", false), SPLIT_MIN_RIGHT_PCT);
  assert.equal(stepRightPanePct(SPLIT_MAX_RIGHT_PCT, "ArrowLeft", false), SPLIT_MAX_RIGHT_PCT);
  assert.equal(stepRightPanePct(35, "Enter", false), null);
});

test("split preferences persist locally partitioned per account and workspace without transcript data", () => {
  const storage = createMemoryStorage();
  saveSplitWorkspacePrefs("acct_1", "ws_a", { open: false, rightWidthPct: 48 }, storage);
  saveSplitWorkspacePrefs("acct_1", "ws_b", { open: true, rightWidthPct: 29 }, storage);
  saveSplitWorkspacePrefs("acct_2", "ws_a", { open: true, rightWidthPct: 52 }, storage);

  assert.deepEqual(loadSplitWorkspacePrefs("acct_1", "ws_a", storage), { open: false, rightWidthPct: 48 });
  assert.deepEqual(loadSplitWorkspacePrefs("acct_1", "ws_b", storage), { open: true, rightWidthPct: 29 });
  assert.deepEqual(loadSplitWorkspacePrefs("acct_2", "ws_a", storage), { open: true, rightWidthPct: 52 });
  assert.deepEqual(loadSplitWorkspacePrefs("acct_2", "ws_b", storage), DEFAULT_SPLIT_PREFS);

  const key = getSplitPrefsStorageKey("acct_1", "ws_a");
  assert.ok(key);
  const raw = JSON.parse(storage.getItem(key));
  assert.deepEqual(Object.keys(raw).sort(), ["open", "rightWidthPct"]);
});

test("corrupt storage, empty partition keys, and throwing storage degrade safely", () => {
  const storage = createMemoryStorage();
  const key = getSplitPrefsStorageKey("acct_1", "ws_a");
  storage.setItem(key, "{invalid-json");
  assert.deepEqual(loadSplitWorkspacePrefs("acct_1", "ws_a", storage), DEFAULT_SPLIT_PREFS);

  storage.setItem(key, JSON.stringify({ open: false, rightWidthPct: 999 }));
  assert.deepEqual(loadSplitWorkspacePrefs("acct_1", "ws_a", storage), {
    open: false,
    rightWidthPct: SPLIT_MAX_RIGHT_PCT,
  });

  assert.equal(getSplitPrefsStorageKey("", "ws_a"), null);
  assert.equal(getSplitPrefsStorageKey("acct_1", "   "), null);

  const throwingStorage = {
    getItem() {
      throw new Error("blocked");
    },
    setItem() {
      throw new Error("quota");
    },
  };
  assert.deepEqual(loadSplitWorkspacePrefs("acct_1", "ws_a", throwingStorage), DEFAULT_SPLIT_PREFS);
  assert.doesNotThrow(() => saveSplitWorkspacePrefs("acct_1", "ws_a", { open: false, rightWidthPct: 40 }, throwingStorage));
});
