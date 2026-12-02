import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";

const root = resolve(process.cwd(), "..");
const python = process.env.MARKETSTUDIO_TEST_PYTHON ?? join(root, ".venv/bin/python");
const sql = (db: string, statement: string) => execFileSync(python, [
  "-c", "import sqlite3,sys; conn=sqlite3.connect(sys.argv[1]); print(conn.execute(sys.argv[2]).fetchall()); conn.commit()", db, statement,
], { encoding: "utf8" }).trim();

function freePort() {
  return new Promise<number>((resolve, reject) => {
    const socket = createServer().once("error", reject).listen(0, "127.0.0.1", () => {
      const address = socket.address();
      if (!address || typeof address === "string") throw new Error("Missing test port");
      socket.close(error => error ? reject(error) : resolve(address.port));
    });
  });
}

async function stop(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>(resolve => {
    child.once("exit", () => resolve());
    child.kill("SIGTERM");
  });
}

async function login(page: Page, actor: string, secret: string) {
  const devLoginLink = page.getByRole("button", { name: "Masuk dengan identitas pengembang →" });
  await devLoginLink.waitFor({ state: "visible" });
  await devLoginLink.click();
  await page.getByLabel("Identitas").fill(actor);
  await page.getByLabel("Kode akses").fill(secret);
  await page.getByRole("button", { name: "Masuk", exact: true }).click();
  await expect(page.getByRole("button", { name: "Keluar" })).toBeVisible();
}

