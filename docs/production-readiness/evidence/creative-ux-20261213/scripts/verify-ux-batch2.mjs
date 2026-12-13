import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const root = resolve(process.env.MS_ROOT ?? process.cwd());
const nodeModules = resolve(process.env.MS_NODE_MODULES ?? join(root, "web/node_modules"));
const { chromium } = require(join(nodeModules, "playwright"));

const python = join(root, ".venv/bin/python");
const outDir = resolve(process.env.MS_OUT_DIR ?? join(root, "docs/production-readiness/evidence/creative-ux-20261213/screenshots"));
const nextDistDir = process.env.MS_NEXT_DIST_DIR ?? ".next-ux-verify";
mkdirSync(outDir, { recursive: true });

const workDir = mkdtempSync("/tmp/ms-creative-b2-");
const db = join(workDir, "verify.sqlite3");
const identities = join(workDir, "identities.json");
writeFileSync(identities, JSON.stringify({ "admin-verify": randomBytes(32).toString("hex") }), { mode: 0o600 });

execFileSync(
  python,
  [
    "-c",
    "import sys; from app.db import init_db; from app.service import BaselineService; p=sys.argv[1]; init_db(db_path=p); s=BaselineService(p); a=s.provision_admin_user(full_name='Super Admin',email='admin@example.test',password='SandiKuat123!'); s.provision_super_admin(a['user_id']); s.close()",
    db,
  ],
  { cwd: root },
);

const API_PORT = 8298;
const WEB_PORT = 3298;
const origin = `http://127.0.0.1:${WEB_PORT}`;

const backend = spawn(
  python,
  ["-m", "uvicorn", "app.v3:app", "--host", "127.0.0.1", "--port", String(API_PORT)],
  {
    cwd: root,
    env: {
      ...process.env,
      MARKETSTUDIO_ENV: "test",
      MARKETSTUDIO_V3_SQLITE: db,
      MARKETSTUDIO_V3_IDENTITIES: identities,
      MARKETSTUDIO_V3_API_PORT: String(API_PORT),
    },
    stdio: "ignore",
  },
);

const web = spawn(
  "docker",
  [
    "run",
    "--rm",
    "--name",
    "ms-creative-ux-b2",
    "--network",
    "host",
    "-u",
    `${process.getuid()}:${process.getgid()}`,
    "-e",
    "MARKETSTUDIO_ENV=test",
    "-e",
    `NEXT_DIST_DIR=${nextDistDir}`,
    "-e",
    `MARKETSTUDIO_V3_API_PORT=${API_PORT}`,
    "-v",
    `${join(root, "web")}:/app`,
    "-v",
    `${nodeModules}:/app/node_modules:ro`,
    "-w",
    "/app",
    "node:24-alpine",
    "node",
    "node_modules/next/dist/bin/next",
    "start",
    "--hostname",
    "127.0.0.1",
    "--port",
    String(WEB_PORT),
  ],
  { stdio: "ignore" },
);

