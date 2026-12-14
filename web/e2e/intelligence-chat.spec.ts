import { accountSwitcher, businessNavigation, submitRegistration } from "./dashboard-ui";
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";

const root = resolve(process.cwd(), "..");
const python = process.env.MARKETSTUDIO_TEST_PYTHON ?? join(root, ".venv/bin/python");

function freePort() {
  return new Promise<number>((resolvePort, reject) => {
    const socket = createNetServer().once("error", reject).listen(0, "127.0.0.1", () => {
      const address = socket.address();
      if (!address || typeof address === "string") throw new Error("Missing test port");
      socket.close((error) => (error ? reject(error) : resolvePort(address.port)));
    });
  });
}

async function stop(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolveStop) => {
    child.once("exit", () => resolveStop());
    child.kill("SIGTERM");
  });
}

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolveBody, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(Buffer.from(c)));
    req.on("end", () => {
      try {
        resolveBody(JSON.parse(Buffer.concat(chunks).toString("utf-8")) as Record<string, unknown>);
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

test("intelligence chat SSE: actual proxy + FastAPI, delta, accurate tool indicator, stop/cancel, error & retry", async ({
  page,
}) => {
  const dir = mkdtempSync(join(tmpdir(), "ms-intel-chat-e2e-"));
  const db = join(dir, "business.sqlite3");
  const identities = join(dir, "identities.json");
  writeFileSync(identities, JSON.stringify({ "chat-tester": randomBytes(32).toString("hex") }), { mode: 0o600 });

  let retryShouldFail = true;
  let sawUpstreamDisconnect = false;
  let toolObservedRevenue: number | null = null;
  let workbookAnalysisRequests = 0;

  const routerServer = createHttpServer(async (req: IncomingMessage, res: ServerResponse) => {
    if (req.method !== "POST" || req.url !== "/v1/chat/completions") {
      res.writeHead(404).end();
      return;
    }
    const body = await readJsonBody(req);
    const messages = (body.messages as Array<{ role: string; content?: string | null }>) ?? [];
    const lastUser = [...messages].reverse().find((m) => m.role === "user")?.content ?? "";
    const lastMsg = messages[messages.length - 1];

    if (lastUser.includes("Jumlah sel numerik: 2; total: 52")) {
      workbookAnalysisRequests += 1;
      expect(lastUser).not.toContain("Catatan privat fixture");
      expect(lastUser).not.toContain("=SUM(");
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
      res.end('data: {"choices":[{"delta":{"content":"Ringkasan workbook diterima."},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n');
      return;
    }

    if (lastUser === "Usulkan lembar Uji Replay") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
      const proposal = 'Usulan lembar.\n\n```marketstudio-workbook\n{"action":"sheet","heading":"Uji Replay"}\n```';
      res.end(`data: ${JSON.stringify({ choices: [{ delta: { content: proposal }, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
      return;
    }

    if (lastUser.includes("Uji error dan retry")) {
      if (retryShouldFail) {
        retryShouldFail = false;
        res.writeHead(503, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { message: "temporary outage", status: 503 } }));
        return;
      }
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
      res.write('data: {"choices":[{"delta":{"content":"Berhasil setelah "},"finish_reason":null}]}\n\n');
      res.write('data: {"choices":[{"delta":{"content":"coba lagi."},"finish_reason":"stop"}]}\n\n');
      res.write("data: [DONE]\n\n");
      res.end();
      return;
    }

    if (lastUser.includes("Jelaskan detail panjang")) {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
      res.write('data: {"choices":[{"delta":{"content":"Bagian awal "},"finish_reason":null}]}\n\n');
      req.on("close", () => {
        sawUpstreamDisconnect = true;
      });
      const timer = setTimeout(() => {
        if (!res.writableEnded) {
          res.write('data: {"choices":[{"delta":{"content":"lanjutan yang seharusnya berhenti."},"finish_reason":"stop"}]}\n\n');
          res.write("data: [DONE]\n\n");
          res.end();
        }
      }, 10000);
      res.on("close", () => {
        sawUpstreamDisconnect = true;
        clearTimeout(timer);
      });
      return;
    }

    // Normal flow with real tool call round-trip
    if (lastMsg?.role !== "tool") {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
      res.write(
        'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_snap_1","type":"function","function":{"name":"get_daily_business_snapshot","arguments":"{}"}}]},"finish_reason":"tool_calls"}]}\n\n',
      );
      res.write("data: [DONE]\n\n");
      res.end();
      return;
    }

    const toolOutput = JSON.parse(String(lastMsg.content ?? "{}")) as {
      revenue_idr?: number;
      metrics?: { revenue_idr?: number };
    };
    toolObservedRevenue = toolOutput.metrics?.revenue_idr ?? toolOutput.revenue_idr ?? null;

    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
    res.write('data: {"choices":[{"delta":{"content":"Omzet hari ini "},"finish_reason":null}]}\n\n');
    await new Promise((r) => setTimeout(r, 40));
    res.write(
      `data: {"choices":[{"delta":{"content":"tercatat Rp ${Number(toolObservedRevenue ?? 0).toLocaleString("id-ID")}."},"finish_reason":"stop"}]}\n\n`,
    );
    res.write("data: [DONE]\n\n");
    res.end();
  });

  await new Promise<void>((resolveListen) => routerServer.listen(0, "127.0.0.1", () => resolveListen()));
  const routerAddress = routerServer.address();
  if (!routerAddress || typeof routerAddress === "string") throw new Error("Failed to bind loopback router");

  const webPort = await freePort();
  const apiPort = await freePort();
  const env = {
    ...process.env,
    MARKETSTUDIO_ENV: "test",
    MARKETSTUDIO_V3_SQLITE: db,
    MARKETSTUDIO_V3_IDENTITIES: identities,
    MARKETSTUDIO_V3_API_PORT: String(apiPort),
    MARKETSTUDIO_CHAT_TIMEOUT_MS: "20000",
    NINE_ROUTER_BASE_URL: `http://127.0.0.1:${routerAddress.port}`,
    NINE_ROUTER_CHAT_MODEL: "ag/gemini-4-hydrogen-low",
    NINE_ROUTER_CHAT_TIMEOUT_SECONDS: "15",
  };
  const origin = `http://127.0.0.1:${webPort}`;
  const upstream = `http://127.0.0.1:${apiPort}`;

  const backend = spawn(python, ["-m", "uvicorn", "app.v3:app", "--host", "127.0.0.1", "--port", String(apiPort)], {
    cwd: root,
    env,
    stdio: ["ignore", "inherit", "inherit"],
  });
  const web = spawn(
    process.execPath,
    ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(webPort)],
    { env, stdio: "inherit" },
  );

  try {
    await expect.poll(async () => (await fetch(`${upstream}/health`).catch(() => undefined))?.status).toBe(200);
    await expect.poll(async () => (await fetch(origin).catch(() => undefined))?.status).toBe(200);

    // 1. Proxy security contracts before login
    const unauthModels = await fetch(`${origin}/api/models/chat`);
    expect(unauthModels.status).toBe(401);
    expect(unauthModels.headers.get("cache-control")).toBe("no-store");

    const blockedRoute = await fetch(`${origin}/api/workspaces/ws_0123456789ab/nonexistent`);
    expect(blockedRoute.status).toBe(404);

    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    // 2. Register, verify, onboard real workspace & record 1 sale via UI
    await page.goto(`${origin}/app`);
    await page.getByRole("button", { name: "Daftar", exact: true }).click();
    await page.getByLabel("Nama Lengkap").fill("Sari Uji");
    await page.getByLabel("Nama Usaha").fill("Warung Uji SSE");
    await page.getByLabel("NPWP (15 atau 16 Digit)").fill("01.234.567.4-901.000");
    await page.getByLabel("Alamat Email").fill("sari@warunguji.id");
    await page.getByLabel("Kata Sandi").fill("SandiKuat123!");
    await submitRegistration(page);

    await expect(page.getByRole("heading", { name: "Verifikasi Alamat Email" })).toBeVisible();
    await page.getByRole("button", { name: "Verifikasi & Lanjutkan" }).click();

    await expect(page.getByRole("heading", { name: "Ringkasan Usaha" })).toBeVisible();
    await expect(accountSwitcher(page)).toContainText(
      "Warung Uji SSE",
    );

    const bizSub = businessNavigation(page);
    await bizSub.getByRole("button", { name: "Produk & Jasa" }).click();
    await page.getByRole("button", { name: "Tambah Produk / Jasa", exact: true }).first().click();
    const productDialog = page.getByRole("dialog", { name: "Tambah Produk / Jasa Baru" });
    await productDialog.getByLabel("Nama produk / layanan").fill("Es Teh Manis");
    await productDialog.getByLabel("Satuan", { exact: true }).fill("gelas");
    await productDialog.getByLabel("Harga jual (Rp)", { exact: true }).fill("5000");
    await productDialog.getByRole("button", { name: "Selanjutnya", exact: true }).click();
    await productDialog.getByRole("button", { name: "Simpan Produk", exact: true }).click();
    await expect(page.getByText("Es Teh Manis").first()).toBeVisible();

    await bizSub.getByRole("button", { name: "Pembelian" }).click();
    await page.getByRole("button", { name: /^Catat Pembelian/ }).first().click();
    const purchaseDialog = page.getByRole("dialog", { name: /^Catat Pembelian/ });
    await purchaseDialog.getByLabel("Jumlah").fill("10");
    await purchaseDialog.getByLabel("Total biaya (Rp)").fill("20000");
    await purchaseDialog.getByRole("button", { name: "Catat pembelian" }).click();
    await expect(purchaseDialog).toHaveCount(0);

    await bizSub.getByRole("button", { name: "Penjualan" }).click();
    await page.getByRole("button", { name: /^Catat Penjualan/ }).first().click();
    const saleDialog = page.getByRole("dialog", { name: "Catat Penjualan Tunai" });
    await saleDialog.getByLabel("Jumlah").fill("4");
    await saleDialog.getByLabel("Total penjualan (Rp)").fill("20000");
    await saleDialog.getByRole("button", { name: "Catat penjualan" }).click();
    await expect(saleDialog).toHaveCount(0);

    // 3. Navigate to Intelligence Studio & check CSRF protection via proxy with browser cookie
    await page.getByRole("button", { name: "Asisten AI", exact: true }).click();
    await expect(page.getByTestId("intelligence-chat-panel")).toBeVisible();
    await expect(page.getByText("ag/gemini-4-hydrogen-low", { exact: true })).toBeVisible();

    const wsRes = await page.request.get(`${origin}/api/workspaces`);
    expect(wsRes.status()).toBe(200);
    const wsId = ((await wsRes.json()) as { items: Array<{ workspace_id: string }> }).items[0].workspace_id;

    const csrfStatus = await page.evaluate(
      async ({ targetOrigin, id }) => {
        const res = await fetch(`${targetOrigin}/api/workspaces/${id}/chat/completions`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ messages: [{ role: "user", content: "test" }] }),
        });
        return { status: res.status, cache: res.headers.get("cache-control") };
      },
      { targetOrigin: origin, id: wsId },
    );
    expect(csrfStatus.status).toBe(200);
    expect(csrfStatus.cache).toBe("no-store");

    // Cross-origin CSRF rejection check using extracted cookie over Node fetch
    const cookies = await page.context().cookies();
    const sessionCookie = cookies.find((c) => c.name === "ms_session");
    expect(sessionCookie).toBeTruthy();
    const evilCsrfRes = await fetch(`${origin}/api/workspaces/${wsId}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `ms_session=${sessionCookie!.value}`,
        Origin: "https://evil.example",
      },
      body: JSON.stringify({ messages: [{ role: "user", content: "csrf" }] }),
    });
    expect(evilCsrfRes.status).toBe(403);

    // 4. Send message -> real tool call + SSE delta
    const input = page.getByLabel("Pertanyaan asisten Intelligence Studio");
    await input.fill("Berapa omzet dan HPP hari ini?");
    await page.getByRole("button", { name: "Kirim" }).click();

    await expect(page.getByTestId("chat-tool-indicator")).toContainText("Ringkasan metrik harian");
    await expect(page.getByTestId("chat-tool-indicator")).toContainText("Selesai");
    await expect(page.getByText("Omzet hari ini tercatat Rp 20.000.")).toBeVisible();
    expect(toolObservedRevenue).toBe(20000);

    // 5. Mid-stream Stop / Cancel propagates to proxy and FastAPI upstream
    await input.fill("Jelaskan detail panjang");
    await page.getByRole("button", { name: "Kirim" }).click();
    await expect(page.getByText("Bagian awal")).toBeVisible();
    await page.getByRole("button", { name: "Hentikan" }).click();
    await expect(page.getByText("Respons dihentikan.")).toBeVisible();
    await expect.poll(() => sawUpstreamDisconnect).toBe(true);

    // 6. Error and Retry without duplicating user prompt
    await input.fill("Uji error dan retry");
    await page.getByRole("button", { name: "Kirim" }).click();
    await expect(page.getByRole("alert")).toBeVisible();
    await expect(page.getByRole("button", { name: "Coba lagi" })).toBeVisible();
    await page.getByRole("button", { name: "Coba lagi" }).click();
    await expect(page.getByText("Berhasil setelah coba lagi.")).toBeVisible();
    await expect(page.getByTestId("chat-message-user").filter({ hasText: "Uji error dan retry" })).toHaveCount(1);

    // Drop one browser-to-proxy request. The existing reconnect should replay it once.
    const chatRoute = "**/chat/completions";
    await page.route(chatRoute, (route) => route.abort("connectionreset"), { times: 1 });
    const reconnected = page.waitForResponse((response) => response.url().endsWith("/chat/completions")
      && response.request().method() === "POST" && response.ok());
    await input.fill("Cek omzet setelah putus koneksi");
    await page.getByRole("button", { name: "Kirim" }).click();
    await reconnected;
    await expect(page.getByText("Omzet hari ini tercatat Rp 20.000.")).toHaveCount(2);
    await expect(page.getByTestId("chat-message-user").filter({ hasText: "Cek omzet setelah putus koneksi" })).toHaveCount(1);

    const workbookUrl = `${origin}/api/workspaces/${wsId}/workbook?workbook_id=default`;
    const { item: initialWorkbook } = await (await page.request.get(workbookUrl)).json();
    const inputSheet = initialWorkbook.workbook.sheets[initialWorkbook.workbook.sheetOrder[0]];
    inputSheet.cellData = { 0: { 0: { v: 42 }, 1: { v: 10 }, 2: { v: "Catatan privat fixture", t: 1 }, 3: { f: "=SUM(A1:B1)" } } };
    const seeded = await page.request.put(workbookUrl, {
      headers: { Origin: origin }, data: { workbook: initialWorkbook.workbook, revision: initialWorkbook.revision },
    });
    expect(seeded.status(), await seeded.text()).toBe(200);

    // A proposal does not write until confirmed. Losing the first response
    // must replay the same workbook and revision, without adding a duplicate.
    await input.fill("Usulkan lembar Uji Replay");
    await page.getByRole("button", { name: "Kirim" }).click();
    await page.getByRole("button", { name: /Usulan workbook/i }).click();
    const tour = page.getByRole("dialog", { name: /^Panduan interaktif:/ });
    if (await tour.isVisible()) await tour.getByRole("button", { name: "Lewati", exact: true }).click();

    await page.getByRole("button", { name: "Muat workbook" }).click();
    const writes: unknown[] = [];
    await page.route(/\/workbook\?workbook_id=default$/, async (route) => {
      if (route.request().method() !== "PUT") return route.continue();
      writes.push(route.request().postDataJSON());
      const response = await route.fetch();
      expect(response.status()).toBe(200);
      if (writes.length === 1) await route.abort("connectionreset");
      else await route.fulfill({ response });
    });
    await page.getByRole("button", { name: "Pratinjau usulan AI" }).click();
    await expect(page.getByRole("status").filter({ hasText: "Tambah lembar “Uji Replay”" })).toBeVisible();
    expect(writes).toHaveLength(0);
    const apply = page.getByRole("button", { name: "Terapkan usulan ini" });
    await apply.click();
    await expect(page.getByText(/Koneksi terputus/)).toBeVisible();
    await apply.click();
    await expect(page.getByText("Perubahan tersimpan pada revisi 2.")).toBeVisible();
    expect(writes).toHaveLength(2);
    expect(writes[1]).toEqual(writes[0]);
    await expect(page.getByLabel("Lembar kustom").locator("option", { hasText: "Uji Replay" })).toHaveCount(1);

    await page.getByRole("button", { name: "Siapkan analisis angka di asisten" }).click();
    const summary = page.getByLabel("Ringkasan workbook untuk asisten");
    await expect(summary).toContainText("Jumlah sel numerik: 2; total: 52");
    expect(workbookAnalysisRequests).toBe(0);
    await page.getByRole("button", { name: "Kirim" }).click();
    await expect(page.getByText("Ringkasan workbook diterima.")).toBeVisible();
    expect(workbookAnalysisRequests).toBe(1);
    await expect(summary).toHaveCount(0);

    // 7. Responsive 1440px and 390px zero horizontal overflow
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }

    expect(errors).toEqual([]);
  } finally {
    await stop(backend);
    await stop(web);
    await new Promise<void>((resolveClose) => routerServer.close(() => resolveClose()));
    rmSync(dir, { recursive: true, force: true });
  }
});
