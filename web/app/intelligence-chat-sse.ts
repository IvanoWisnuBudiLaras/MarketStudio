export const CHAT_MAX_MESSAGES = 20;
export const CHAT_MAX_MESSAGE_CHARS = 4000;
export const CHAT_MAX_TOTAL_CHARS = 16000;
export const CHAT_MAX_CONTEXT_OFFERING_IDS = 10;

export type ChatRole = "user" | "assistant";

export type ChatToolCall = {
  id: string;
  name: string;
  status: "completed" | "error";
};

export type ChatMessageItem = {
  id: string;
  role: ChatRole;
  content: string;
  status: "streaming" | "done" | "cancelled" | "error";
  toolCalls: ChatToolCall[];
  model?: string;
  finishReason?: string;
  errorMessage?: string;
};

export type ChatModelStatus = {
  configured: boolean;
  model: string | null;
};

export type ChatMetaEvent = {
  request_id?: string;
  model?: string;
  provider?: string;
};

export type ChatDoneEvent = {
  finish_reason?: string;
  model?: string;
  tool_calls_count?: number;
  ephemeral?: boolean;
  persisted?: boolean;
};

export type ChatContextPayload = {
  studio: "intelligence";
  period_date?: string;
  offering_ids?: string[];
};

export class ChatCancelledError extends Error {
  constructor(message = "Permintaan chat dibatalkan.") {
    super(message);
    this.name = "ChatCancelledError";
  }
}

export class ChatClientError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(
    status: number,
    code: string,
    message: string,
  ) {
    super(message);
    this.name = "ChatClientError";
    this.status = status;
    this.code = code;
  }
}

const TRANSIENT_CHAT_CODES = new Set(["network_error", "chat_stream_interrupted", "chat_stream_incomplete"]);

/** True untuk kegagalan jaringan/stream yang aman dicoba ulang sekali. */
export function isTransientChatError(err: unknown): boolean {
  return err instanceof ChatClientError && TRANSIENT_CHAT_CODES.has(err.code);
}

export type SseFrame = {
  event: string;
  data: string;
};

export function parseSseFrames(buffer: string): { events: SseFrame[]; rest: string } {
  const normalized = buffer.replace(/\r\n/g, "\n");
  const blocks = normalized.split("\n\n");
  const rest = blocks.pop() ?? "";
  const events: SseFrame[] = [];

  for (const block of blocks) {
    if (!block.trim()) continue;
    let eventName = "message";
    const dataLines: string[] = [];
    for (const line of block.split("\n")) {
      if (!line || line.startsWith(":")) continue;
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim() || "message";
      } else if (line.startsWith("data:")) {
        const raw = line.slice(5);
        dataLines.push(raw.startsWith(" ") ? raw.slice(1) : raw);
      }
    }
    if (dataLines.length > 0) {
      events.push({ event: eventName, data: dataLines.join("\n") });
    }
  }

  return { events, rest };
}

export function buildBoundedChatMessages(
  items: ReadonlyArray<{ role: ChatRole; content: string; status?: ChatMessageItem["status"] }>,
): Array<{ role: ChatRole; content: string }> {
  const eligible = items
    .filter((item) => item.status !== "error" && (item.role === "user" || item.role === "assistant"))
    .map((item) => ({ role: item.role, content: item.content.trim() }))
    .filter((item) => item.content.length > 0);

  while (eligible.length > 0 && eligible[eligible.length - 1].role !== "user") {
    eligible.pop();
  }
  if (eligible.length === 0) return [];

  const latest = eligible[eligible.length - 1];
  if (latest.content.length > CHAT_MAX_MESSAGE_CHARS) {
    throw new ChatClientError(
      422,
      "validation_error",
      `Pesan maksimal ${CHAT_MAX_MESSAGE_CHARS} karakter.`,
    );
  }

  const selected: Array<{ role: ChatRole; content: string }> = [];
  let totalChars = 0;
  for (let i = eligible.length - 1; i >= 0; i -= 1) {
    const msg = eligible[i];
    if (msg.content.length > CHAT_MAX_MESSAGE_CHARS) continue;
    if (selected.length >= CHAT_MAX_MESSAGES) break;
    if (totalChars + msg.content.length > CHAT_MAX_TOTAL_CHARS) break;
    selected.push(msg);
    totalChars += msg.content.length;
  }
  selected.reverse();
  return selected;
}

