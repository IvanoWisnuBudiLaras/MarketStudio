"use client";

import { useCallback, useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, Sparkles, X } from "lucide-react";
import { BrandLogo } from "../brand-logo";
import { ONBOARDING_TOUR_STEPS } from "./tour-registry";
import { readTourState, writeTourState } from "./tour-storage";

export function OnboardingTour({
  actorId,
  forceOpen,
  onClose,
}: {
  actorId: string;
  forceOpen: boolean;
  onClose: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [stepIdx, setStepIdx] = useState(0);
  const [rect, setRect] = useState<{ top: number; left: number; width: number; height: number } | null>(null);

  useEffect(() => {
    if (!actorId) return;
    if (forceOpen) {
      setStepIdx(0);
      setOpen(true);
      return;
    }
    const st = readTourState(actorId);
    if (st.status === "eligible" || st.status === "in_progress") {
      setStepIdx(Math.min(st.stepIndex, ONBOARDING_TOUR_STEPS.length - 1));
      setOpen(true);
    }
  }, [actorId, forceOpen]);

  const step = ONBOARDING_TOUR_STEPS[stepIdx] ?? ONBOARDING_TOUR_STEPS[0];

  const measure = useCallback(() => {
    if (!open || typeof document === "undefined") return;
    const el = document.querySelector<HTMLElement>(step.targetSelector);
    if (!el) {
      setRect(null);
      return;
    }
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0 || r.right < 0 || r.left > window.innerWidth) {
      setRect(null);
      return;
    }
    setRect({
      top: Math.max(6, r.top - 5),
      left: Math.max(6, r.left - 5),
      width: r.width + 10,
      height: r.height + 10,
    });
  }, [open, step.targetSelector]);

  useEffect(() => {
    measure();
    if (!open) return;
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [open, measure]);

  const saveProgress = useCallback(
    (status: "in_progress" | "completed" | "skipped", idx: number) => {
      const cur = readTourState(actorId);
      writeTourState(actorId, {
        ...cur,
        status,
        stepIndex: idx,
      });
    },
    [actorId],
  );

  const handleNext = useCallback(() => {
    if (stepIdx + 1 >= ONBOARDING_TOUR_STEPS.length) {
      saveProgress("completed", 0);
      setOpen(false);
      onClose();
      return;
    }
    const next = stepIdx + 1;
    setStepIdx(next);
    saveProgress("in_progress", next);
  }, [stepIdx, saveProgress, onClose]);

  const handlePrev = useCallback(() => {
    const prev = Math.max(0, stepIdx - 1);
    setStepIdx(prev);
    saveProgress("in_progress", prev);
  }, [stepIdx, saveProgress]);

  const handleSkip = useCallback(() => {
    saveProgress("skipped", stepIdx);
    setOpen(false);
    onClose();
  }, [stepIdx, saveProgress, onClose]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        handleSkip();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        handleNext();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        handlePrev();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, handleSkip, handleNext, handlePrev]);

  if (!open) return null;

  const pct = Math.round(((stepIdx + 1) / ONBOARDING_TOUR_STEPS.length) * 100);
  const cardStyle: React.CSSProperties = rect
    ? {
        top: Math.min(window.innerHeight - 250, Math.max(16, rect.top + rect.height + 12)),
        left: Math.min(window.innerWidth - 376, Math.max(12, rect.left + rect.width > window.innerWidth - 380 ? rect.left - 376 : rect.left + rect.width + 14)),
      }
    : {
        top: "50%",
        left: "50%",
        transform: "translate(-50%, -50%)",
      };

  return (
    <>
      {!rect && <div className="ms-tour-backdrop" onClick={handleSkip} aria-hidden="true" />}
      {rect && (
        <div
          className="ms-tour-spotlight"
          style={{ top: rect.top, left: rect.left, width: rect.width, height: rect.height }}
          aria-hidden="true"
        />
      )}

      <section
        role="dialog"
        aria-modal="true"
        aria-label={`Panduan interaktif: ${step.title}`}
        className="ms-tour-card"
        style={cardStyle}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BrandLogo size={24} variant="light" />
            <span className="text-xs font-bold text-[var(--primary)] flex items-center gap-1">
              <Sparkles size={13} aria-hidden />
              Kenali MarketStudio · {stepIdx + 1}/{ONBOARDING_TOUR_STEPS.length}
            </span>
          </div>
          <button
            type="button"
            className="ms-row-more-btn"
            aria-label="Tutup panduan"
            onClick={handleSkip}
          >
            <X size={15} aria-hidden />
          </button>
        </div>

        <div className="h-1.5 w-full rounded-full bg-[var(--surface-muted)] overflow-hidden">
          <div
            className="h-full rounded-full bg-[var(--primary)]"
            style={{ width: `${pct}%`, transition: "width 200ms var(--ease-out)" }}
          />
        </div>

        <div className="grid gap-1">
          <h2 className="m-0 text-base font-bold text-[var(--text-primary)]">{step.title}</h2>
          <p className="m-0 text-xs text-[var(--text-secondary)] leading-relaxed">{step.body}</p>
          <p className="m-0 text-[11px] font-medium text-[var(--primary)] pt-0.5">{step.cue}</p>
        </div>

        <div className="flex items-center justify-between gap-2 pt-1">
          <button type="button" className="ms-text-btn" onClick={handleSkip}>
            Lewati
          </button>
          <div className="flex items-center gap-1.5">
            {stepIdx > 0 && (
              <button
                type="button"
                className="btn-secondary !min-h-9 !px-3 text-xs"
                onClick={handlePrev}
              >
                <ArrowLeft size={13} aria-hidden />
                <span>Kembali</span>
              </button>
            )}
            <button
              type="button"
              className="!min-h-9 !px-3.5 text-xs"
              onClick={handleNext}
            >
              <span>{stepIdx + 1 === ONBOARDING_TOUR_STEPS.length ? "Selesai" : "Lanjut"}</span>
              {stepIdx + 1 < ONBOARDING_TOUR_STEPS.length && <ArrowRight size={13} aria-hidden />}
            </button>
          </div>
        </div>
      </section>
    </>
  );
}
