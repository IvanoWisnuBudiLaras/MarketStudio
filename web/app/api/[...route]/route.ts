import type { NextRequest } from "next/server";

const routes = {
  GET: /^(?:workspaces(?:\/ws_[a-zA-Z0-9_-]+\/(?:profile|offerings|inventory\/batches|worksheet|reports\/(?:daily|range)|ai-review\/config|price-benchmarks\/snapshots|creative-assets|creative-drafts|catalog))?|auth\/(?:me|session)|models\/chat)$/, 
  PUT: /^workspaces\/ws_[a-zA-Z0-9_-]+\/(?:worksheet|profile)$/,
  POST: /^(?:sessions|auth\/(?:register|login|logout|verify-email|forgot-password|reset-password|onboarding)|workspaces(?:\/ws_[a-zA-Z0-9_-]+\/(?:offerings(?:\/off_[a-zA-Z0-9_-]+\/(?:pricing|archive|unarchive))?|purchases|sales|reports\/daily\/ai-review|simulations|price-benchmarks\/compare|creative-drafts(?:\/caption|\/[a-zA-Z0-9_-]+\/preview)?|catalog\/(?:preview|publish|unpublish)|chat\/completions|worksheet\/export))?)$/,
};
const noStore = { "Cache-Control": "no-store" };

function failure(status: number, code: string, message: string) {
  return Response.json({ code, message, field_errors: {}, request_id: crypto.randomUUID() }, { status, headers: noStore });
}

async function proxy(request: NextRequest, context: { params: Promise<{ route: string[] }> }) {
  const method = request.method as keyof typeof routes;
  const path = (await context.params).route.join("/");
  if (!routes[method]?.test(path)) return failure(404, "not_found", "Endpoint tidak ditemukan.");

  const port = process.env.MARKETSTUDIO_V3_API_PORT ?? "8101";
  if (!["development", "test"].includes(process.env.MARKETSTUDIO_ENV ?? "") ||
      !/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    return failure(503, "configuration_error", "Konfigurasi API lokal tidak tersedia.");
  }

  const headers = new Headers();
  for (const name of [
    "authorization",
    "x-session-token",
    "idempotency-key",
    "content-type",
    "cookie",
    "origin",
    "referer",
    "sec-fetch-site",
  ]) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  const reqHost = request.headers.get("host");
  if (reqHost) headers.set("x-forwarded-host", reqHost);
  const reqProto = request.headers.get("x-forwarded-proto") ?? request.nextUrl.protocol.replace(":", "");
  if (reqProto) headers.set("x-forwarded-proto", reqProto);
  headers.set("x-marketstudio-client", "browser");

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

  const host = process.env.MARKETSTUDIO_V3_API_HOST ?? "127.0.0.1";
  try {
    const upstream = await fetch(
      `http://${host}:${port}/v1/${path}${request.nextUrl.search}`,
      { method, headers, body, redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(path.endsWith("/chat/completions") ? 60000 : 15000) },
    );
    const respHeaders = new Headers(noStore);
    respHeaders.set("Content-Type", upstream.headers.get("content-type") ?? "application/json");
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
    if (err instanceof Error && err.name === "TimeoutError") {
      return failure(504, "upstream_timeout", "Server API lambat merespons (504). Silakan coba lagi.");
    }
    return failure(502, "upstream_unavailable", "API belum merespons. Periksa koneksi server dan coba lagi.");
  }
}

export const GET = proxy;
export const POST = proxy;
export const PUT = proxy;
