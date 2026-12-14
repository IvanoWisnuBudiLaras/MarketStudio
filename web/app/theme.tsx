"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";

export function isDashboardRoute(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  return (
    pathname === "/app" ||
    pathname.startsWith("/app/") ||
    pathname === "/worksheet" ||
    pathname.startsWith("/worksheet/") ||
    pathname === "/admin" ||
    pathname.startsWith("/admin/")
  );
}

export type ThemePreset = "ocean-blue" | "monochrome-coffee" | "pastel-bloom";
export type ThemeMode = "light" | "dark" | "system";

/**
 * MarketStudio uses a single unified canonical visual identity (Ocean-Navy + Ocean-Teal)
 * across Light, Dark, and System appearance modes. Any legacy stored preset normalizes cleanly
 * to "ocean-blue".
 */
export function normalizePreset(_raw: string | null): ThemePreset {
  return "ocean-blue";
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
    label: "MarketStudio Ocean",
    desc: "Identitas visual kanonik Ocean-Navy dan Ocean-Teal dengan mode Terang/Gelap.",
    swatches: ["#071B2B", "#2563EB", "#F2F5F6", "#FFFFFF", "#DCE6EA"],
    darkSwatches: ["#071B2B", "#58BCCA", "#071B2B", "#0F2636", "#153246"],
  },
];

interface ThemeContextValue {
  preset: ThemePreset;
  mode: ThemeMode;
  resolvedMode: "light" | "dark";
  setPreset: (p: ThemePreset) => void;
  setMode: (m: ThemeMode) => void;
  primaryColor: string;
  accentColor: string;
  setCustomColors: (primary: string, accent: string) => void;
}

export function validThemeColor(value: string): string {
  return /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : "";
}

const ThemeContext = createContext<ThemeContextValue>({
  preset: "ocean-blue",
  mode: "light",
  resolvedMode: "light",
  setPreset: () => {},
  setMode: () => {},
  primaryColor: "",
  accentColor: "",
  setCustomColors: () => {},
});

export function useTheme() {
  return useContext(ThemeContext);
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const inDashboard = isDashboardRoute(pathname);
  const preset: ThemePreset = "ocean-blue";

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
      if (savedPreset && savedPreset !== "ocean-blue") {
        localStorage.setItem("marketstudio.theme.preset", "ocean-blue");
      }
      localStorage.removeItem("marketstudio.theme.primary");
      localStorage.removeItem("marketstudio.theme.accent");
      setModeState(normalizeMode(localStorage.getItem("marketstudio.theme.mode")));
    } catch {
      // Ignore storage errors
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
    if (!inDashboard) {
      root.setAttribute("data-theme-preset", "ocean-blue");
      root.setAttribute("data-theme-mode", "light");
      root.style.colorScheme = "light";
      return;
    }
    root.setAttribute("data-theme-preset", "ocean-blue");
    root.setAttribute("data-theme-mode", resolvedMode);
    root.style.colorScheme = resolvedMode;
  }, [inDashboard, resolvedMode]);

  function setMode(m: ThemeMode) {
    setModeState(m);
    try {
      localStorage.setItem("marketstudio.theme.mode", m);
    } catch {
      // ignore
    }
  }

  return (
    <ThemeContext.Provider
      value={{
        preset,
        mode,
        resolvedMode,
        setPreset: () => {},
        setMode,
        primaryColor: "",
        accentColor: "",
        setCustomColors: () => {},
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}
