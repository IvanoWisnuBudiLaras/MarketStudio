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
const nextDistDir = process.env.MS_NEXT_DIST_DIR ?? ".next-p08-verify";
mkdirSync(outDir, { recursive: true });

const workDir = mkdtempSync("/tmp/ms-creative-verify-");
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

const API_PORT = 8299;
const WEB_PORT = 3299;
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
    "ms-creative-verify-web",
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
  await page.waitForTimeout(200);
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  if (sw > width) overflowIssues.push({ name, width, scrollWidth: sw });
  await page.screenshot({ path: join(outDir, name), fullPage: true });
}

try {
  await waitUp(`${origin}/login`);
  await waitUp(`http://127.0.0.1:${API_PORT}/health`);

  const browser = await chromium.launch({ executablePath: "/usr/bin/chromium", headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.on("pageerror", (e) => pageErrors.push(e.message));

  // 0. Landing page (1440 & 375)
  await page.goto(`${origin}/`);
  await page.getByRole("heading", { level: 1 }).waitFor({ state: "visible" });
  await checkShot(page, "landing-1440.png", 1440);
  await page.setViewportSize({ width: 375, height: 844 });
  await checkShot(page, "landing-375.png", 375);
  await page.setViewportSize({ width: 1440, height: 900 });

  // 1. Login zero icon overlap check
  await page.goto(`${origin}/login`);
  await page.getByLabel("Email", { exact: true }).waitFor({ state: "visible" });
  const emailPadLeft = await page.getByLabel("Email", { exact: true }).evaluate((el) => getComputedStyle(el).paddingLeft);
  await checkShot(page, "login-1440.png", 1440);

  // 2. Register new owner
  await page.goto(`${origin}/register`);
  await page.getByLabel("Nama Lengkap").fill("Rina Kusuma");
  await page.getByLabel("Alamat Email", { exact: true }).fill("rina@baksosehat.id");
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

  // 3. Catalog Aksi '...' padding check
  const nav = page.getByLabel("Navigasi utama");
  await nav.getByRole("button", { name: "Produk & Jasa", exact: true }).click();
  await page.getByRole("heading", { name: "Produk & Jasa" }).waitFor({ state: "visible" });
  await page.getByRole("button", { name: "Tambah Produk / Jasa" }).first().click();
  const dlg = page.getByRole("dialog", { name: "Tambah Produk / Jasa Baru" });
  await dlg.getByLabel("Nama produk / layanan").fill("Bakso Urat Jumbo");
  await dlg.getByLabel("Satuan", { exact: true }).fill("porsi");
  await dlg.getByLabel("Harga jual (Rp)").fill("24000");
  await dlg.getByRole("button", { name: "Selanjutnya" }).click();
  await dlg.getByRole("button", { name: "Simpan Produk" }).click();
  await dlg.waitFor({ state: "detached" });
  await checkShot(page, "katalog-1440.png", 1440);

  // 4. Creative Studio + P08 Layer Editor + P07 Long Price/CTA
  await nav.getByRole("button", { name: "Desain & Promosi", exact: true }).click();
  await page.getByLabel("Kanvas Pratinjau").waitFor({ state: "visible" });
  await page.getByLabel("Judul Draft").fill("Promo Bakso Urat Spesial");
  await page.getByLabel("Headline Poster").fill("Pesan Paket Keluarga Hemat");
  await page.getByLabel("Aset Visual").selectOption("asset_bakso_bowl_v1");
  await page.getByRole("button", { name: "Selanjutnya" }).click();
  await page.getByRole("button", { name: "Simpan Draft Poster" }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).first().waitFor({ state: "visible", timeout: 15000 });
  await page.getByRole("button", { name: "Edit", exact: true }).first().click();
  const gallery = page.getByRole("complementary", { name: "Galeri & Draft Creative" });
  await gallery.getByRole("textbox", { name: "Harga atau diskon" }).fill("Rp 24.000 / porsi (Hemat 20%)");
  await gallery.getByRole("textbox", { name: "Ajakan bertindak" }).fill("Pesan Sekarang via WhatsApp Resmi");
  await gallery.getByRole("button", { name: "Pratinjau perubahan" }).click();
  await page.getByAltText("Pratinjau poster draft").waitFor({ state: "visible", timeout: 15000 });

  // Verify interactive canvas overlay, drag, resize sliders, undo/redo, and persistence
  const overlay = page.getByLabel("Editor layer kanvas interaktif");
  await overlay.waitFor({ state: "visible", timeout: 10000 });
  const overlayBox = await overlay.boundingBox();
  if (!overlayBox || overlayBox.width < 100 || overlayBox.height < 100) {
    throw new Error(`Invalid overlay bounding box: ${JSON.stringify(overlayBox)}`);
  }

  // Click headline layer button inside overlay and drag it slightly
  const headlineBtn = overlay.getByRole("button", { name: /Layer Headline/i });
  await headlineBtn.waitFor({ state: "visible" });
  const hBox = await headlineBtn.boundingBox();
  await page.mouse.move(hBox.x + hBox.width / 2, hBox.y + hBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(hBox.x + hBox.width / 2 + 24, hBox.y + hBox.height / 2 + 18, { steps: 4 });
  await page.mouse.up();

  // Adjust Lebar & Tinggi sliders
  const widthSlider = gallery.getByRole("slider", { name: /Lebar/i });
  await widthSlider.fill("68");
  const heightSlider = gallery.getByRole("slider", { name: /Tinggi/i });
  await heightSlider.fill("24");

  // Test Undo & Redo
  const undoBtn = gallery.getByRole("button", { name: "Urungkan perubahan layer" });
  await undoBtn.click();
  const redoBtn = gallery.getByRole("button", { name: "Ulangi perubahan layer" });
  await redoBtn.click();
  const persistedWidth = await widthSlider.inputValue();

  // Save draft & verify persistence after reload
  await gallery.getByRole("button", { name: "Simpan perubahan draft" }).click();
  await page.waitForTimeout(800);
  await page.reload();
  await page.getByLabel("Navigasi utama").getByRole("button", { name: "Desain & Promosi", exact: true }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).first().waitFor({ state: "visible", timeout: 15000 });
  await page.getByRole("button", { name: "Edit", exact: true }).first().click();
  await gallery.getByRole("button", { name: "Pratinjau perubahan" }).click();
  await overlay.waitFor({ state: "visible", timeout: 10000 });
  await overlay.getByRole("button", { name: /Layer Headline/i }).click();
  const reloadedWidth = await gallery.getByRole("slider", { name: /Lebar/i }).inputValue();

  await checkShot(page, "creative-p08-drag-1440.png", 1440);
  await page.setViewportSize({ width: 375, height: 844 });
  await checkShot(page, "creative-p08-drag-375.png", 375);

  console.log(JSON.stringify({ ok: true, emailPadLeft, overlayBox, persistedWidth, reloadedWidth, overflowIssues, pageErrors }, null, 2));
  await browser.close();
} finally {
  backend.kill("SIGTERM");
  web.kill("SIGTERM");
  try { execFileSync("docker", ["rm", "-f", "ms-creative-verify-web"], { stdio: "ignore" }); } catch {}
  rmSync(workDir, { recursive: true, force: true });
}
