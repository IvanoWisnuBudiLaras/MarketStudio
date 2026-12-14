"use client";

import { useEffect, useState } from "react";
import { Lightbulb, X } from "lucide-react";
import { CONTEXTUAL_HINTS } from "./tour-registry";
import { dismissContextualHint, readTourState } from "./tour-storage";

export function ContextualHint({ actorId, hintId }: { actorId: string; hintId: string }) {
  const [visible, setVisible] = useState(false);
  const copy = CONTEXTUAL_HINTS[hintId];

  useEffect(() => {
    if (!actorId || !copy) return;
    const st = readTourState(actorId);
    setVisible(!st.dismissedHints.includes(hintId));
  }, [actorId, hintId, copy]);

  if (!visible || !copy) return null;

  return (
    <aside
      aria-label={copy.title}
      className="flex items-start justify-between gap-3 px-4 py-3 rounded-xl border border-[var(--primary-border)] bg-[var(--primary-subtle)] text-xs"
    >
      <div className="flex items-start gap-2.5 min-w-0">
        <Lightbulb size={16} className="text-[var(--primary)] shrink-0 mt-0.5" aria-hidden />
        <div className="min-w-0">
          <strong className="text-[var(--text-primary)] font-semibold">{copy.title}: </strong>
          <span className="text-[var(--text-secondary)]">{copy.body}</span>
        </div>
      </div>
      <button
        type="button"
        className="ms-row-more-btn shrink-0"
        aria-label={`Tutup tip ${copy.title}`}
        onClick={() => {
          dismissContextualHint(actorId, hintId);
          setVisible(false);
        }}
      >
        <X size={14} aria-hidden />
      </button>
    </aside>
  );
}