test("schema-only business journey, replay, rollback, restart and tenant isolation", async ({ page, browser }, testInfo) => {
  const dir = mkdtempSync(join(tmpdir(), "ms-browser-"));
  const db = join(dir, "business.sqlite3");
  const identities = join(dir, "identities.json");
  const owner = randomBytes(32).toString("hex");
  const outsider = randomBytes(32).toString("hex");
  writeFileSync(identities, JSON.stringify({ "owner-test": owner, "outsider-test": outsider }), { mode: 0o600 });

  const webPort = await freePort();
  const apiPort = await freePort();
  const env = {
    ...process.env, MARKETSTUDIO_ENV: "test", MARKETSTUDIO_V3_SQLITE: db,
    MARKETSTUDIO_V3_IDENTITIES: identities, MARKETSTUDIO_V3_API_PORT: String(apiPort),
  };
  const origin = `http://127.0.0.1:${webPort}`;
  const upstream = `http://127.0.0.1:${apiPort}`;
  let backend: ChildProcess;
  const errors: string[] = [];
  const startBackend = async () => {
    backend = spawn(python, ["-m", "uvicorn", "app.v3:app", "--host", "127.0.0.1", "--port", String(apiPort)], {
      cwd: root, env, stdio: ["ignore", "inherit", "inherit"],
    });
    await expect.poll(async () => (await fetch(`${upstream}/health`).catch(() => undefined))?.status).toBe(200);
  };
  const web = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(webPort)], {
    env, stdio: "inherit",
  });

  try {
    await startBackend();
    for (const table of ["workspaces", "offerings", "purchases", "sales", "sessions"]) {
      expect(sql(db, `SELECT COUNT(*) FROM ${table}`)).toBe("[(0,)]");
    }
    await expect.poll(async () => (await fetch(origin).catch(() => undefined))?.status).toBe(200);
    page.on("pageerror", error => errors.push(error.message));
    await page.goto(origin);
    await login(page, "owner-test", owner);

    await expect(page.getByRole("heading", { name: "Ruang kerja", exact: true })).toBeVisible();
    await page.getByLabel("Nama usaha").fill("Warung Padi");
    await page.getByRole("button", { name: "Buat ruang kerja" }).click();
    await expect(page.getByText("Warung Padi").first()).toBeVisible();

    const worksheetCanvas = page.getByLabel("Editor lembar kerja").locator("canvas:visible").first();
    const openWorksheet = async () => {
      await page.getByRole("link", { name: "Lembar kerja", exact: true }).click();
      await expect(page).toHaveURL(`${origin}/worksheet`);
      await expect(page.getByRole("button", { name: "Simpan lembar kerja" })).toBeVisible();
      await expect(worksheetCanvas).toBeVisible();
    };
    await openWorksheet();
    await expect(page.getByLabel("Referensi laporan")).toHaveText(/Omzet Rp\s?0 ·/);
    expect(sql(db, "SELECT COUNT(*) FROM v3_worksheets")).toBe("[(0,)]");

    const openBusiness = async () => {
      await page.getByRole("link", { name: "Business Studio", exact: true }).click();
      await expect(page).toHaveURL(`${origin}/`);
    };
    await openBusiness();

    // 1. Tambah produk via Tindakan Cepat modal
    await page.getByRole("button", { name: "Tambah Produk", exact: true }).click();
    const offDialog = page.getByRole("dialog", { name: "Tambah Produk / Jasa" });
    await offDialog.getByLabel("Nama produk / jasa").fill("Beras medium");
    await offDialog.getByLabel("Satuan", { exact: true }).fill("kg");
    await offDialog.getByLabel("Harga jual per satuan (Rp)").fill("14500");
    await offDialog.getByRole("button", { name: "Simpan Produk / Jasa" }).click();
    await expect(offDialog).toBeHidden();

    // 2. Catat pembelian tunai dengan tanggal kedaluwarsa FEFO
    await page.getByRole("button", { name: "Catat Pembelian", exact: true }).click();
    const purDialog = page.getByRole("dialog", { name: "Catat Pembelian Tunai" });
    await purDialog.getByLabel(/Jumlah/).fill("10");
    await purDialog.getByLabel("Total biaya pembelian (Rp)").fill("120000");
    await purDialog.getByLabel(/Tanggal kedaluwarsa/).fill("2026-12-30");
    await purDialog.getByRole("button", { name: "Catat Pembelian", exact: true }).click();
    await expect(purDialog).toBeHidden();

    // 3. Catat penjualan: invalid qty=0 rejected in browser/API, trigger rollback, and idempotency replay
    await page.getByLabel("Tindakan Cepat").getByRole("button", { name: "Catat Penjualan", exact: true }).click();
    const saleDialog = page.getByRole("dialog", { name: "Catat Penjualan Tunai" });
    await saleDialog.getByLabel("Jumlah").fill("0");
    await saleDialog.getByLabel("Total harga (Rp)").fill("29000");
    await saleDialog.getByRole("button", { name: "Catat Penjualan", exact: true }).evaluate((el: HTMLButtonElement) => el.form!.requestSubmit(el));
    await expect(saleDialog.getByRole("alert")).toContainText(/harus > 0|lebih besar dari 0|tidak valid/);
    expect(sql(db, "SELECT COUNT(*) FROM sales")).toBe("[(0,)]");

    await saleDialog.getByLabel("Jumlah").fill("2");
    await saleDialog.getByLabel("Total harga (Rp)").fill("29000");
    sql(db, "CREATE TRIGGER reject_test_sale BEFORE INSERT ON cash_movements WHEN NEW.direction = 'in' BEGIN SELECT RAISE(ABORT,'rollback-test'); END");
    const saleBtn = saleDialog.getByRole("button", { name: "Catat Penjualan", exact: true });
    await saleBtn.click();
    await expect(saleDialog.getByRole("alert")).toContainText("Operasi gagal");
    expect(sql(db, "SELECT COUNT(*) FROM sales")).toBe("[(0,)]");
    expect(sql(db, "SELECT COUNT(*) FROM stock_movements")).toBe("[(1,)]");
    expect(sql(db, "SELECT COUNT(*) FROM cash_movements")).toBe("[(1,)]");
    sql(db, "DROP TRIGGER reject_test_sale");

    const keys: (string | undefined)[] = [];
    await page.route("**/sales", async route => {
      if (route.request().method() !== "POST") return route.continue();
      keys.push(route.request().headers()["idempotency-key"]);
      if (keys.length === 1) {
        expect((await route.fetch()).status()).toBe(201);
        await route.abort();
      } else {
        await route.continue();
      }
    });
    await saleBtn.evaluate((element: HTMLButtonElement) => {
      element.form!.requestSubmit(element);
      element.form!.requestSubmit(element);
    });
    await expect(saleDialog.getByRole("alert")).toContainText("Koneksi terputus");
    await saleBtn.click();
    await expect(saleDialog).toBeHidden();
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBeTruthy();
    expect(keys[0]).toBe(keys[1]);
    await page.unroute("**/sales");

    expect(sql(db, "SELECT total_revenue_idr,total_cogs_idr FROM sales")).toBe("[(29000, 24000)]");
    expect(sql(db, "SELECT amount_idr FROM cash_movements ORDER BY direction")).toBe("[(29000,), (120000,)]");

    // 4. Verify Bento Ringkasan + AI Business Review + Screenshot
    await expect(page.getByText("Beras medium").first()).toBeVisible();
    const aiPanel = page.getByLabel("AI Business Review");
    await aiPanel.getByRole("button", { name: "Jalankan AI Review" }).click();
    await expect(aiPanel.getByLabel("Hasil AI Business Review")).toBeVisible();
    await expect(aiPanel.getByText(/Omzet Rp\s?29[,.]000/)).toBeVisible();
    await page.screenshot({ path: "/tmp/ms-bento-1440.png", fullPage: true });

    // 5. Verify Keuangan submenu authoritative values & Persediaan FEFO
    const values = async () => {
      await page.getByRole("button", { name: "Keuangan", exact: true }).click();
      for (const [label, value] of [
        ["Omzet", /Rp\s?29\.000/], ["HPP", /Rp\s?24\.000/], ["Laba kotor", /Rp\s?5\.000/],
        ["Margin kotor", /17,24\s?%/], ["Arus kas bersih", /-\s?Rp\s?91\.000/],
        ["Nilai stok akhir", /Rp\s?96\.000/], ["Kas masuk", /Rp\s?29\.000/], ["Kas keluar", /Rp\s?120\.000/],
      ] as const) {
        await expect(page.locator(".metric-box").filter({ hasText: label }).locator("dd")).toHaveText(value);
      }
      await page.getByRole("button", { name: "Persediaan", exact: true }).click();
      await expect(page.getByText("2026-12-30").first()).toBeVisible();
      await page.getByRole("button", { name: "Ringkasan", exact: true }).click();
    };
    await values();

    // 6. Test Glossary, Theme Presets & Light/Dark mode
    await page.getByRole("button", { name: "Bantuan", exact: true }).click();
    await expect(page.getByRole("dialog", { name: /Glosarium/ })).toBeVisible();
    await page.keyboard.press("Escape");

    await page.getByRole("button", { name: "Pengaturan", exact: true }).click();
    const settingsDialog = page.getByRole("dialog", { name: /Pengaturan/ });
    await settingsDialog.getByRole("button", { name: /Warm Monochrome/ }).click();
    await settingsDialog.getByRole("button", { name: /Gelap \(Dark\)/ }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme-preset", "warm-monochrome");
    await expect(page.locator("html")).toHaveAttribute("data-theme-mode", "dark");
    await page.screenshot({ path: "/tmp/ms-bento-dark-1440.png", fullPage: true });
    await settingsDialog.getByRole("button", { name: /Ocean Teal/ }).click();
    await settingsDialog.getByRole("button", { name: /Terang \(Light\)/ }).click();
    await page.keyboard.press("Escape");

    // 7. Univer Worksheet persistence & ledger immutability
    const ledger = () => ["sales", "purchases", "cash_movements", "stock_movements"]
      .map(table => sql(db, `SELECT * FROM ${table} ORDER BY rowid`));
    const before = ledger();
    const reference = /Omzet Rp\s?29\.000 · \d{4}-\d{2}-\d{2} \(Asia\/Jakarta\) · Laporan harian/;
    await openWorksheet();
    await expect(page.getByLabel("Referensi laporan")).toHaveText(reference);
    await worksheetCanvas.dblclick({ position: { x: 64, y: 30 } });
    await page.keyboard.insertText("Target stok 12 kg");
    await page.getByRole("button", { name: "Simpan lembar kerja" }).click();
    await expect(page.getByText("Lembar kerja tersimpan.")).toBeVisible();
    expect(sql(db, "SELECT cells_json FROM v3_worksheets")).toContain("Target stok 12 kg");
    expect(ledger()).toEqual(before);

    // 8. Restart persistence & workspace selector
    await openBusiness();
    await page.getByRole("button", { name: "Keluar" }).click();
    await stop(backend!);
    await startBackend();
    await login(page, "owner-test", owner);
    await values();

    // 9. Sidebar collapse & Astryx card radius
    await expect(page.locator(".astryx-card.business-panel").first()).toHaveCSS("border-radius", "14px");
    await page.getByRole("button", { name: "Ringkas sidebar" }).click();
    await expect(page.getByRole("button", { name: "Perluas sidebar" })).toHaveAttribute("aria-expanded", "false");
    await page.getByRole("button", { name: "Perluas sidebar" }).click();

    // 10. Responsive viewports 1440, 1024, 768, 390
    for (const width of [1440, 1024, 768, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(page.getByText(/Rp\s?29\.000/).first()).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await page.screenshot({ path: `/tmp/ms-business-${width}.png`, fullPage: true });
      await page.goto(`${origin}/worksheet`);
      if (width >= 1024) {
        await expect(worksheetCanvas).toBeVisible();
      } else {
        await expect(page.getByText(/lebar minimal 1024 piksel/)).toBeVisible();
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      if (width >= 1024) await openBusiness();
      else await page.getByRole("link", { name: "Kembali ke Business Studio" }).click();
    }

    // 11. Tenant isolation across all new & existing endpoints
    const selector = page.getByRole("combobox", { name: "Ruang kerja", exact: true });
    const workspace = await selector.inputValue();
    const other = await browser.newPage();
    try {
      await other.goto(origin);
      await login(other, "outsider-test", outsider);
      await expect(other.getByRole("button", { name: "Buat ruang kerja" })).toBeVisible();
      const result = await other.evaluate(async id => {
        const { token } = JSON.parse(sessionStorage.getItem("marketstudio.session")!);
        const headers = { Authorization: `Bearer ${token}` };
        const checks = await Promise.all([
          fetch(`/api/workspaces/${id}/reports/daily`, { headers }),
          fetch(`/api/workspaces/${id}/reports/range`, { headers }),
          fetch(`/api/workspaces/${id}/profile`, { headers }),
          fetch(`/api/workspaces/${id}/inventory/batches`, { headers }),
          fetch(`/api/workspaces/${id}/purchases`, { headers }),
          fetch(`/api/workspaces/${id}/sales`, { headers }),
          fetch(`/api/workspaces/${id}/sales`, { method: "POST", headers, body: "{}" }),
          fetch(`/api/workspaces/${id}/simulations`, { method: "POST", headers, body: "{}" }),
          fetch("/api/workspaces/demo", { method: "POST", headers, body: "{}" }),
        ]);
        return checks.map(r => r.status);
      }, workspace);
      expect(result).toEqual([404, 404, 404, 404, 404, 404, 404, 404, 404]);
    } finally {
      await other.close();
    }
    expect(errors).toEqual([]);
  } finally {
    if (backend!) await stop(backend);
    await stop(web);
    rmSync(dir, { recursive: true, force: true });
  }
});