async function waitUp(url) {
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(url);
      if (r.status < 500) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Timeout waiting for ${url}`);
}

const overflowIssues = [];
const pageErrors = [];

async function checkShot(page, name, width) {
  await page.waitForTimeout(250);
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  if (sw > width) overflowIssues.push({ name, width, scrollWidth: sw });
  await page.screenshot({ path: join(outDir, name), fullPage: true });
}

try {
  await waitUp(`${origin}/login`);
  await waitUp(`http://127.0.0.1:${API_PORT}/health`);

  const browser = await chromium.launch({ executablePath: "/usr/bin/chromium", headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await context.newPage();
  page.on("pageerror", (e) => pageErrors.push(e.message));

  // 1. Landing Page brand color (#2563EB) + mobile topbar spacing (375px)
  await page.goto(`${origin}/`);
  await page.getByRole("heading", { level: 1 }).waitFor({ state: "visible" });
  const primaryBg = await page.locator(".lp-btn-primary").first().evaluate((el) => getComputedStyle(el).backgroundColor);
  if (primaryBg !== "rgb(37, 99, 235)") {
    throw new Error(`Expected landing .lp-btn-primary background rgb(37, 99, 235), got ${primaryBg}`);
  }
  await checkShot(page, "landing-v2-1440.png", 1440);

  await page.setViewportSize({ width: 375, height: 844 });
  const startFreeBtn = page.getByRole("link", { name: "Mulai Gratis" });
  const startFreeBox = await startFreeBtn.boundingBox();
  if (!startFreeBox || startFreeBox.x + startFreeBox.width > 360) {
    throw new Error(`Mobile landing topbar CTA too tight or clipped: ${JSON.stringify(startFreeBox)}`);
  }
  await checkShot(page, "landing-v2-375.png", 375);

  // 2. Register & Business Ringkasan Usaha (1440)
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${origin}/register`);
  await page.getByLabel("Nama Lengkap").fill("Rina Kusuma");
  await page.getByLabel("Alamat Email", { exact: true }).fill("rina.b2@baksosehat.id");
  await page.getByLabel("Kata Sandi", { exact: true }).fill("SandiKuat123!");
  await page.getByLabel("Nama Usaha").fill("Warung Bakso Sehat");
  await page.getByRole("button", { name: "Selanjutnya" }).click();
  await page.getByRole("radio", { name: /Warung Makan & Kafe/ }).click();
  await page.getByRole("button", { name: "Selanjutnya" }).click();
  await page.getByRole("button", { name: "Buat Akun", exact: true }).click();
  await page.getByRole("button", { name: "Verifikasi & Lanjutkan" }).waitFor({ state: "visible", timeout: 15000 });
  await page.getByRole("button", { name: "Verifikasi & Lanjutkan" }).click();
  await page.getByRole("heading", { name: "Ringkasan Usaha" }).waitFor({ state: "visible" });

  const skipTour = page.getByRole("button", { name: "Lewati", exact: true });
  if (await skipTour.isVisible().catch(() => false)) {
    await skipTour.click();
    await skipTour.waitFor({ state: "detached" });
  }
  await checkShot(page, "business-ringkasan-1440.png", 1440);

  // 3. U03 Deterministic Error & Retry on Creative Studio
  let failDraftsOnce = true;
  const routePattern = "**/creative-drafts";
  await page.route(routePattern, async (route) => {
    if (failDraftsOnce && route.request().method() === "GET") {
      failDraftsOnce = false;
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ detail: "Layanan sementara sibuk" }),
      });
      return;
    }
    await route.continue();
  });

  const nav = page.getByLabel("Navigasi utama");
  await nav.getByRole("button", { name: "Desain & Promosi", exact: true }).click();
  const alertBox = page.getByRole("alert").filter({ hasText: "Coba lagi" });
  await alertBox.waitFor({ state: "visible", timeout: 10000 });
  await checkShot(page, "creative-error-retry-1440.png", 1440);

  await page.unroute(routePattern);
  await alertBox.getByRole("button", { name: "Coba lagi" }).click();
  await page.getByText("Belum ada draft poster tersimpan.").waitFor({ state: "visible", timeout: 10000 });

  // 4. U07 Mobile Poster Creation & Export (375px)
  await page.setViewportSize({ width: 375, height: 844 });
  await page.getByLabel("Judul Draft").fill("Promo Mobile U07");
  await page.getByLabel("Headline Poster").fill("Diskon Akhir Pekan");
  await page.getByLabel("Aset Visual").selectOption("asset_bakso_bowl_v1");
  await page.getByRole("button", { name: "Selanjutnya" }).click();
  await page.getByRole("button", { name: "Simpan Draft Poster" }).click();
  await page.getByRole("button", { name: "Pratinjau SVG" }).first().waitFor({ state: "visible", timeout: 15000 });
  await page.getByRole("button", { name: "Pratinjau SVG" }).first().click();
  await page.getByAltText("Pratinjau poster draft").waitFor({ state: "visible", timeout: 15000 });

  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 15000 }),
    page.getByRole("button", { name: "Unduh SVG" }).click(),
  ]);
  const downloadedFilename = download.suggestedFilename();
  await checkShot(page, "creative-mobile-u07-375.png", 375);

  // 5. U06 Accessibility & Reduced Motion
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const h1Count = await page.locator("h1").count();
  if (h1Count < 1) throw new Error("Expected at least 1 h1 heading on Creative Studio");

  const focusableVisited = new Set();
  for (let i = 0; i < 16; i += 1) {
    await page.keyboard.press("Tab");
    const sig = await page.evaluate(() => {
      const el = document.activeElement;
      if (!el || el === document.body) return "";
      return `${el.tagName}:${el.getAttribute("aria-label") || el.textContent?.trim().slice(0, 32) || el.id || ""}`;
    });
    if (sig) focusableVisited.add(sig);
  }
  if (focusableVisited.size < 10) {
    throw new Error(`Expected >= 10 distinct Tab stops, got ${focusableVisited.size}`);
  }

  // 6. Read-Only Visual Review of Spreadsheet & Intelligence (1440)
  await nav.getByRole("link", { name: "Spreadsheet", exact: true }).click();
  await page.waitForTimeout(1500);
  await checkShot(page, "spreadsheet-1440.png", 1440);

  await nav.getByRole("button", { name: "Asisten AI", exact: true }).click();
  await page.waitForTimeout(1000);
  await checkShot(page, "intelligence-1440.png", 1440);

  console.log(
    JSON.stringify(
      {
        ok: true,
        primaryBg,
        startFreeBox,
        downloadedFilename,
        tabStopsCount: focusableVisited.size,
        overflowIssues,
        pageErrors,
      },
      null,
      2,
    ),
  );
  await browser.close();
} finally {
  backend.kill("SIGTERM");
  web.kill("SIGTERM");
  try { execFileSync("docker", ["rm", "-f", "ms-creative-ux-b2"], { stdio: "ignore" }); } catch {}
  rmSync(workDir, { recursive: true, force: true });
}
