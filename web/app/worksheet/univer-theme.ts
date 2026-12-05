import { defaultTheme, type Theme } from "@univerjs/themes";
import type { ThemePreset } from "../theme";

export const UNIVER_PRESET_PALETTES: Record<
  ThemePreset,
  {
    primary500: string;
    primary600: string;
    primary700: string;
    linkedTab: string;
    customTab: string;
  }
> = {
  "ocean-blue": {
    primary500: "#1E92A4",
    primary600: "#126B79",
    primary700: "#126673",
    linkedTab: "#167D8D",
    customTab: "#071B2B",
  },
  "monochrome-coffee": {
    primary500: "#44403C",
    primary600: "#242424",
    primary700: "#1C1917",
    linkedTab: "#65615D",
    customTab: "#242424",
  },
  "pastel-bloom": {
    primary500: "#6AB0AF",
    primary600: "#397F7E",
    primary700: "#2E6867",
    linkedTab: "#6AB0AF",
    customTab: "#F5A89A",
  },
};

export function buildUniverTheme(preset: ThemePreset, customPrimary = ""): Theme {
  const pal = UNIVER_PRESET_PALETTES[preset];
  return {
    ...defaultTheme,
    primary: {
      ...defaultTheme.primary,
      500: customPrimary || pal.primary500,
      600: customPrimary || pal.primary600,
      700: customPrimary || pal.primary700,
    },
  };
}
