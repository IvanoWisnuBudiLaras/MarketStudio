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

  const routerServer = createHttpServer(async (req: IncomingMessage, res: ServerResponse) => {
    if (req.method !== "POST" || req.url !== "/v1/chat/completions") {
      res.writeHead(404).end();
      return;
    }
    const body = await readJsonBody(req);
    const messages = (body.messages as Array<{ role: string; content?: string | null }>) ?? [];
    const lastUser = [...messages].reverse().find((m) => m.role === "user")?.content ?? "";
    const lastMsg = messages[messages.length - 1];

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
    await page.getByRole("button", { name: "Buat Akun" }).click();

    await expect(page.getByRole("heading", { name: "Verifikasi Alamat Email" })).toBeVisible();
    await page.getByRole("button", { name: "Verifikasi & Lanjutkan" }).click();

    await expect(page.getByRole("heading", { name: "Onboarding Profil Usaha" })).toBeVisible();
    await page.getByLabel("Kategori Usaha").fill("F&B / Kuliner");
    await page.getByRole("button", { name: "Selesaikan Onboarding Usaha" }).click();
    await expect(page.getByRole("heading", { name: "Ringkasan Usaha" })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Ruang kerja", exact: true }).locator("option:checked")).toHaveText(
      "Warung Uji SSE",
    );

    const bizSub = page.getByRole("group", { name: "Submenu Business Studio" });
    await bizSub.getByRole("button", { name: "Produk & Jasa" }).click();
    await page.getByRole("button", { name: "Tambah Produk / Jasa" }).click();
    const productDialog = page.getByRole("dialog", { name: "Tambah Produk / Jasa Baru" });
    await productDialog.getByLabel("Nama produk / layanan").fill("Es Teh Manis");
    await productDialog.getByLabel("Satuan", { exact: true }).fill("gelas");
    await productDialog.getByLabel("Harga jual per satuan (Rp)").fill("5000");
    await productDialog.getByRole("button", { name: "Simpan produk" }).click();
    await expect(page.getByText("Es Teh Manis").first()).toBeVisible();

    await bizSub.getByRole("button", { name: "Pembelian" }).click();
    await page.getByRole("button", { name: /^Catat Pembelian/ }).click();
    const purchaseDialog = page.getByRole("dialog", { name: /^Catat Pembelian/ });
    await purchaseDialog.getByLabel("Jumlah").fill("10");
    await purchaseDialog.getByLabel("Total biaya (Rp)").fill("20000");
    await purchaseDialog.getByRole("button", { name: "Catat pembelian" }).click();
    await expect(purchaseDialog).toHaveCount(0);

    await bizSub.getByRole("button", { name: "Penjualan" }).click();
    await page.getByRole("button", { name: "Catat Penjualan", exact: true }).click();
    const saleDialog = page.getByRole("dialog", { name: "Catat Penjualan Tunai" });
    await saleDialog.getByLabel("Jumlah").fill("4");
    await saleDialog.getByLabel("Total penjualan (Rp)").fill("20000");
    await saleDialog.getByRole("button", { name: "Catat penjualan" }).click();
    await expect(saleDialog).toHaveCount(0);

    // 3. Navigate to Intelligence Studio & check CSRF protection via proxy with browser cookie
    await page.getByRole("button", { name: "Intelligence Studio" }).click();
    await expect(page.getByRole("heading", { name: "Asisten Chat Intelligence (Read-Only)" })).toBeVisible();
    await expect(page.getByText("Model: ag/gemini-4-hydrogen-low")).toBeVisible();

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

    await expect(page.getByTestId("chat-tool-indicator")).toContainText("get_daily_business_snapshot");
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
