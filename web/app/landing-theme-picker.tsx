"use client";

import { Check, Monitor, Moon, Sun } from "lucide-react";
import { THEME_PRESETS, useTheme, type ThemeMode } from "./theme";

const MODES: { id: ThemeMode; label: string; icon: typeof Sun }[] = [
  { id: "light", label: "Terang", icon: Sun },
  { id: "dark", label: "Gelap", icon: Moon },
  { id: "system", label: "Sistem", icon: Monitor },
];

/** Live theme picker. It writes the same two preferences the application settings page uses. */
export function LandingThemePicker() {
  const { preset, mode, resolvedMode, setPreset, setMode } = useTheme();

  return (
    <div className="lp-theme-panel">
      <div className="lp-presets" role="group" aria-label="Tema warna">
        {THEME_PRESETS.map((item) => {
          const active = preset === item.id;
          const [sidebar, primary, canvas, surface, accent] =
            resolvedMode === "dark" ? item.darkSwatches : item.swatches;
          return (
            <button
              key={item.id}
              type="button"
              className="lp-preset"
              aria-pressed={active}
              onClick={() => setPreset(item.id)}
            >
              <span className="lp-mini" aria-hidden="true" style={{ background: canvas }}>
                <span style={{ background: sidebar }} />
                <span className="lp-mini-main">
                  <span className="lp-mini-bar" style={{ background: surface }} />
                  <span className="lp-mini-cards">
                    <span style={{ background: surface }} />
                    <span style={{ background: accent }} />
                  </span>
                  <span className="lp-mini-btn" style={{ background: primary }} />
                </span>
              </span>
              <span className="lp-preset-name">
                {item.label}
                {active && <Check size={16} aria-hidden="true" />}
              </span>
            </button>
          );
        })}
      </div>

      <div className="lp-modes" role="group" aria-label="Mode tampilan">
        {MODES.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            className="lp-mode"
            aria-pressed={mode === id}
            onClick={() => setMode(id)}
          >
            <Icon size={16} aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}
