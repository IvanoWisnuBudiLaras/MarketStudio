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
  return new Promise<number>((resolve, reject) => {
    const socket = createServer().once("error", reject).listen(0, "127.0.0.1", () => {
      const address = socket.address();
      if (!address || typeof address === "string") throw new Error("Missing test port");
      socket.close((error) => (error ? reject(error) : resolve(address.port)));
    });
  });
}

async function stop(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolve) => {
    child.once("exit", () => resolve());
    child.kill("SIGTERM");
  });
}

test("production-first auth, email verification, business onboarding, and session isolation", async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), "ms-auth-browser-"));
  const db = join(dir, "business.sqlite3");
  const identities = join(dir, "identities.json");
  const owner = randomBytes(32).toString("hex");
  writeFileSync(identities, JSON.stringify({ "auth-tester": owner }), { mode: 0o600 });

  const webPort = await freePort();
  const apiPort = await freePort();
  const env = {
    ...process.env,
    MARKETSTUDIO_ENV: "test",
    MARKETSTUDIO_V3_SQLITE: db,
    MARKETSTUDIO_V3_IDENTITIES: identities,
    MARKETSTUDIO_V3_API_PORT: String(apiPort),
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
    { env, stdio: "inherit" }
  );

  try {
    await expect.poll(async () => (await fetch(`${upstream}/health`).catch(() => undefined))?.status).toBe(200);
    await expect.poll(async () => (await fetch(origin).catch(() => undefined))?.status).toBe(200);

    await page.goto(`${origin}/app`);
    await expect(page.getByRole("heading", { name: "Masuk ke MarketStudio" })).toBeVisible();

    for (const width of [1440, 1024, 768, 390]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await page.screenshot({ path: `/tmp/ms-login-${width}.png`, fullPage: true });
    }
    await page.setViewportSize({ width: 1440, height: 900 });

    // 1. Switch to Register (3-Step Flow)
    await page.getByRole("button", { name: "Daftar", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Daftar Akun Baru" })).toBeVisible();

    // 2. Step 1: Informasi Akun & Usaha (15-digit NPWP)
    await page.getByLabel("Nama Lengkap").fill("Budi Santoso");
    await page.getByLabel("Alamat Email").fill("budi.santoso@warungberkah.id");
    await page.getByLabel("Kata Sandi").fill("SandiAman123!");
    await page.getByLabel("Nama Usaha").fill("Warung Kopi Berkah");
    await page.getByLabel("NPWP (15 atau 16 Digit)").fill("01.234.567.4-901.000");
    await page.getByRole("button", { name: "Selanjutnya" }).click();

    // Step 2: Personalisasi Usaha
    await page.getByRole("radio", { name: /Kedai Kopi & Minuman/ }).click();
    await page.getByRole("button", { name: "Selanjutnya" }).click();

    // Step 3: Identitas Usaha (Opsional) -> Buat Akun
    await page.getByRole("button", { name: "Buat Akun", exact: true }).click();

    // 3. Email Verification View -> auto-completes onboarding
    await expect(page.getByRole("heading", { name: "Verifikasi Alamat Email" })).toBeVisible();
    await expect(page.getByLabel("Kode / Token Verifikasi Email")).not.toHaveValue("");
    await page.getByRole("button", { name: "Verifikasi & Lanjutkan" }).click();

    // 4. Arrive at Main Workspace + dismiss optional interactive tour if shown
    await expect(page.getByRole("heading", { name: "Ringkasan Usaha" })).toBeVisible();
    const skipTour = page.getByRole("button", { name: /Lewati/ });
    if (await skipTour.isVisible().catch(() => false)) await skipTour.click();
    await expect(page.getByRole("button", { name: "Akun dan pengalih usaha" })).toContainText("Warung Kopi Berkah");

    // Demo marker comes from the workspace response and disappears for real workspaces.
    await expect(page.getByText("DATA SIMULASI", { exact: false })).toHaveCount(0);
    await page.route("**/api/workspaces", async (route) => {
      const response = await route.fetch();
      const data = await response.json();
      for (const item of data.items) item.is_demo = true;
      await route.fulfill({ response, json: data });
    });
    await page.reload();
    await expect(page.getByText("DATA SIMULASI", { exact: false })).toBeVisible();
    await page.getByRole("button", { name: /Notifikasi Usaha/ }).click();
    await expect(page.getByRole("dialog", { name: "Notifikasi Usaha" })).toContainText(/simulasi/i);
    await page.keyboard.press("Escape");
    await page.unroute("**/api/workspaces");
    await page.reload();
    await expect(page.getByText("DATA SIMULASI", { exact: false })).toHaveCount(0);

    // 5. Sign out via AccountWorkspaceSwitcher
    await page.getByRole("button", { name: "Akun dan pengalih usaha" }).click();
    await page.getByRole("menuitem", { name: "Keluar" }).click();
    await expect(page.getByRole("heading", { name: "Masuk ke MarketStudio" })).toBeVisible();

    // 6. Re-login with newly registered user
    await page.getByLabel("Email", { exact: true }).fill("budi.santoso@warungberkah.id");
    await page.getByLabel("Password", { exact: true }).fill("SandiAman123!");
    await page.getByRole("button", { name: "Masuk", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Ringkasan Usaha" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Akun dan pengalih usaha" })).toContainText("Warung Kopi Berkah");
  } finally {
    await stop(backend);
    await stop(web);
    rmSync(dir, { recursive: true, force: true });
  }
});