export function buildIntelligenceContext(opts: {
  periodDate?: string;
  offeringIds?: string[];
}): ChatContextPayload {
  const ctx: ChatContextPayload = { studio: "intelligence" };
  if (opts.periodDate && /^\d{4}-\d{2}-\d{2}$/.test(opts.periodDate)) {
    ctx.period_date = opts.periodDate;
  }
  if (opts.offeringIds && opts.offeringIds.length > 0) {
    const safeIds = opts.offeringIds
      .map((id) => id.trim())
      .filter((id) => /^[A-Za-z0-9_-]{1,64}$/.test(id))
      .slice(0, CHAT_MAX_CONTEXT_OFFERING_IDS);
    if (safeIds.length > 0) {
      ctx.offering_ids = safeIds;
    }
  }
  return ctx;
}

export function formatToolLabel(name: string): string {
  switch (name) {
    case "get_daily_business_snapshot":
      return "Ringkasan metrik harian";
    case "simulate_offering_price":
      return "Simulasi harga & margin";
    default:
      return name;
  }
}

function mapHttpFailure(status: number, code?: string, message?: string, fieldErrors?: Record<string, string>): ChatClientError {
  const details = fieldErrors ? Object.values(fieldErrors).filter(Boolean).join(" ") : "";
  const combined = [message, details].filter(Boolean).join(" ");
  if (combined) return new ChatClientError(status, code || "chat_error", combined);
  switch (status) {
    case 401:
      return new ChatClientError(401, code || "unauthenticated", "Sesi berakhir atau tidak valid (401). Silakan masuk kembali.");
    case 403:
      return new ChatClientError(403, code || "csrf_origin_mismatch", "Permintaan ditolak oleh pemeriksaan keamanan (403).");
    case 404:
      return new ChatClientError(404, code || "not_found", "Workspace atau endpoint chat tidak ditemukan (404).");
    case 429:
      return new ChatClientError(429, code || "chat_provider_rate_limited", "Permintaan chat sedang sibuk (429). Coba lagi sesaat.");
    case 503:
      return new ChatClientError(503, code || "chat_provider_unconfigured", "Layanan chat AI belum terkonfigurasi atau tidak tersedia (503).");
    case 504:
      return new ChatClientError(504, code || "chat_provider_timeout", "Penyedia chat melewati batas waktu (504). Silakan coba lagi.");
    default:
      return new ChatClientError(status, code || "chat_error", `Permintaan chat gagal (HTTP ${status}).`);
  }
}

export async function fetchChatModelStatus(
  token = "",
  fetchImpl: typeof fetch = fetch,
  workspaceId?: string,
): Promise<ChatModelStatus> {
  const headers = new Headers();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await fetchImpl(workspaceId ? `/api/models/chat?workspace_id=${encodeURIComponent(workspaceId)}` : "/api/models/chat", {
    method: "GET",
    headers,
    credentials: "same-origin",
    cache: "no-store",
  });
  if (!response.ok) {
    let payload: { code?: string; message?: string } = {};
    try {
      payload = await response.json();
    } catch {
      payload = {};
    }
    throw mapHttpFailure(response.status, payload.code, payload.message);
  }
  const data = (await response.json()) as {
    configured?: boolean;
    data?: Array<{ id?: string }>;
  };
  return {
    configured: Boolean(data.configured),
    model: data.data?.[0]?.id ?? null,
  };
}

export type AiPreferences = {
  detail: "simple" | "standard" | "detailed";
  instructions: string;
};

