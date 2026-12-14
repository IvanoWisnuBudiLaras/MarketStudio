import test from "node:test";
import assert from "node:assert/strict";
import {
  buildBoundedChatMessages,
  buildIntelligenceContext,
  CHAT_MAX_MESSAGES,
  ChatCancelledError,
  ChatClientError,
  fetchChatModelStatus,
  isTransientChatError,
  parseSseFrames,
  streamWorkspaceChat,
} from "../app/intelligence-chat-sse.ts";

function makeSseResponse(chunks, status = 200, contentType = "text/event-stream") {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
        await Promise.resolve();
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status,
    headers: { "Content-Type": contentType },
  });
}

test("isTransientChatError only retries network and interrupted stream failures", () => {
  assert.equal(isTransientChatError(new ChatClientError(0, "network_error", "putus")), true);
  assert.equal(isTransientChatError(new ChatClientError(502, "chat_stream_interrupted", "putus")), true);
  assert.equal(isTransientChatError(new ChatClientError(502, "chat_stream_incomplete", "selesai dini")), true);
  assert.equal(isTransientChatError(new ChatClientError(429, "quota_exceeded", "kuota")), false);
  assert.equal(isTransientChatError(new ChatCancelledError()), false);
  assert.equal(isTransientChatError(new Error("lain")), false);
});

test("parseSseFrames handles split TCP chunks, CRLF, comments, and multi-line data", () => {
  const part1 = ": keepalive\r\nevent: delta\r\ndata: {\"content\":\"Ha";
  const r1 = parseSseFrames(part1);
  assert.equal(r1.events.length, 0);
  assert.equal(r1.rest, ": keepalive\nevent: delta\ndata: {\"content\":\"Ha");

  const part2 = `${r1.rest}lo\"}\r\n\r\nevent: done\r\ndata: {"finish_reason":"stop"}\r\n\r\n`;
  const r2 = parseSseFrames(part2);
  assert.equal(r2.events.length, 2);
  assert.deepEqual(r2.events[0], { event: "delta", data: '{"content":"Halo"}' });
  assert.deepEqual(r2.events[1], { event: "done", data: '{"finish_reason":"stop"}' });
  assert.equal(r2.rest, "");
});

test("buildBoundedChatMessages drops error items, trims trailing assistant, and enforces max count", () => {
  const many = Array.from({ length: 25 }, (_, i) => ({
    role: i % 2 === 0 ? "user" : "assistant",
    content: `msg-${i}`,
    status: "done",
  }));
  many.push({ role: "assistant", content: "failed turn", status: "error" });
  many.push({ role: "user", content: "latest question", status: "done" });

  const bounded = buildBoundedChatMessages(many);
  assert.equal(bounded.length, CHAT_MAX_MESSAGES);
  assert.equal(bounded[bounded.length - 1].role, "user");
  assert.equal(bounded[bounded.length - 1].content, "latest question");
  assert.equal(bounded.some((m) => m.content === "failed turn"), false);

  assert.throws(
    () => buildBoundedChatMessages([{ role: "user", content: "x".repeat(4001), status: "done" }]),
    (err) => err instanceof ChatClientError && err.status === 422,
  );
});

test("buildIntelligenceContext filters offering IDs and period date cleanly", () => {
  const ctx = buildIntelligenceContext({
    periodDate: "2026-12-03",
    offeringIds: ["off_123", "bad id!", "off_456"],
  });
  assert.deepEqual(ctx, {
    studio: "intelligence",
    period_date: "2026-12-03",
    offering_ids: ["off_123", "off_456"],
  });
});

test("fetchChatModelStatus uses same-origin no-store and parses configured model", async () => {
  let seenInit;
  const status = await fetchChatModelStatus("tok_123", async (url, init) => {
    assert.equal(url, "/api/models/chat");
    seenInit = init;
    return Response.json({
      object: "list",
      configured: true,
      data: [{ id: "ag/gemini-4-hydrogen-low", object: "model", owned_by: "ag" }],
    });
  });
  assert.equal(seenInit.credentials, "same-origin");
  assert.equal(seenInit.cache, "no-store");
  assert.equal(seenInit.headers.get("Authorization"), "Bearer tok_123");
  assert.deepEqual(status, { configured: true, model: "ag/gemini-4-hydrogen-low" });
});

