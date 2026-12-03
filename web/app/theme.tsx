"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

export type ThemePreset = "ocean-blue" | "monochrome-coffee" | "pastel-bloom";
export type ThemeMode = "light" | "dark" | "system";

const LEGACY_PRESET_MAP: Record<string, ThemePreset> = {
  "ocean-teal": "ocean-blue",
  "warm-monochrome": "monochrome-coffee",
  "pastel-playful": "pastel-bloom",
};

export function normalizePreset(raw: string | null): ThemePreset {
  if (!raw) return "ocean-blue";
  if (raw === "ocean-blue" || raw === "monochrome-coffee" || raw === "pastel-bloom") return raw;
  return LEGACY_PRESET_MAP[raw] ?? "ocean-blue";
}

export function normalizeMode(raw: string | null): ThemeMode {
  if (raw === "light" || raw === "dark" || raw === "system") return raw;
  return "light";
}

export interface ThemePresetMeta {
  id: ThemePreset;
  label: string;
  desc: string;
  /** [sidebar, primary, canvas, surfaceSubtle, accent] */
  swatches: [string, string, string, string, string];
  /** [sidebar, primary, canvas, surface, accent] */
  darkSwatches: [string, string, string, string, string];
}

export const THEME_PRESETS: ThemePresetMeta[] = [
  {
    id: "ocean-blue",
    label: "Ocean Blue",
    desc: "Profesional, modern, dan tenang dengan dominasi navy serta biru laut.",
    swatches: ["#071B2B", "#167D8D", "#EEEEEE", "#E7F4F5", "#B9E4E8"],
    darkSwatches: ["#091F30", "#58BCCA", "#071B2B", "#102D40", "#19465A"],
  },
  {
    id: "monochrome-coffee",
    label: "Monochrome Coffee",
    desc: "Minimalis premium dengan hitam lembut, putih tulang, dan nuansa kopi hangat.",
    swatches: ["#242424", "#242424", "#F5F2EB", "#EDEAE4", "#65615D"],
    darkSwatches: ["#171412", "#E7E5E4", "#141210", "#1C1917", "#A8A29E"],
  },
  {
    id: "pastel-bloom",
    label: "Pastel Bloom",
    desc: "Imut, lembut, dan playful dengan aksen pastel yang tetap profesional.",
    swatches: ["#FFF3E8", "#397F7E", "#FFFAF5", "#FFEFD2", "#F5A89A"],
    darkSwatches: ["#302533", "#85C8C4", "#29212B", "#382B39", "#F5A89A"],
  },
];

interface ThemeContextValue {
  preset: ThemePreset;
  mode: ThemeMode;
  resolvedMode: "light" | "dark";
  setPreset: (p: ThemePreset) => void;
  setMode: (m: ThemeMode) => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  preset: "ocean-blue",
  mode: "light",
  resolvedMode: "light",
  setPreset: () => {},
  setMode: () => {},
});

export function useTheme() {
  return useContext(ThemeContext);
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preset, setPresetState] = useState<ThemePreset>(() => {
    if (typeof document !== "undefined") {
      return normalizePreset(document.documentElement.getAttribute("data-theme-preset"));
    }
    return "ocean-blue";
  });

  const [mode, setModeState] = useState<ThemeMode>(() => {
    if (typeof window !== "undefined") {
      try {
        return normalizeMode(localStorage.getItem("marketstudio.theme.mode"));
      } catch {
        return "light";
      }
    }
    return "light";
  });

  const [systemDark, setSystemDark] = useState<boolean>(() => {
    if (typeof window !== "undefined") {
      return window.matchMedia("(prefers-color-scheme: dark)").matches;
    }
    return false;
  });

  useEffect(() => {
    try {
      const savedPreset = localStorage.getItem("marketstudio.theme.preset");
      const savedMode = localStorage.getItem("marketstudio.theme.mode");
      const normP = normalizePreset(savedPreset);
      const normM = normalizeMode(savedMode);
      setPresetState(normP);
      setModeState(normM);
      if (savedPreset && savedPreset !== normP) {
        localStorage.setItem("marketstudio.theme.preset", normP);
      }
    } catch {
      // ignore storage errors
    }

    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    setSystemDark(mq.matches);
    const handler = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  const resolvedMode: "light" | "dark" = mode === "system" ? (systemDark ? "dark" : "light") : mode;

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-theme-preset", preset);
    root.setAttribute("data-theme-mode", resolvedMode);
    root.style.colorScheme = resolvedMode;
  }, [preset, resolvedMode]);

  function setPreset(p: ThemePreset) {
    setPresetState(p);
    try {
      localStorage.setItem("marketstudio.theme.preset", p);
    } catch {
      // ignore
    }
  }

  function setMode(m: ThemeMode) {
    setModeState(m);
    try {
      localStorage.setItem("marketstudio.theme.mode", m);
    } catch {
      // ignore
    }
  }

  return (
    <ThemeContext.Provider value={{ preset, mode, resolvedMode, setPreset, setMode }}>
      {children}
    </ThemeContext.Provider>
  );
}
