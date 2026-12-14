import { api } from "../client";

export type JobStatus = "queued" | "running" | "succeeded" | "failed" | "canceled";

export type JobSummary = {
  job_id: string;
  kind: string;
  status: JobStatus;
  progress: number;
  progress_message: string | null;
  attempts: number;
  max_attempts: number;
  result: Record<string, unknown> | null;
  error: { code: string; message: string } | null;
  created_at: string;
  updated_at: string;
};

const POLL_INTERVAL_MS = 1500;
const POLL_TIMEOUT_MS = 10 * 60 * 1000;

export async function enqueueBulkImport(
  token: string,
  workspaceId: string,
  rows: object[],
  idempotencyKey: string,
): Promise<JobSummary> {
  const res = await api<{ item: JobSummary }>(
    `workspaces/${workspaceId}/offerings/import-jobs`,
    token,
    { rows },
    idempotencyKey,
  );
  return res.item;
}

export async function enqueuePosterJob(
  token: string,
  workspaceId: string,
  body: { asset_id: string; offering_id: string; style: string; background_effects?: string[]; background_instructions?: string; automatic_draft?: { draft_id: string; version: number } },
  idempotencyKey: string,
  aiConsent: boolean,
): Promise<JobSummary> {
  const res = await api<{ item: JobSummary }>(
    `workspaces/${workspaceId}/creative-image-jobs`, token, body, idempotencyKey, "POST", { aiConsent },
  );
  return res.item;
}

export async function retryFailedImport(
  token: string,
  workspaceId: string,
  jobId: string,
  rows?: object[],
  idempotencyKey = crypto.randomUUID(),
): Promise<JobSummary> {
  const res = await api<{ item: JobSummary }>(
    `workspaces/${workspaceId}/offerings/import-jobs/${jobId}/retry-failed`,
    token,
    rows ? { rows } : {},
    idempotencyKey,
  );
  return res.item;
}

export async function getJob(token: string, workspaceId: string, jobId: string, signal?: AbortSignal): Promise<JobSummary> {
  const res = await api<{ item: JobSummary }>(`workspaces/${workspaceId}/jobs/${jobId}`, token, undefined, undefined, "GET", { signal });
  return res.item;
}

export async function waitForJob(
  token: string,
  workspaceId: string,
  jobId: string,
  onUpdate?: (job: JobSummary) => void,
  signal?: AbortSignal,
): Promise<JobSummary> {
  const deadline = Date.now() + POLL_TIMEOUT_MS;
  for (;;) {
    signal?.throwIfAborted();
    const job = await getJob(token, workspaceId, jobId, signal);
    signal?.throwIfAborted();
    onUpdate?.(job);
    if (job.status === "succeeded" || job.status === "failed" || job.status === "canceled") return job;
    if (Date.now() > deadline) throw new Error("Pekerjaan melewati batas waktu. Cek status di menu pekerjaan.");
    await new Promise<void>((resolve, reject) => {
      const onAbort = () => {
        clearTimeout(timer);
        reject(new DOMException("Dibatalkan", "AbortError"));
      };
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      }, POLL_INTERVAL_MS);
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }
}