test("streamWorkspaceChat parses meta, tool_call, split delta, and done events", async () => {
  const deltas = [];
  const tools = [];
  let metaSeen = null;
  let doneSeen = null;

  await streamWorkspaceChat({
    workspaceId: "ws_1234567890ab",
    messages: [{ role: "user", content: "Cek omzet" }],
    context: { studio: "intelligence" },
    fetchImpl: async (url, init) => {
      assert.equal(url, "/api/workspaces/ws_1234567890ab/chat/completions");
      assert.equal(init.method, "POST");
      assert.equal(init.credentials, "same-origin");
      assert.equal(init.cache, "no-store");
      assert.equal(init.headers.get("Accept"), "text/event-stream");
      return makeSseResponse([
        'event: meta\ndata: {"request_id":"req_1","model":"ag/gemini-4-hydrogen-low"}\n\n',
        'event: tool_call\ndata: {"id":"call_1","name":"get_daily_business_snapshot","status":"completed"}\n\n',
        'event: delta\ndata: {"content":"Omzet "}\n\n',
        'event: delta\ndata: {"content":"Rp 100.000"}\n\n',
        'event: done\ndata: {"finish_reason":"stop","tool_calls_count":1,"ephemeral":true,"persisted":false}\n\n',
      ]);
    },
    onMeta: (m) => { metaSeen = m; },
    onToolCall: (t) => { tools.push(t); },
    onDelta: (d) => { deltas.push(d); },
    onDone: (d) => { doneSeen = d; },
  });

  assert.equal(metaSeen.model, "ag/gemini-4-hydrogen-low");
  assert.deepEqual(tools, [{ id: "call_1", name: "get_daily_business_snapshot", status: "completed" }]);
  assert.equal(deltas.join(""), "Omzet Rp 100.000");
  assert.equal(doneSeen.tool_calls_count, 1);
});

test("streamWorkspaceChat surfaces pre-stream HTTP errors and mid-stream SSE errors", async () => {
  await assert.rejects(
    () =>
      streamWorkspaceChat({
        workspaceId: "ws_1234567890ab",
        messages: [{ role: "user", content: "Halo" }],
        fetchImpl: async () =>
          Response.json(
            { code: "chat_provider_unconfigured", message: "Model belum dikonfigurasi." },
            { status: 503 },
          ),
      }),
    (err) => err instanceof ChatClientError && err.status === 503 && err.code === "chat_provider_unconfigured",
  );

  await assert.rejects(
    () =>
      streamWorkspaceChat({
        workspaceId: "ws_1234567890ab",
        messages: [{ role: "user", content: "Halo" }],
        fetchImpl: async () =>
          makeSseResponse([
            'event: meta\ndata: {"request_id":"req_2"}\n\n',
            'event: error\ndata: {"code":"chat_provider_timeout","message":"Timeout upstream","status_code":504}\n\n',
          ]),
      }),
    (err) => err instanceof ChatClientError && err.status === 504 && err.code === "chat_provider_timeout",
  );
});

test("streamWorkspaceChat rejects premature EOF and maps AbortController cancellation", async () => {
  await assert.rejects(
    () =>
      streamWorkspaceChat({
        workspaceId: "ws_1234567890ab",
        messages: [{ role: "user", content: "Halo" }],
        fetchImpl: async () => makeSseResponse(['event: delta\ndata: {"content":"Sepotong"}\n\n']),
      }),
    (err) => err instanceof ChatClientError && err.code === "chat_stream_incomplete",
  );

  const ac = new AbortController();
  await assert.rejects(
    () =>
      streamWorkspaceChat({
        workspaceId: "ws_1234567890ab",
        messages: [{ role: "user", content: "Halo" }],
        signal: ac.signal,
        fetchImpl: async (_url, init) => {
          const stream = new ReadableStream({
            start(controller) {
              controller.enqueue(new TextEncoder().encode('event: delta\ndata: {"content":"Awal"}\n\n'));
              init.signal.addEventListener("abort", () => {
                controller.error(new DOMException("Aborted", "AbortError"));
              });
            },
          });
          setTimeout(() => ac.abort(), 10);
          return new Response(stream, { status: 200, headers: { "Content-Type": "text/event-stream" } });
        },
      }),
    (err) => err instanceof ChatCancelledError,
  );
});
