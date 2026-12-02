"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

export type ThemePreset = "ocean-teal" | "warm-monochrome" | "pastel-playful";
export type ThemeMode = "light" | "dark" | "system";

export const THEME_PRESETS: { id: ThemePreset; label: string; desc: string; swatches: [string, string, string] }[] = [
  {
    id: "ocean-teal",
    label: "Ocean Teal",
    desc: "Navy, teal, aqua, dan netral yang tenang.",
    swatches: ["#071B2B", "#167D8D", "#B9E4E8"],
  },
  {
    id: "warm-monochrome",
    label: "Warm Monochrome",
    desc: "Monokrom hangat bergaya editorial dengan kontras tinggi.",
    swatches: ["#242424", "#525252", "#D6D3CD"],
  },
  {
    id: "pastel-playful",
    label: "Pastel Playful",
    desc: "Permukaan cream hangat dengan aksen soft teal, peach, dan kuning lembut.",
    swatches: ["#FFEFD2", "#6AB0AF", "#F5A89A"],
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
  preset: "ocean-teal",
  mode: "light",
  resolvedMode: "light",
  setPreset: () => {},
  setMode: () => {},
});

export function useTheme() {
  return useContext(ThemeContext);
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preset, setPresetState] = useState<ThemePreset>("ocean-teal");
  const [mode, setModeState] = useState<ThemeMode>("light");
  const [systemDark, setSystemDark] = useState(false);

  useEffect(() => {
    const savedPreset = localStorage.getItem("marketstudio.theme.preset") as ThemePreset | null;
    const savedMode = localStorage.getItem("marketstudio.theme.mode") as ThemeMode | null;
    if (savedPreset && ["ocean-teal", "warm-monochrome", "pastel-playful"].includes(savedPreset)) {
      setPresetState(savedPreset);
    }
    if (savedMode && ["light", "dark", "system"].includes(savedMode)) {
      setModeState(savedMode);
    }
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    setSystemDark(mq.matches);
    const handler = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, []);

  const resolvedMode: "light" | "dark" = mode === "system" ? (systemDark ? "dark" : "light") : mode;

  useEffect(() => {
    document.documentElement.setAttribute("data-theme-preset", preset);
    document.documentElement.setAttribute("data-theme-mode", resolvedMode);
  }, [preset, resolvedMode]);

  function setPreset(p: ThemePreset) {
    setPresetState(p);
    localStorage.setItem("marketstudio.theme.preset", p);
  }

  function setMode(m: ThemeMode) {
    setModeState(m);
    localStorage.setItem("marketstudio.theme.mode", m);
  }

  return (
    <ThemeContext.Provider value={{ preset, mode, resolvedMode, setPreset, setMode }}>
      {children}
    </ThemeContext.Provider>
  );
}
