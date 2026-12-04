import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { expect, test } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer().once("error", reject).listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") return reject(new Error("Missing port"));
      server.close((error) => error ? reject(error) : resolve(address.port));
    });
  });
}

test("design preview is explicit, local-only, and does not call the backend", async ({ page }) => {
  const localPort = await freePort();
  const publicPort = await freePort();
  const defaultPort = await freePort();
  const start = (port: number, mode: string, vercel: string, preview = "1") => spawn(process.execPath,
    ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(port)],
    { env: { ...process.env, MARKETSTUDIO_ENV: mode, MARKETSTUDIO_DESIGN_PREVIEW: preview, VERCEL: vercel }, stdio: "ignore" });
  const local = start(localPort, "test", "");
  const publicApp = start(publicPort, "test", "1");
  const defaultApp = start(defaultPort, "test", "", "");
  try {
    const localUrl = `http://127.0.0.1:${localPort}/design-preview`;
    const publicUrl = `http://127.0.0.1:${publicPort}/design-preview`;
    const defaultUrl = `http://127.0.0.1:${defaultPort}/design-preview`;
    await expect.poll(async () => (await fetch(localUrl).catch(() => undefined))?.status).toBe(200);
    await expect.poll(async () => (await fetch(publicUrl).catch(() => undefined))?.status).toBe(404);
    await expect.poll(async () => (await fetch(defaultUrl).catch(() => undefined))?.status).toBe(404);
    const apiCalls: string[] = [];
    page.on("request", (request) => { if (new URL(request.url()).pathname.startsWith("/api/")) apiCalls.push(request.url()); });
    await page.goto(localUrl);
    await expect(page.getByText(/Pratinjau desain lokal/)).toBeVisible();
    await page.getByRole("button", { name: "Produk & Jasa", exact: true }).click();
    await page.getByRole("button", { name: "Tambah produk / jasa" }).click();
    const modal = page.getByRole("dialog", { name: "Tambah produk / jasa — pratinjau" });
    const modalAccessibility = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(modalAccessibility.violations).toEqual([]);
    await modal.getByLabel("Nama produk / jasa").fill("Contoh");
    await modal.getByRole("button", { name: "Lanjutkan" }).click();
    await expect(page.getByText("Tindakan ini membutuhkan backend dan akun yang terhubung.")).toBeVisible();
    await page.getByRole("button", { name: "Intelligence Studio" }).click();
    await page.getByRole("button", { name: "Creative Studio" }).click();
    await page.getByRole("button", { name: "Spreadsheet Studio" }).click();
    await expect(page.getByLabel("Spreadsheet Pratinjau")).toBeVisible();
    expect(apiCalls).toEqual([]);
    const accessibility = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
    expect(accessibility.violations).toEqual([]);
    for (const width of [390, 768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    }
  } finally {
    for (const child of [local, publicApp, defaultApp]) {
      if (child.exitCode === null && child.signalCode === null) {
        await new Promise<void>((resolve) => { child.once("exit", () => resolve()); child.kill("SIGTERM"); });
      }
    }
  }
});
