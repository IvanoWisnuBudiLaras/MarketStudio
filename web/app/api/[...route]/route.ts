import { isIP } from "node:net";
import type { NextRequest } from "next/server";
import { isLocalAiEnabled, isLocalDevMode, isPrivateAiProxyEnabled, isRegistrationClosed, resolveUpstreamApiBaseUrl } from "../../lib/runtime-mode";

const routes = {
  GET: /^(?:admin\/(?:demo-accounts(?:\/usr_[a-zA-Z0-9_-]+)?|overview|system|settings|ai-config|ai-capabilities|ai-quota|audit|jobs|job-schedules|workspaces(?:\/ws_[a-zA-Z0-9_-]+\/members)?|users(?:\/usr_[a-zA-Z0-9_-]+\/entitlements)?)|models\/(?:chat|image)|workspaces(?:\/ws_[a-zA-Z0-9_-]+\/(?:capabilities|profile|offerings(?:\/import-jobs\/active|\/photos|\/off_[a-zA-Z0-9_-]+\/photo)?|inventory\/batches|worksheet|workbook|workbooks|reports\/(?:daily|range)|ai-review\/config|price-benchmarks\/snapshots|creative-assets|creative-drafts|catalog|jobs\/job_[a-zA-Z0-9_-]+))?|auth\/(?:me|session))$/,
  PUT: /^(?:admin\/(?:settings|ai-config|ai-capabilities|ai-quota|job-schedules\/[a-zA-Z0-9_.-]+)|admin\/users\/usr_[a-zA-Z0-9_-]+\/entitlements|workspaces\/ws_[a-zA-Z0-9_-]+\/(?:worksheet|workbook|workbooks|profile|offerings\/off_[a-zA-Z0-9_-]+\/photo|creative-drafts\/[a-zA-Z0-9_-]+))$/,
  DELETE: /^workspaces\/ws_[a-zA-Z0-9_-]+\/offerings\/off_[a-zA-Z0-9_-]+\/photo$/,
  POST: /^(?:admin\/ai-config\/test|admin\/backup|admin\/jobs\/job_[a-zA-Z0-9_-]+\/(?:retry|cancel)|admin\/demo-accounts\/usr_[a-zA-Z0-9_-]+(?:\/ip)?|sessions|auth\/(?:register|login|logout|verify-email|forgot-password|reset-password|accept-demo|onboarding)|workspaces(?:\/ws_[a-zA-Z0-9_-]+\/(?:offerings(?:\/import-jobs(?:\/job_[a-zA-Z0-9_-]+\/retry-failed)?|\/off_[a-zA-Z0-9_-]+\/(?:pricing|archive|unarchive))?|creative-image-jobs|workbooks|purchases|sales|transactions\/(?:sale|purchase)\/(?:sal|pur)_[a-zA-Z0-9_-]+\/reverse|reports\/daily\/ai-review|simulations|price-benchmarks\/compare|creative-drafts(?:\/caption|\/[a-zA-Z0-9_-]+\/(?:preview|export|archive|restore))?|images\/generations|catalog\/(?:preview|publish|unpublish)|chat\/completions|vision\/catalog-photo|worksheet\/(?:export|import)))?)$/,
};
const AI_ROUTES = {
  GET: /^(?:models\/(?:chat|image)|workspaces\/ws_[a-zA-Z0-9_-]+\/ai-review\/config)$/,
  POST: /^workspaces\/ws_[a-zA-Z0-9_-]+\/(?:reports\/daily\/ai-review|chat\/completions|vision\/catalog-photo|images\/generations|creative-image-jobs|creative-drafts\/caption)$/,
};
const CLOSED_REGISTRATION_ROUTES = /^auth\/(?:register|verify-email|forgot-password|reset-password)$/;
const CHAT_STREAM_ROUTE = /^workspaces\/ws_[a-zA-Z0-9_-]+\/chat\/completions$/;
const IMAGE_GENERATION_ROUTE = /^workspaces\/ws_[a-zA-Z0-9_-]+\/images\/generations$/;
const DEFAULT_PROXY_TIMEOUT_MS = 15000;
const DEFAULT_CHAT_TIMEOUT_MS = 65000;
const DEFAULT_IMAGE_TIMEOUT_MS = 65000;
const MIN_CHAT_TIMEOUT_MS = 1000;
const MAX_CHAT_TIMEOUT_MS = 65000;
const noStore = { "Cache-Control": "no-store" };

