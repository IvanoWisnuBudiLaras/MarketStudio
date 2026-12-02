"use client";

export type ThemePreset = "ocean-teal" | "warm-monochrome" | "pastel-playful";
export type ThemeMode = "light" | "dark" | "system";

export const THEME_PRESETS: {
  id: ThemePreset;
  name: string;
  desc: string;
  swatchSidebar: string;
  swatchAccent: string;
  swatchSurface: string;
}[] = [
  {
    id: "ocean-teal",
    name: "Ocean Teal",
    desc: "Navy enterprise dengan aksen biru laut dan highlight cyan bersih.",
    swatchSidebar: "#0B2A4A",
    swatchAccent: "#0284C7",
    swatchSurface: "#F4F7FB",
  },
  {
    id: "warm-monochrome",
    name: "Warm Monochrome",
    desc: "Netral hangat espresso & batu tulis dengan mode Coffee Dark.",
    swatchSidebar: "#1C1917",
    swatchAccent: "#2563EB",
    swatchSurface: "#FAF9F6",
  },
  {
    id: "pastel-playful",
    name: "Pastel Playful",
    desc: "Nuansa langit cerah & mint lembut untuk operasional UMKM modern.",
    swatchSidebar: "#142B52",
    swatchAccent: "#0EA5E9",
    swatchSurface: "#F4F9FF",
  },
];

export const PRESET_STORAGE_KEY = "marketstudio.theme.preset";
export const MODE_STORAGE_KEY = "marketstudio.theme.mode";

export function resolveThemeMode(mode: ThemeMode): "light" | "dark" {
  if (mode === "light" || mode === "dark") return mode;
  if (typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches) {
    return "dark";
  }
  return "light";
}

export function applyThemeToDocument(preset: ThemePreset, mode: ThemeMode) {
  if (typeof document === "undefined") return;
  const resolved = resolveThemeMode(mode);
  const root = document.documentElement;
  root.setAttribute("data-theme-preset", preset);
  root.setAttribute("data-theme-mode", resolved);
}

export function loadSavedTheme(): { preset: ThemePreset; mode: ThemeMode } {
  if (typeof window === "undefined") return { preset: "ocean-teal", mode: "light" };
  const rawPreset = localStorage.getItem(PRESET_STORAGE_KEY);
  const rawMode = localStorage.getItem(MODE_STORAGE_KEY);
  const preset: ThemePreset =
    rawPreset === "warm-monochrome" || rawPreset === "pastel-playful" || rawPreset === "ocean-teal"
      ? rawPreset
      : "ocean-teal";
  const mode: ThemeMode =
    rawMode === "dark" || rawMode === "system" || rawMode === "light" ? rawMode : "light";
  return { preset, mode };
}
