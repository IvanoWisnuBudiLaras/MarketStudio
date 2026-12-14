"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, ApiError, formatUserError } from "./client";
import { enqueuePosterJob, waitForJob, type JobSummary } from "./lib/jobs";

const effects = {
  dew: "Embun",
  droplets: "Bercak air",
  texture: "Tekstur permukaan",
  lighting: "Pencahayaan terarah",
  sparkle: "Kilauan",
  shadow: "Bayangan lembut",
};

export function PosterBackground({ workspaceId, offeringId, draftId, draftVersion, token, onReady }: {
  workspaceId: string;
  offeringId: string;
  draftId: string;
  draftVersion: number;
  token: string;
  onReady: () => void;
}) {
  const [mode, setMode] = useState<"auto" | "detail">("auto");
  const [job, setJob] = useState<JobSummary>();
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [vision, setVision] = useState("");
  const [instructions, setInstructions] = useState("");
  const [visionError, setVisionError] = useState("");
  const [analyzing, setAnalyzing] = useState(false);
  const analysis = useRef<AbortController | null>(null);
  const active = useRef<AbortController | null>(null);
  const attempt = useRef<{ key: string; assetId: string; effects: string[]; instructions: string; automaticDraft?: { draft_id: string; version: number }; jobId?: string } | undefined>(undefined);
  useEffect(() => () => {
    active.current?.abort();
    analysis.current?.abort();
  }, []);

  async function analyze(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (analysis.current || busy || new FormData(event.currentTarget).get("photo_consent") !== "on") return;
    const controller = new AbortController();
    analysis.current = controller;
    setAnalyzing(true);
    setVision("");
    setVisionError("");
    try {
      const { item } = await api<{ item: { description: string } }>(
        `workspaces/${workspaceId}/vision/catalog-photo`, token,
        { offering_id: offeringId, prompt: "Usulkan pencahayaan dan latar kosong yang sesuai bentuk dan warna produk ini. Tulis arahan visual singkat, maksimal 400 karakter, tanpa teks promosi." },
        undefined, "POST", { aiConsent: true, signal: controller.signal },
      );
      if (!controller.signal.aborted) setVision(item.description);
    } catch (failure) {
      if (!controller.signal.aborted) setVisionError(formatUserError(failure, "Analisis foto gagal."));
    } finally {
      analysis.current = null;
      if (!controller.signal.aborted) setAnalyzing(false);
    }
  }

  async function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (active.current) return;
    const fields = new FormData(event.currentTarget);
    if (fields.get("consent") !== "on") return;
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setError("");
    setReady(false);
    const firstSend = !attempt.current;
    try {
      attempt.current ??= {
        key: crypto.randomUUID(),
        assetId: `img_${crypto.randomUUID().replace(/-/g, "")}`,
        effects: mode === "detail" ? fields.getAll("effect").map(String) : [],
        instructions: mode === "detail" ? instructions.trim() : "",
        automaticDraft: mode === "auto" ? { draft_id: draftId, version: draftVersion } : undefined,
      };
      const draft = attempt.current;
      if (!draft.jobId) {
        const queued = await enqueuePosterJob(token, workspaceId, {
          asset_id: draft.assetId, offering_id: offeringId, style: "studio", background_effects: draft.effects, background_instructions: draft.instructions,
          ...(draft.automaticDraft && { automatic_draft: draft.automaticDraft }),
        }, draft.key, true);
        draft.jobId = queued.job_id;
      }
      const finished = await waitForJob(token, workspaceId, draft.jobId, setJob, controller.signal);
      attempt.current = undefined;
      if (finished.status !== "succeeded") throw new Error(finished.error?.message ?? "Pembuatan latar terhenti.");
      setReady(true);
      onReady();
    } catch (failure) {
      if (!controller.signal.aborted) {
        if (!attempt.current?.jobId && failure instanceof ApiError
          && (["invalid_poster_effects", "invalid_poster_instructions", "invalid_image_brief", "invalid_content_length", "ai_consent_required"].includes(failure.code)
            || (firstSend && [401, 403].includes(failure.status)))) {
          attempt.current = undefined;
        }
        setError(formatUserError(failure, "Gagal membuat latar."));
      }
    } finally {
      active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <>
    <details className="rounded-lg border border-[var(--border)] p-3">
      <summary className="cursor-pointer">Analisis foto katalog</summary>
      <form className="mt-2 grid gap-2" onSubmit={analyze}>
        <label className="flex items-start gap-2"><input type="checkbox" name="photo_consent" required disabled={analyzing} />
          <span>Kirim foto katalog produk ini ke provider vision untuk saran latar. Analisis memakai satu kuota chat.</span>
        </label>
        <button type="submit" className="w-fit" disabled={analyzing || busy}>{analyzing ? "Menganalisis…" : "Analisis foto"}</button>
        {vision && <p role="status" className="whitespace-pre-wrap break-words text-sm">{vision}</p>}
        {vision && <button type="button" className="btn-secondary w-fit"
          disabled={busy || !!attempt.current || !!instructions.trim()}
          onClick={() => {
            setMode("detail");
            setInstructions(vision.replace(/\s+/g, " ").replace(/[\x00-\x1f]/g, "").trim().slice(0, 400));
          }}>Salin saran ke arahan visual</button>}
        {visionError && <p role="alert">{visionError}</p>}
      </form>
    </details>
    <form className="grid gap-2 rounded-lg border border-[var(--border)] p-3" onSubmit={generate}>
    <label>Mode pembuatan latar<select value={mode} disabled={busy || !!attempt.current} onChange={(event) => setMode(event.target.value as "auto" | "detail")}>
      <option value="auto">Otomatis</option>
      <option value="detail">Detail</option>
    </select></label>
    {mode === "detail" && <fieldset className="flex flex-wrap gap-2" disabled={busy || !!attempt.current}>
      <legend>Efek pada latar</legend>
      {Object.entries(effects).map(([value, label]) => <label key={value} className="flex items-center gap-1">
        <input type="checkbox" name="effect" value={value} />{label}
      </label>)}
      <label className="w-full">Arahan visual tambahan<textarea name="instructions" value={instructions} onChange={(event) => setInstructions(event.target.value)} maxLength={400} rows={3} placeholder="Misalnya, cahaya senja dari kanan dan permukaan batu gelap" /></label>
    </fieldset>}
    <label className="flex items-start gap-2"><input type="checkbox" name="consent" required disabled={busy} />
      <span>Kirim arahan latar ke provider AI. Mode Otomatis memakai palet dari foto dan tata letak promosi. Foto asli tetap di MarketStudio.</span>
    </label>
    <button type="submit" disabled={busy || analyzing}>{attempt.current ? "Periksa pekerjaan latar" : "Buat latar AI"}</button>
    {busy && <p role="status">{job?.progress_message || "Menyiapkan antrean latar…"}</p>}
    {ready && <p role="status">Latar siap. Pilih pada Layer latar, lalu simpan perubahan draft.</p>}
    {error && <p role="alert">{error}</p>}
    </form>
  </>;
}