function resolveProxyTimeoutMs(isChatStream: boolean, isImageGeneration: boolean): number {
  if (isImageGeneration) return DEFAULT_IMAGE_TIMEOUT_MS;
  if (!isChatStream) return DEFAULT_PROXY_TIMEOUT_MS;
  const raw = (process.env.MARKETSTUDIO_CHAT_TIMEOUT_MS ?? "").trim();
  if (!/^\d+$/.test(raw)) return DEFAULT_CHAT_TIMEOUT_MS;
  const parsed = Number(raw);
  return Math.max(MIN_CHAT_TIMEOUT_MS, Math.min(MAX_CHAT_TIMEOUT_MS, parsed));
}

function failure(status: number, code: string, message: string) {
  return Response.json({ code, message, field_errors: {}, request_id: crypto.randomUUID() }, { status, headers: noStore });
}

async function proxy(request: NextRequest, context: { params: Promise<{ route: string[] }> }) {
  const method = request.method as keyof typeof routes;
  const path = (await context.params).route.join("/");
  if (!routes[method]?.test(path)) return failure(404, "not_found", "Endpoint tidak ditemukan.");

  if (!isLocalDevMode() && method === "POST" && path === "sessions") {
    return failure(403, "dev_auth_disabled", "Login identitas pengembang dinonaktifkan pada mode publik.");
  }

  if (isRegistrationClosed() && method === "POST" && CLOSED_REGISTRATION_ROUTES.test(path)) {
    return failure(
      403,
      "registration_closed",
      "Pendaftaran mandiri dan reset kata sandi dinonaktifkan pada mode akses admin-only. Hubungi admin sistem.",
    );
  }

  if ((method === "GET" || method === "POST") && AI_ROUTES[method].test(path)
    && !isLocalAiEnabled() && !isPrivateAiProxyEnabled()) {
    return failure(403, "ai_public_disabled", "Fitur AI belum tersedia pada lingkungan ini.");
  }

  const upstreamBaseUrl = resolveUpstreamApiBaseUrl();
  if (!upstreamBaseUrl) {
    return failure(
      503,
      "configuration_error",
      isLocalDevMode() ? "Konfigurasi API lokal tidak tersedia." : "Konfigurasi upstream HTTPS API belum tersedia.",
    );
  }

  const headers = new Headers();
  if (method === "POST" && path === "auth/register" && process.env.MARKETSTUDIO_REGISTRATION_MODE?.trim().toLowerCase() === "trial" && process.env.VERCEL === "1") {
    const clientIp = (request.headers.get("x-vercel-forwarded-for") ?? "").trim();
    if (!isIP(clientIp)) return failure(403, "client_ip_required", "Identitas jaringan tidak tersedia.");
    headers.set("x-marketstudio-client-ip", clientIp);
  }
  for (const name of [
    "authorization",
    "x-session-token",
    "idempotency-key",
    "content-type",
    "cookie",
    "origin",
    "referer",
    "sec-fetch-site",
    "x-marketstudio-ai-consent",
  ]) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  const reqHost = request.headers.get("host");
  if (reqHost) headers.set("x-forwarded-host", reqHost);
  const reqProto = (request.headers.get("x-forwarded-proto") ?? request.nextUrl.protocol.replace(":", ""))
    .split(",")[0]
    .trim()
    .toLowerCase();
  if (reqProto) headers.set("x-forwarded-proto", reqProto);
  headers.set("x-marketstudio-client", "browser");
  const proxySecret = (process.env.MARKETSTUDIO_PROXY_SECRET ?? "").trim();
  if (proxySecret) headers.set("x-marketstudio-proxy-secret", proxySecret);
  if (method === "POST" && path === "auth/login" && proxySecret && process.env.VERCEL === "1"
    && process.env.VERCEL_ENV === "production") {
    const clientIp = (request.headers.get("x-vercel-forwarded-for") ?? "").trim();
    if (isIP(clientIp)) headers.set("x-marketstudio-demo-ip", clientIp);
    const agent = request.headers.get("user-agent");
    if (agent) headers.set("x-marketstudio-demo-user-agent", agent.slice(0, 512));
  }

  const hasTokenHeader = headers.has("authorization") || headers.has("x-session-token");
  const hasSessionCookie = Boolean(request.cookies.get("ms_session")?.value);
  if (method !== "GET" && !hasTokenHeader && hasSessionCookie) {
    const expectedHost = (reqHost ?? "").split(",")[0].trim().toLowerCase();
    const originHeader = request.headers.get("origin")?.trim() ?? "";
    const refererHeader = request.headers.get("referer")?.trim() ?? "";
    const secFetch = (request.headers.get("sec-fetch-site") ?? "").trim().toLowerCase();
    const candidate = originHeader || refererHeader;
    if (candidate) {
      let parsedHost = "";
      let parsedProto = "";
      try {
        const parsed = new URL(candidate);
        parsedHost = parsed.host.toLowerCase();
        parsedProto = parsed.protocol.replace(":", "").toLowerCase();
      } catch {
        parsedHost = "";
        parsedProto = "";
      }
      if (!parsedHost || !expectedHost || parsedHost !== expectedHost || (reqProto && parsedProto !== reqProto)) {
        return failure(403, "csrf_origin_mismatch", "Permintaan ditolak: Origin tidak sesuai dengan host.");
      }
    } else if (secFetch !== "same-origin" && secFetch !== "none") {
      return failure(403, "csrf_origin_mismatch", "Permintaan mutasi cookie wajib menyertakan header Origin yang sah.");
    }
  }

  let body: Uint8Array<ArrayBuffer> | undefined;
  if (method !== "GET" && request.body) {
    const reader = request.body.getReader();
    const limit = 1048576;
    const buffer = new Uint8Array(limit);
    let length = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (length + value.byteLength > limit) {
        await reader.cancel();
        return failure(400, "invalid_content_length", "Ukuran body melebihi 1 MB.");
      }
      buffer.set(value, length);
      length += value.byteLength;
    }
    if (length) body = buffer.subarray(0, length);
  }

  const isChatStream = method === "POST" && CHAT_STREAM_ROUTE.test(path);
  const isImageGeneration = method === "POST" && (IMAGE_GENERATION_ROUTE.test(path) || path.endsWith("/vision/catalog-photo"));
  const timeoutMs = resolveProxyTimeoutMs(isChatStream, isImageGeneration);
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(timeoutMs)]);
  try {
    const upstream = await fetch(
      `${upstreamBaseUrl}/v1/${path}${request.nextUrl.search}`,
      { method, headers, body, redirect: "manual", cache: "no-store", signal },
    );
    const respHeaders = new Headers(noStore);
    const contentType = upstream.headers.get("content-type") ?? "application/json";
    respHeaders.set("Content-Type", contentType);
    if (isChatStream || contentType.toLowerCase().includes("text/event-stream")) {
      respHeaders.set("X-Accel-Buffering", "no");
    }
    const contentDisp = upstream.headers.get("content-disposition");
    if (contentDisp) respHeaders.set("Content-Disposition", contentDisp);
    const setCookies = typeof upstream.headers.getSetCookie === "function"
      ? upstream.headers.getSetCookie()
      : (upstream.headers.get("set-cookie") ? [upstream.headers.get("set-cookie") as string] : []);
    for (const sc of setCookies) {
      respHeaders.append("Set-Cookie", sc);
    }
    return new Response(upstream.body, {
      status: upstream.status,
      headers: respHeaders,
    });
  } catch (err) {
    if (request.signal.aborted || (err instanceof Error && err.name === "AbortError")) {
      return new Response(null, { status: 499, headers: noStore });
    }
    if (err instanceof Error && err.name === "TimeoutError") {
      return failure(504, "upstream_timeout", "Server API lambat merespons (504). Silakan coba lagi.");
    }
    return failure(502, "upstream_unavailable", "API belum merespons. Periksa koneksi server dan coba lagi.");
  }
}

export const GET = proxy;
export const POST = proxy;
export const PUT = proxy;
export const DELETE = proxy;
