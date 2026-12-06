import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";

const root = resolve(process.cwd(), "..");
const python = process.env.MARKETSTUDIO_TEST_PYTHON ?? join(root, ".venv/bin/python");

function freePort() {
  return new Promise<number>((resolvePort, reject) => {
    const socket = createServer().once("error", reject).listen(0, "127.0.0.1", () => {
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

test("public mode disables AI in UI, Next.js proxy, and direct FastAPI backend without provider keys", async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), "ms-public-ai-off-"));
  const db = join(dir, "business.sqlite3");
  const identities = join(dir, "identities.json");
  const secret = randomBytes(32).toString("hex");
  writeFileSync(identities, JSON.stringify({ "public-check": secret }), { mode: 0o600 });

  const webPort = await freePort();
  const apiPort = await freePort();
  const origin = `http://127.0.0.1:${webPort}`;
  const upstream = `http://127.0.0.1:${apiPort}`;

  const baseEnv: NodeJS.ProcessEnv = {
    ...process.env,
    MARKETSTUDIO_ENV: "test",
    MARKETSTUDIO_PUBLIC_MODE: "1",
    MARKETSTUDIO_V3_SQLITE: db,
    MARKETSTUDIO_V3_IDENTITIES: identities,
    MARKETSTUDIO_V3_API_PORT: String(apiPort),
    MARKETSTUDIO_V3_API_URL: upstream,
  };
  delete baseEnv.GEMINI_API_KEY;
  delete baseEnv.GOOGLE_API_KEY;
  delete baseEnv.NINE_ROUTER_BASE_URL;
  delete baseEnv.NINE_ROUTER_API_KEY;
  delete baseEnv.NINE_ROUTER_CHAT_MODEL;
  delete baseEnv.NINE_ROUTER_IMAGE_MODEL;

  const backend = spawn(python, ["-m", "uvicorn", "app.v3:app", "--host", "127.0.0.1", "--port", String(apiPort)], {
    cwd: root,
    env: baseEnv,
    stdio: ["ignore", "inherit", "inherit"],
  });
  const web = spawn(
    process.execPath,
    ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(webPort)],
    { env: baseEnv, stdio: "inherit" },
  );

  try {
    await expect.poll(async () => (await fetch(`${upstream}/health`).catch(() => undefined))?.status).toBe(200);
    await expect.poll(async () => (await fetch(origin).catch(() => undefined))?.status).toBe(200);

    await page.goto(`${origin}/app`);
    await expect(page.getByRole("heading", { name: "Masuk ke MarketStudio" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Masuk dengan identitas pengembang/ })).toHaveCount(0);

    // Register, verify, onboard
    await page.getByRole("button", { name: "Daftar", exact: true }).click();
    await page.getByLabel("Nama Lengkap").fill("Rina Publik");
    await page.getByLabel("NPWP (15 atau 16 Digit)").fill("01.234.567.4-901.000");
    await page.getByLabel("Alamat Email").fill("rina@tokopublik.id");
    await page.getByLabel("Kata Sandi").fill("SandiPublik123!");
    await page.getByRole("button", { name: "Buat Akun" }).click();
    await page.getByRole("button", { name: "Verifikasi & Lanjutkan" }).click();
    await page.getByLabel("Nama Usaha / Bisnis").fill("Toko Publik");
    await page.getByLabel("Kategori Usaha").fill("F&B / Kuliner");
    await page.getByRole("button", { name: "Selesaikan Onboarding Usaha" }).click();
    await expect(page.getByRole("heading", { name: "Ringkasan Usaha" })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Ruang kerja", exact: true }).locator("option:checked")).toHaveText(
      "Toko Publik",
    );

    const wsId = await page.getByRole("combobox", { name: "Ruang kerja", exact: true }).inputValue();

    // Ringkasan: AI Business Review must NOT be visible
    await expect(page.getByRole("heading", { name: "AI Business Review" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Jalankan AI Review" })).toHaveCount(0);

    // Intelligence reports unavailable; non-AI simulation remains in Business Studio.
    await page.getByRole("button", { name: "Intelligence Studio" }).click();
    await expect(page.getByRole("heading", { name: "Asisten Chat Intelligence (Read-Only)" })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "AI Business Review" })).toHaveCount(0);
    await expect(page.getByTestId("intelligence-split-workspace")).toHaveCount(0);
    await expect(page.getByText("AI belum tersedia pada lingkungan ini.")).toBeVisible();
    await page.getByRole("link", { name: "Business Studio", exact: true }).click();
    await page.getByRole("button", { name: "Simulasi Harga & BEP" }).click();
    await expect(page.getByRole("button", { name: "Hitung Simulasi" })).toBeVisible();
    await page.getByRole("button", { name: "Hitung Simulasi" }).click();
    await expect(page.getByText(/Mode Simulasi/)).toBeVisible();

    // Creative Studio: CreativeImageStudio hidden, manual poster draft panel remains visible
    await page.getByRole("button", { name: "Creative Studio", exact: true }).click();
    await expect(page.getByTestId("creative-image-studio")).toHaveCount(0);
    await expect(page.getByText("AI belum tersedia pada lingkungan ini.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Buat caption AI" })).toHaveCount(0);
    await expect(page.getByRole("heading", { name: "Buat Draft Poster Promosi" })).toBeVisible();

    // Proxy blocks dev sessions and all AI routes (403)
    const proxyResults = await page.evaluate(async (id) => {
      const checks: [string, RequestInit][] = [
        ["/api/sessions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ actor_id: "x", passcode: "y" }) }],
        ["/api/models/chat", { method: "GET" }],
        ["/api/models/image", { method: "GET" }],
        [`/api/workspaces/${id}/ai-review/config`, { method: "GET" }],
        [`/api/workspaces/${id}/reports/daily/ai-review`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }],
        [`/api/workspaces/${id}/chat/completions`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }) }],
        [`/api/workspaces/${id}/creative-drafts/caption`, { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" }],
        [`/api/workspaces/${id}/images/generations`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prompt: "kopi" }) }],
      ];
      const out = [];
      for (const [url, init] of checks) {
        const res = await fetch(url, init);
        const body = await res.json();
        out.push({ url, status: res.status, code: body.code });
      }
      return out;
    }, wsId);

    for (const item of proxyResults) {
      expect(item.status, `proxy ${item.url}`).toBe(403);
      expect(item.code, `proxy ${item.url}`).toBe(item.url === "/api/sessions" ? "dev_auth_disabled" : "ai_public_disabled");
    }

    // Direct backend access (bypassing Next.js) also returns 403 ai_public_disabled
    const directSess = await fetch(`${upstream}/v1/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actor_id: "public-check", passcode: secret }),
    });
    expect(directSess.status).toBe(201);
    const directToken = (await directSess.json()).item.token;
    const directWs = await fetch(`${upstream}/v1/workspaces`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Session-Token": directToken },
      body: JSON.stringify({ name: "Direct WS" }),
    });
    const directWsId = (await directWs.json()).item.workspace_id;

    for (const [method, path, body] of [
      ["GET", "/v1/models/chat", undefined],
      ["GET", "/v1/models/image", undefined],
      ["GET", `/v1/workspaces/${directWsId}/ai-review/config`, undefined],
      ["POST", `/v1/workspaces/${directWsId}/reports/daily/ai-review`, "{}"],
      ["POST", `/v1/workspaces/${directWsId}/chat/completions`, JSON.stringify({ messages: [{ role: "user", content: "hi" }] })],
      ["POST", `/v1/workspaces/${directWsId}/images/generations`, JSON.stringify({ prompt: "kopi" })],
    ] as const) {
      const res = await fetch(`${upstream}${path}`, {
        method,
        headers: { "Content-Type": "application/json", "X-Session-Token": directToken },
        body,
      });
      const json = await res.json();
      expect(res.status, `direct ${method} ${path}`).toBe(403);
      expect(json.code, `direct ${method} ${path}`).toBe("ai_public_disabled");
    }
  } finally {
    await stop(backend);
    await stop(web);
    rmSync(dir, { recursive: true, force: true });
  }
});
