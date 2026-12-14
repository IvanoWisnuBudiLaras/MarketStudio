// Client-side persistence for Game-Inspired Interactive Onboarding & Contextual Hints.
// Note: Pending a backend user-preferences endpoint, tour progress is stored locally per actorId.

export type TourStatus = "eligible" | "in_progress" | "completed" | "skipped";

export interface OnboardingTourState {
  status: TourStatus;
  stepIndex: number;
  dismissedHints: string[];
  updatedAt: string;
}

const KEY = (actorId: string) => `marketstudio.tour.v1:${actorId}`;

const DEFAULT_STATE: OnboardingTourState = {
  status: "completed",
  stepIndex: 0,
  dismissedHints: [],
  updatedAt: "",
};

export function readTourState(actorId: string): OnboardingTourState {
  if (typeof window === "undefined" || !actorId) return DEFAULT_STATE;
  try {
    const raw = localStorage.getItem(KEY(actorId));
    if (!raw) return DEFAULT_STATE;
    const parsed = JSON.parse(raw) as Partial<OnboardingTourState>;
    const validStatus = parsed.status === "eligible" || parsed.status === "in_progress" || parsed.status === "completed" || parsed.status === "skipped"
      ? parsed.status
      : "completed";
    return {
      status: validStatus,
      stepIndex: typeof parsed.stepIndex === "number" && parsed.stepIndex >= 0 ? parsed.stepIndex : 0,
      dismissedHints: Array.isArray(parsed.dismissedHints)
        ? parsed.dismissedHints.filter((v): v is string => typeof v === "string")
        : [],
      updatedAt: typeof parsed.updatedAt === "string" ? parsed.updatedAt : "",
    };
  } catch {
    return DEFAULT_STATE;
  }
}

export function writeTourState(actorId: string, next: OnboardingTourState): void {
  if (typeof window === "undefined" || !actorId) return;
  try {
    localStorage.setItem(KEY(actorId), JSON.stringify({ ...next, updatedAt: new Date().toISOString() }));
  } catch {
    // Ignore storage quota errors
  }
}

export function markOnboardingEligible(actorId: string): void {
  if (!actorId) return;
  const cur = readTourState(actorId);
  if (cur.status === "completed" && !cur.updatedAt) {
    writeTourState(actorId, {
      status: "eligible",
      stepIndex: 0,
      dismissedHints: cur.dismissedHints,
      updatedAt: new Date().toISOString(),
    });
  }
}

export function dismissContextualHint(actorId: string, hintId: string): void {
  if (!actorId) return;
  const cur = readTourState(actorId);
  if (!cur.dismissedHints.includes(hintId)) {
    writeTourState(actorId, {
      ...cur,
      dismissedHints: [...cur.dismissedHints, hintId],
    });
  }
}
