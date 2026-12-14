import { defaultTheme, type Theme } from "@univerjs/themes";
import type { ThemePreset } from "../theme";

export interface UniverPaletteSpec {
  primary50: string;
  primary100: string;
  primary200: string;
  primary300: string;
  primary400: string;
  primary500: string;
  primary600: string;
  primary700: string;
  primary800: string;
  primary900: string;
  linkedTab: string;
  customTab: string;
}

const CANONICAL_OCEAN_PALETTE: UniverPaletteSpec = {
  primary50: "#EBF6F8",
  primary100: "#D6EDF1",
  primary200: "#A8DBE3",
  primary300: "#74C6D2",
  primary400: "#38A7B8",
  primary500: "#1E92A4",
  primary600: "#167D8D",
  primary700: "#126673",
  primary800: "#0E515C",
  primary900: "#072B33",
  linkedTab: "#167D8D",
  customTab: "#071B2B",
};

export const UNIVER_PRESET_PALETTES: Record<ThemePreset, UniverPaletteSpec> = {
  "ocean-blue": CANONICAL_OCEAN_PALETTE,
  "monochrome-coffee": CANONICAL_OCEAN_PALETTE,
  "pastel-bloom": CANONICAL_OCEAN_PALETTE,
};

export function buildUniverTheme(preset: ThemePreset, customPrimary = ""): Theme {
  const pal = UNIVER_PRESET_PALETTES[preset] ?? CANONICAL_OCEAN_PALETTE;
  return {
    ...defaultTheme,
    primary: {
      ...defaultTheme.primary,
      50: pal.primary50,
      100: pal.primary100,
      200: pal.primary200,
      300: pal.primary300,
      400: pal.primary400,
      500: customPrimary || pal.primary500,
      600: customPrimary || pal.primary600,
      700: customPrimary || pal.primary700,
      800: pal.primary800,
      900: pal.primary900,
    },
    gray: {
      ...defaultTheme.gray,
      0: "#FFFFFF",
      50: "#F2F5F6",
      100: "#EBF0F2",
      200: "#DCE6EA",
      300: "#B8C7CE",
      400: "#718088",
      500: "#4A5962",
      600: "#294558",
      700: "#153246",
      800: "#0F2636",
      900: "#071B2B",
      1000: "#04101A",
    },
  };
}
