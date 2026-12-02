import type { NextRequest } from "next/server";

const routes = {
  GET: /^(?:workspaces(?:\/ws_[a-f0-9]{12}\/(?:profile|offerings(?:\/off_[a-f0-9]{12}\/pricing-decisions)?|purchases|sales|inventory\/batches|worksheet|reports\/(?:daily|range)|ai-review\/config|price-benchmarks\/snapshots|creative-assets|creative-drafts|catalog|social-campaigns))?|auth\/me)$/,
  PUT: /^workspaces\/ws_[a-f0-9]{12}\/(?:worksheet|profile|offerings\/off_[a-f0-9]{12}\/stock-alert)$/,
  POST: /^(?:sessions|auth\/(?:register|login|logout|verify-email|forgot-password|reset-password|onboarding)|workspaces(?:\/ws_[a-f0-9]{12}\/(?:offerings(?:\/off_[a-f0-9]{12}\/(?:archive|unarchive|pricing))?|purchases|sales|reports\/daily\/ai-review|simulations|price-benchmarks\/compare|creative-drafts(?:\/caption)?|catalog\/(?:preview|publish|unpublish)|social-campaigns))?)$/,
};
const noStore = { "Cache-Control": "no-store" };
const SESSION_COOKIE = "ms_session";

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
  for (const name of ["authorization", "x-session-token", "idempotency-key", "content-type"]) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  if (!headers.has("authorization") && !headers.has("x-session-token")) {
    const cookieToken = request.cookies.get(SESSION_COOKIE)?.value;
    if (cookieToken) {
      headers.set("authorization", `Bearer ${cookieToken}`);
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

  const host = process.env.MARKETSTUDIO_V3_API_HOST ?? "127.0.0.1";
  try {
    const upstream = await fetch(
      `http://${host}:${port}/v1/${path}${request.nextUrl.search}`,
      { method, headers, body, redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(15000) },
    );

    const responseHeaders = new Headers({
      ...noStore,
      "Content-Type": upstream.headers.get("content-type") ?? "application/json",
    });

    if (method === "POST" && path === "auth/logout") {
      responseHeaders.append(
        "Set-Cookie",
        `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
      );
      return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
    }

    if (
      method === "POST" &&
      upstream.ok &&
      (path === "auth/login" || path === "auth/verify-email" || path === "sessions")
    ) {
      const rawText = await upstream.text();
      try {
        const parsed = JSON.parse(rawText) as { item?: { token?: string; session_token?: string } };
        const token = parsed?.item?.token ?? parsed?.item?.session_token;
        if (token) {
          const remember = request.headers.get("x-remember-me") !== "0";
          const maxAge = remember ? "; Max-Age=604800" : "";
          responseHeaders.append(
            "Set-Cookie",
            `${SESSION_COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax${maxAge}`,
          );
        }
      } catch {
        // Keep raw body intact if non-JSON
      }
      return new Response(rawText, { status: upstream.status, headers: responseHeaders });
    }

    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
  } catch {
    return failure(502, "upstream_unavailable", "API belum merespons. Coba lagi.");
  }
}

export const GET = proxy;
export const POST = proxy;
export const PUT = proxy;