export async function streamWorkspaceChat(params: {
  workspaceId: string;
  token?: string;
  aiConsent?: boolean;
  preferences?: AiPreferences;
  messages: Array<{ role: ChatRole; content: string }>;
  context?: ChatContextPayload;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  onMeta?: (meta: ChatMetaEvent) => void;
  onDelta?: (delta: string) => void;
  onToolCall?: (toolCall: ChatToolCall) => void;
  onDone?: (done: ChatDoneEvent) => void;
}): Promise<void> {
  const {
    workspaceId,
    token = "",
    aiConsent = false,
    preferences,
    messages,
    context,
    signal,
    fetchImpl = fetch,
    onMeta,
    onDelta,
    onToolCall,
    onDone,
  } = params;

  if (signal?.aborted) {
    throw new ChatCancelledError();
  }

  const headers = new Headers({
    Accept: "text/event-stream",
    "Content-Type": "application/json",
  });
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  if (aiConsent) headers.set("X-MarketStudio-AI-Consent", "1");

  let response: Response;
  try {
    response = await fetchImpl(`/api/workspaces/${workspaceId}/chat/completions`, {
      method: "POST",
      headers,
      credentials: "same-origin",
      cache: "no-store",
      signal,
      body: JSON.stringify({
        messages,
        ...(context ? { context } : {}),
        ...(preferences ? { preferences } : {}),
        stream: true,
      }),
    });
  } catch (err) {
    if (signal?.aborted || (err instanceof Error && err.name === "AbortError")) {
      throw new ChatCancelledError();
    }
    throw new ChatClientError(
      0,
      "network_error",
      "Koneksi ke layanan chat terputus. Periksa jaringan lalu coba lagi.",
    );
  }

  if (!response.ok) {
    let payload: { code?: string; message?: string; field_errors?: Record<string, string> } = {};
    try {
      payload = await response.json();
    } catch {
      payload = {};
    }
    throw mapHttpFailure(response.status, payload.code, payload.message, payload.field_errors);
  }

  if (!response.body) {
    throw new ChatClientError(502, "chat_stream_empty", "Server tidak mengembalikan stream chat.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";
  let receivedDone = false;

  const dispatchFrame = (frame: SseFrame) => {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(frame.data) as Record<string, unknown>;
    } catch {
      throw new ChatClientError(502, "chat_output_invalid", "Format event stream chat tidak valid.");
    }

    if (frame.event === "meta") {
      onMeta?.(parsed as ChatMetaEvent);
      return;
    }
    if (frame.event === "delta") {
      if (typeof parsed.content === "string" && parsed.content) {
        onDelta?.(parsed.content);
      }
      return;
    }
    if (frame.event === "tool_call") {
      const id = typeof parsed.id === "string" && parsed.id ? parsed.id : `tool_${Date.now()}`;
      const name = typeof parsed.name === "string" ? parsed.name : "unknown_tool";
      const status = parsed.status === "error" ? "error" : "completed";
      onToolCall?.({ id, name, status });
      return;
    }
    if (frame.event === "done") {
      receivedDone = true;
      onDone?.(parsed as ChatDoneEvent);
      return;
    }
    if (frame.event === "error") {
      const statusCode = typeof parsed.status_code === "number" ? parsed.status_code : 502;
      const code = typeof parsed.code === "string" ? parsed.code : "chat_provider_failed";
      const msg = typeof parsed.message === "string" ? parsed.message : "Stream chat gagal diproses.";
      throw mapHttpFailure(statusCode, code, msg);
    }
  };

  try {
    while (true) {
      if (signal?.aborted) {
        throw new ChatCancelledError();
      }
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const { events, rest } = parseSseFrames(buffer);
      buffer = rest;
      for (const frame of events) {
        dispatchFrame(frame);
      }
    }

    buffer += decoder.decode();
    if (buffer.trim()) {
      const { events } = parseSseFrames(`${buffer}\n\n`);
      for (const frame of events) {
        dispatchFrame(frame);
      }
    }
  } catch (err) {
    if (err instanceof ChatCancelledError || err instanceof ChatClientError) {
      throw err;
    }
    if (signal?.aborted || (err instanceof Error && err.name === "AbortError")) {
      throw new ChatCancelledError();
    }
    throw new ChatClientError(
      502,
      "chat_stream_interrupted",
      "Stream chat terputus sebelum selesai. Silakan coba lagi.",
    );
  } finally {
    try {
      await reader.cancel();
    } catch {
      // ignore reader cleanup error
    }
  }

  if (!receivedDone) {
    if (signal?.aborted) {
      throw new ChatCancelledError();
    }
    throw new ChatClientError(
      502,
      "chat_stream_incomplete",
      "Stream chat berakhir sebelum selesai. Silakan coba lagi.",
    );
  }
}
