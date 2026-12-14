import { accountSwitcher, activeWorkspaceId, businessNavigation, createWorkspace, selectWorkspace, signOut } from "./dashboard-ui";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import readXlsxFile from "read-excel-file/node";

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
  await page.getByRole("textbox", { name: "Identitas", exact: true }).fill(actor);
  await page.getByLabel("Kode akses").fill(secret);
  await page.getByRole("button", { name: "Masuk", exact: true }).click();
  await expect(page.getByRole("button", { name: "Akun dan pengalih usaha" })).toBeVisible();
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
    await page.goto(`${origin}/app`);
    await login(page, "owner-test", owner);
    await expect(page.getByRole("heading", { name: "Ruang kerja", exact: true })).toBeVisible();
    await page.screenshot({ path: testInfo.outputPath("business-empty-1440.png"), fullPage: true });
    await page.getByLabel("Nama usaha").fill("Warung Padi");
    await page.getByRole("button", { name: "Buat ruang kerja" }).click();
    await expect(page.getByRole("heading", { name: "Ringkasan Usaha" })).toBeVisible();
    await expect(accountSwitcher(page)).toContainText(
      "Warung Padi",
    );
    const worksheetCanvas = page.getByLabel("Editor lembar kerja").locator('canvas[id^="univer-sheet-main-canvas_"]').first();
    const openWorksheet = async () => {
      await page.getByRole("link", { name: "Spreadsheet", exact: true }).click();
      await expect(page).toHaveURL(`${origin}/worksheet`);
      await expect(page.getByRole("button", { name: "Simpan lembar kerja" })).toBeVisible();
      await expect(worksheetCanvas).toBeVisible();
    };
    await openWorksheet();
    await expect(page.getByLabel("Referensi laporan")).toHaveText(/Omzet Rp\s?0 ·/);
    expect(sql(db, "SELECT COUNT(*) FROM v3_workbooks")).toBe("[(0,)]");
    expect(sql(db, "SELECT COUNT(*) FROM v3_worksheets")).toBe("[(0,)]");
    const openBusiness = async () => {
      await page.getByRole("link", { name: /MarketStudio/ }).last().click();
      await expect(page).toHaveURL(`${origin}/app`);
    };
    await openBusiness();
    const bizSub = businessNavigation(page);
    await bizSub.getByRole("button", { name: "Produk & Jasa" }).click();
    await page.getByRole("button", { name: "Tambah Produk / Jasa", exact: true }).first().click();
    const productDialog = page.getByRole("dialog", { name: "Tambah Produk / Jasa Baru" });
    await productDialog.getByLabel("Nama produk / layanan").fill("Beras medium");
    await productDialog.getByLabel("Satuan", { exact: true }).fill("kg");
    await productDialog.getByLabel("Harga jual (Rp)", { exact: true }).fill("14500");
    await productDialog.getByRole("button", { name: "Selanjutnya", exact: true }).click();
    await productDialog.getByRole("button", { name: "Simpan Produk", exact: true }).click();
    await expect(productDialog).toHaveCount(0);
    await page.getByRole("button", { name: "Ekspor", exact: true }).first().click();
    const xlsxExport = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: "Ekspor Excel (.xlsx)" }).click();
    const exported = await xlsxExport;
    expect(exported.suggestedFilename()).toBe("katalog-produk-jasa.xlsx");
    const bytes = readFileSync((await exported.path())!);
    expect(bytes.subarray(0, 2).toString()).toBe("PK");
    const sheets = await readXlsxFile(bytes);
    expect(sheets[0].data[0]).toEqual(["Nama", "Tipe", "Satuan", "Harga Jual (Rp)", "Biaya Jasa (Rp)", "Deskripsi"]);
    expect(sheets[0].data[1]).toEqual(["Beras medium", "Barang", "kg", 14500, 0, null]);

    await expect(page.getByText("Beras medium").first()).toBeVisible();

    await bizSub.getByRole("button", { name: "Pembelian" }).click();
    await page.getByRole("button", { name: /^Catat Pembelian/ }).first().click();
    const purchase = page.getByRole("dialog", { name: /^Catat Pembelian/ });
    await purchase.getByLabel("Jumlah").fill("10");
    await purchase.getByLabel("Total biaya (Rp)").fill("120000");
    await purchase.getByRole("button", { name: "Catat pembelian" }).click();
    await expect(purchase).toHaveCount(0);
    await bizSub.getByRole("button", { name: "Produk & Jasa" }).click();
    await expect(page.getByRole("row", { name: /Beras medium/ }).getByRole("cell", { name: "Rp 12.000", exact: true })).toBeVisible();

    await bizSub.getByRole("button", { name: "Penjualan" }).click();
    await page.getByRole("button", { name: /^Catat Penjualan/ }).first().click();
    const sale = page.getByRole("dialog", { name: "Catat Penjualan Tunai" });
    await sale.getByLabel("Jumlah").fill("0");
    await sale.getByLabel("Total penjualan (Rp)").fill("29000");
    await sale.getByRole("button", { name: "Catat penjualan" }).click();
    await expect(sale.getByRole("alert")).toContainText("Data penjualan tidak valid");
    await expect(sale.getByLabel("Total penjualan (Rp)")).toHaveValue("29000");
    expect(sql(db, "SELECT COUNT(*) FROM sales")).toBe("[(0,)]");

    await sale.getByLabel("Jumlah").fill("2");
    sql(db, "CREATE TRIGGER reject_test_sale BEFORE INSERT ON cash_movements WHEN NEW.direction = 'in' BEGIN SELECT RAISE(ABORT,'rollback-test'); END");
    const button = sale.getByRole("button", { name: "Catat penjualan" });
    await button.click();
    await expect(sale.getByRole("alert")).toContainText("Operasi gagal");
    expect(sql(db, "SELECT COUNT(*) FROM sales")).toBe("[(0,)]");
    expect(sql(db, "SELECT COUNT(*) FROM stock_movements")).toBe("[(1,)]");
    expect(sql(db, "SELECT COUNT(*) FROM cash_movements")).toBe("[(1,)]");
    sql(db, "DROP TRIGGER reject_test_sale");

    const keys: (string | undefined)[] = [];
    await page.route("**/sales", async route => {
      keys.push(route.request().headers()["idempotency-key"]);
      if (keys.length === 1) {
        expect((await route.fetch()).status()).toBe(201);
        await route.abort();
      } else {
        await route.continue();
      }
    });
    await button.evaluate((element: HTMLButtonElement) => {
      element.form!.requestSubmit(element);
      element.form!.requestSubmit(element);
    });
    await expect(sale.getByRole("alert")).toContainText("Koneksi terputus");
    await expect(sale.getByLabel("Jumlah")).toHaveValue("2");
    await button.click();
    await expect(sale).toHaveCount(0);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBeTruthy();
    expect(keys[0]).toBe(keys[1]);

    const values = async () => {
      const ringkasanBtn = bizSub.getByRole("button", { name: "Ringkasan" });
      if ((await ringkasanBtn.getAttribute("aria-current")) !== "page") {
        await ringkasanBtn.click();
      }
      for (const [label, value] of [
        ["Omzet", /Rp\s?29\.000/],
        ["HPP", /Rp\s?24\.000/],
        ["Laba Kotor", /Rp\s?5\.000/],
        ["Arus Kas Bersih", /-\s?Rp\s?91\.000/],
      ] as const) {
        await expect(page.locator(".kpi-card").filter({ has: page.getByText(label, { exact: true }) })).toContainText(value);
      }
      await expect(page.getByText(/Margin 17,24\s?%/)).toBeVisible();
      await expect(page.getByText(/Kas masuk Rp\s?29\.000/)).toBeVisible();
      await expect(page.getByRole("region", { name: "Transaksi terbaru" })).toContainText(/Rp\s?120\.000/);
      expect(sql(db, "SELECT qty_on_hand, total_value_idr FROM inventory_pools")).toBe("[('8', 96000)]");
    };
    await values();
    expect(sql(db, "SELECT total_revenue_idr,total_cogs_idr FROM sales")).toBe("[(29000, 24000)]");
    expect(sql(db, "SELECT amount_idr FROM cash_movements ORDER BY direction")).toBe("[(29000,), (120000,)]");

    await businessNavigation(page).getByRole("button", { name: "Asisten AI", exact: true }).click();
    await page.getByRole("button", { name: "Canvas Analisis", exact: true }).click();
    const aiReviewPanel = page.getByRole("heading", { name: "AI Business Review" }).locator("..");
    await expect(aiReviewPanel.getByRole("button", { name: "Jalankan AI Review" })).toBeVisible();
    await aiReviewPanel.getByRole("button", { name: "Jalankan AI Review" }).click();
    await expect(aiReviewPanel.getByLabel("Hasil AI Business Review")).toBeVisible();
    await expect(aiReviewPanel.getByText("Ringkasan Analisis")).toBeVisible();
    await expect(aiReviewPanel.getByText(/Omzet Rp\s?29[,.]000/)).toBeVisible();
    await expect(aiReviewPanel.getByText(/Fallback Deterministik|AI Terhubung/)).toBeVisible();
    await expect(aiReviewPanel.getByText(/read-only dan tidak mengubah transaksi/)).toBeVisible();
    const aiScreenshot = testInfo.outputPath("business-ai-review-1440.png");
    await page.screenshot({ path: aiScreenshot, fullPage: true });
    await testInfo.attach("Hasil AI Business Review", { path: aiScreenshot, contentType: "image/png" });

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
    expect(sql(db, "SELECT workbook_json FROM v3_workbooks")).toContain("Target stok 12 kg");
    expect(sql(db, "SELECT COUNT(*) FROM v3_worksheets")).toBe("[(0,)]");

    await page.reload();
    await expect(page).toHaveURL(`${origin}/worksheet`);
    await expect(page.getByLabel("Referensi laporan")).toHaveText(reference);
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await worksheetCanvas.click({ position: { x: 64, y: 30 } });
    await page.keyboard.press("Control+c");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("Target stok 12 kg");
    const worksheetScreenshot = testInfo.outputPath("univer-worksheet.png");
    await page.screenshot({ path: worksheetScreenshot, fullPage: true });
    await testInfo.attach("Lembar kerja Univer", { path: worksheetScreenshot, contentType: "image/png" });
    expect(ledger()).toEqual(before);
    const workspace = await activeWorkspaceId(page);
    await openBusiness();
    const second = await createWorkspace(page, "Warung Sari");
    await businessNavigation(page).getByRole("button", { name: "Ringkasan Usaha", exact: true }).click();
    await expect(accountSwitcher(page)).toContainText("Warung Sari");
    await openWorksheet();
    expect(await activeWorkspaceId(page)).toBe(second);
    await expect(page.getByLabel("Referensi laporan")).toHaveText(/Omzet Rp\s?0 ·/);
    await worksheetCanvas.click({ position: { x: 64, y: 30 } });
    await page.keyboard.press("Control+c");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("");
    await selectWorkspace(page, workspace);
    await expect(page.getByLabel("Referensi laporan")).toHaveText(reference);
    await openBusiness();
    expect(await activeWorkspaceId(page)).toBe(workspace);
    await page.reload();
    await values();
    await signOut(page);
    await stop(backend!);
    await startBackend();
    await login(page, "owner-test", owner);
    await values();
    const overviewLink = businessNavigation(page).getByRole("button", { name: "Ringkasan Usaha", exact: true });
    await overviewLink.focus();
    await expect(overviewLink).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(overviewLink).toHaveAttribute("aria-current", "page");

    for (const width of [1440, 1280, 768, 390]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(overviewLink).toHaveAttribute("aria-current", "page");
      await expect(page.getByRole("link", { name: "Spreadsheet", exact: true })).toHaveCount(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await page.screenshot({ path: testInfo.outputPath(`business-${width}.png`), fullPage: true });
      if (width === 390) {
        for (const label of ["Ringkasan Usaha", "Produk & Jasa", "Pembelian", "Penjualan", "Persediaan", "Keuangan & Laporan"]) {
          await page.getByRole("button", { name: label, exact: true }).first().evaluate((el) => (el as HTMLElement).click());
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
          if (label === "Persediaan" || label === "Keuangan & Laporan") {
            if (label === "Keuangan & Laporan") {
              await page.getByRole("tab", { name: /Buku Besar/ }).click();
            }
            const tableWrap = page.locator(".overflow-x-auto").first();
            await expect(tableWrap).toBeVisible();
            const canScroll = await tableWrap.evaluate((el) => {
              if (el.scrollWidth <= el.clientWidth) return true;
              el.scrollLeft = el.scrollWidth;
              return el.scrollLeft > 0;
            });
            expect(canScroll).toBe(true);
            expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
            await page.screenshot({ path: testInfo.outputPath(`business-390-${label.toLowerCase()}.png`), fullPage: true });
          }
        }
        await page.getByRole("button", { name: "Ringkasan Usaha", exact: true }).first().evaluate((el) => (el as HTMLElement).click());
      }
      await page.goto(`${origin}/worksheet`);
      await expect(worksheetCanvas).toBeVisible();
      await expect(page.getByRole("button", { name: "Simpan lembar kerja" })).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await page.screenshot({ path: testInfo.outputPath(`worksheet-${width}.png`), fullPage: true });
      if (width < 1024) await page.getByRole("button", { name: "Buka menu navigasi" }).click();
      await openBusiness();
      await values();
    }

    const other = await browser.newPage();
    try {
      await other.goto(`${origin}/app`);
      await login(other, "outsider-test", outsider);
      await expect(other.getByRole("button", { name: "Buat ruang kerja" })).toBeVisible();
      const result = await other.evaluate(async id => {
        const stored = JSON.parse(sessionStorage.getItem("marketstudio.session")!);
        const headers: Record<string, string> = stored.token ? { Authorization: `Bearer ${stored.token}` } : {};
        const report = await fetch(`/api/workspaces/${id}/reports/daily`, { headers, credentials: "same-origin" });
        const write = await fetch(`/api/workspaces/${id}/sales`, { method: "POST", headers, body: "{}", credentials: "same-origin" });
        const blocked = await fetch("/api/workspaces/demo", { method: "POST", headers, body: "{}", credentials: "same-origin" });
        const worksheet = await fetch(`/api/workspaces/${id}/worksheet`, { headers, credentials: "same-origin" });
        const worksheetSave = await fetch(`/api/workspaces/${id}/worksheet`, {
          method: "PUT", headers, body: JSON.stringify({ cells: {}, revision: 1 }), credentials: "same-origin",
        });
        const aiReview = await fetch(`/api/workspaces/${id}/reports/daily/ai-review`, { method: "POST", headers, body: "{}", credentials: "same-origin" });
        const aiConfig = await fetch(`/api/workspaces/${id}/ai-review/config`, { headers, credentials: "same-origin" });
        return {
          worksheet: worksheet.status, worksheetSave: worksheetSave.status, status: report.status,
          cache: report.headers.get("cache-control"), body: await report.json(), write: write.status,
          blocked: blocked.status, aiReview: aiReview.status, aiConfig: aiConfig.status,
        };
      }, workspace);
      expect(result).toMatchObject({
        status: 404, cache: "no-store", body: { code: "workspace_not_found" }, write: 404, blocked: 404,
        worksheet: 404, worksheetSave: 404, aiReview: 404, aiConfig: 404,
      });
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

test("named workbook navigation, duplication and sheet autosave survive reload", async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), "ms-workbooks-browser-"));
  const db = join(dir, "business.sqlite3");
  const identities = join(dir, "identities.json");
  const owner = randomBytes(32).toString("hex");
  writeFileSync(identities, JSON.stringify({ "owner-test": owner }), { mode: 0o600 });
  const webPort = await freePort();
  const apiPort = await freePort();
  const env = {
    ...process.env, MARKETSTUDIO_ENV: "test", MARKETSTUDIO_V3_SQLITE: db,
    MARKETSTUDIO_V3_IDENTITIES: identities, MARKETSTUDIO_V3_API_PORT: String(apiPort),
  };
  const origin = `http://127.0.0.1:${webPort}`;
  const backend = spawn(python, ["-m", "uvicorn", "app.v3:app", "--host", "127.0.0.1", "--port", String(apiPort)], {
    cwd: root, env, stdio: "inherit",
  });
  const web = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(webPort)], {
    env, stdio: "inherit",
  });
  try {
    await expect.poll(async () => (await fetch(`http://127.0.0.1:${apiPort}/health`).catch(() => undefined))?.status, { timeout: 15000 }).toBe(200);
    await expect.poll(async () => (await fetch(origin).catch(() => undefined))?.status, { timeout: 15000 }).toBe(200);
    await page.goto(`${origin}/app`);
    await login(page, "owner-test", owner);
    await page.getByLabel("Nama usaha").fill("Warung Workbook");
    await page.getByRole("button", { name: "Buat ruang kerja" }).click();
    await expect(accountSwitcher(page)).toContainText("Warung Workbook");
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${origin}/worksheet`);
    await page.getByRole("button", { name: "Tambah workbook", exact: true }).click();
    await page.getByLabel("Nama workbook", { exact: true }).fill("Rencana usaha");
    await page.getByRole("button", { name: "Simpan nama", exact: true }).click();
    const workbookSelect = page.getByRole("combobox", { name: "Workbook", exact: true });
    await expect(workbookSelect.locator("option:checked")).toHaveText(/Rencana usaha/);
    const newWorkbook = await workbookSelect.inputValue();
    await page.getByRole("button", { name: "Ubah nama workbook", exact: true }).click();
    await page.getByLabel("Nama workbook", { exact: true }).fill("Rencana Desember");
    await page.getByRole("button", { name: "Simpan nama", exact: true }).click();
    await expect(workbookSelect.locator("option:checked")).toHaveText(/Rencana Desember/);
    await page.reload();
    await expect(workbookSelect).toHaveValue(newWorkbook);
    await page.getByRole("button", { name: "Tinggi otomatis", exact: true }).click();
    await expect(page.getByText("Tinggi baris disesuaikan dengan isi.")).toBeVisible();
    await page.getByRole("button", { name: "Simpan lembar kerja" }).click();
    await expect(workbookSelect).toBeEnabled();
    await page.getByRole("button", { name: "Duplikat workbook", exact: true }).click();
    await page.getByLabel("Nama workbook", { exact: true }).fill("Rencana salinan");
    await page.getByRole("button", { name: "Simpan nama", exact: true }).click();
    await expect(workbookSelect.locator("option:checked")).toHaveText(/Rencana salinan/);
    const duplicateWorkbook = await workbookSelect.inputValue();
    expect(duplicateWorkbook).not.toEqual(newWorkbook);
    await expect(page.getByRole("button", { name: "Simpan lembar kerja" })).toBeEnabled();
    const autosave = page.waitForResponse((response) =>
      response.request().method() === "PUT" && response.url().includes(`workbook_id=${duplicateWorkbook}`),
      { timeout: 25000 },
    );
    const tabs = page.getByRole("tablist", { name: "Sheet tabs" });
    await page.getByRole("button", { name: "Tambah lembar", exact: true }).click();
    await expect(tabs.getByRole("tab")).toHaveCount(2);
    const newSheet = tabs.getByRole("tab", { selected: true });
    await newSheet.dblclick();
    const editor = newSheet.locator("[contenteditable]:not([contenteditable=false])");
    await editor.fill("Anggaran Desember");
    await editor.press("Enter");
    const renamed = tabs.getByRole("tab", { name: "Anggaran Desember", exact: true });
    await renamed.click({ button: "right" });
    await page.getByRole("button", { name: "Copy", exact: true }).click();
    await expect(tabs.getByRole("tab", { name: /Anggaran Desember/ })).toHaveCount(2);
    await renamed.click();
    expect((await autosave).status()).toBe(200);
    await page.reload();
    await expect(workbookSelect).toHaveValue(duplicateWorkbook);
    await expect(tabs.getByRole("tab", { name: /Anggaran Desember/ })).toHaveCount(2);
    await expect(renamed).toHaveAttribute("aria-selected", "true");
    await workbookSelect.selectOption("default");
    await expect(workbookSelect.locator("option:checked")).toHaveText(/Data Usaha/);
  } finally {
    await stop(backend);
    await stop(web);
    rmSync(dir, { recursive: true, force: true });
  }
});

test("daily report 503 keeps ledger and stock unavailable until a populated report recovers", async ({ page }, testInfo) => {
  const dir = mkdtempSync(join(tmpdir(), "marketstudio-e2e-4f-"));
  const db = join(dir, "business.sqlite3");
  const identities = join(dir, "identities.json");
  const secret = randomBytes(32).toString("hex");
  writeFileSync(identities, JSON.stringify({ "owner-4f": secret }), { mode: 0o600 });
  const apiPort = await freePort();
  const webPort = await freePort();
  const origin = `http://127.0.0.1:${webPort}`;
  const env = {
    ...process.env,
    MARKETSTUDIO_ENV: "test",
    MARKETSTUDIO_V3_SQLITE: db,
    MARKETSTUDIO_V3_IDENTITIES: identities,
    MARKETSTUDIO_V3_API_PORT: String(apiPort),
  };
  let backend: ChildProcess | undefined;
  const web = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(webPort)], {
    env,
    stdio: "inherit",
  });
  try {
    backend = spawn(python, ["-m", "uvicorn", "app.v3:app", "--host", "127.0.0.1", "--port", String(apiPort)], {
      cwd: root,
      env,
      stdio: ["ignore", "inherit", "inherit"],
    });
    await expect.poll(async () => (await fetch(`http://127.0.0.1:${apiPort}/health`).catch(() => null))?.status, {
      timeout: 30_000,
    }).toBe(200);
    await expect.poll(async () => (await fetch(`${origin}/`).catch(() => null))?.status, {
      timeout: 30_000,
    }).toBe(200);

    await page.goto(`${origin}/app`);
    await login(page, "owner-4f", secret);
    await page.getByLabel("Nama usaha").fill("Usaha Uji 4F");
    await page.getByRole("button", { name: "Buat ruang kerja" }).click();
    await expect(page.getByRole("heading", { name: "Ringkasan Usaha" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Akun dan pengalih usaha" })).toContainText("Usaha Uji 4F");

    const workspaces = await page.request.get(`${origin}/api/workspaces`);
    expect(workspaces.ok()).toBeTruthy();
    const workspace = (await workspaces.json()).items[0].workspace_id;
    const base = `${origin}/api/workspaces/${workspace}`;
    const offering = await page.request.post(`${base}/offerings`, {
      headers: { Origin: origin },
      data: { name: "Jasa Uji", offering_type: "service", unit: "sesi", unit_price_idr: 50000 },
    });
    expect(offering.status()).toBe(201);
    const sale = await page.request.post(`${base}/sales`, {
      headers: { Origin: origin },
      data: { lines: [{ offering_id: (await offering.json()).item.offering_id, qty: "1" }] },
    });
    expect(sale.status()).toBe(201);
    await page.getByRole("button", { name: "Muat ulang ringkasan usaha", exact: true }).click();
    await expect(page.locator(".kpi-card").filter({ hasText: "Omzet" })).toContainText("Rp 50.000");
    const profitCard = page.locator(".kpi-card").filter({ hasText: "Laba Kotor" });
    await expect(profitCard).toContainText("Belum dinilai");
    await expect(profitCard.locator("polyline")).toHaveCount(0);

    const reportPattern = "**/reports/daily?date=*";
    await page.route(reportPattern, (route) => route.fulfill({
      status: 503,
      json: { code: "database_unavailable", message: "Laporan harian belum tersedia" },
    }));
    await page.getByRole("button", { name: "Muat ulang ringkasan usaha", exact: true }).click();
    await expect(page.getByRole("button", { name: "Muat ulang data usaha", exact: true })).toBeVisible();

    await page.getByRole("button", { name: "Persediaan", exact: true }).click();
    await page.getByRole("tab", { name: /Mutasi Stok/ }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Laporan harian belum tersedia" })).toBeVisible();
    await expect(page.getByText("Belum ada mutasi stok pada tanggal laporan ini.")).toHaveCount(0);

    await page.getByRole("button", { name: "Keuangan & Laporan", exact: true }).click();
    await page.getByRole("tab", { name: /Buku Besar/ }).click();
    const audit = page.locator("section").filter({ has: page.getByRole("heading", { name: "Jejak Audit Terbaru" }) }).last();
    await expect(audit.getByRole("alert")).toContainText("Laporan harian belum tersedia");
    await expect(page.getByText("Belum ada pergerakan kas pada tanggal ini.")).toHaveCount(0);

    await page.unroute(reportPattern);
    const recovered = page.waitForResponse(reportPattern);
    await audit.getByRole("button", { name: "Coba lagi" }).click();
    expect((await recovered).status()).toBe(200);
    await expect(audit.getByRole("table")).toBeVisible();
    await expect(page.getByText(/Rp\s?50\.000/).first()).toBeVisible();

    await page.getByRole("button", { name: "Persediaan", exact: true }).click();
    await page.getByRole("tab", { name: /Mutasi Stok/ }).click();
    await expect(page.getByText("Belum ada mutasi stok pada tanggal laporan ini.")).toBeVisible();
  } finally {
    if (backend) await stop(backend);
    await stop(web);
    rmSync(dir, { recursive: true, force: true });
    void testInfo;
  }
});

test("daily report retry only reloads the failed request", async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), "marketstudio-e2e-4f-"));
  const db = join(dir, "business.sqlite3");
  const identities = join(dir, "identities.json");
  const secret = randomBytes(32).toString("hex");
  writeFileSync(identities, JSON.stringify({ "owner-4f": secret }), { mode: 0o600 });
  const apiPort = await freePort();
  const webPort = await freePort();
  const origin = `http://127.0.0.1:${webPort}`;
  const env = {
    ...process.env,
    MARKETSTUDIO_ENV: "test",
    MARKETSTUDIO_V3_SQLITE: db,
    MARKETSTUDIO_V3_IDENTITIES: identities,
    MARKETSTUDIO_V3_API_PORT: String(apiPort),
  };
  let backend: ChildProcess | undefined;
  const web = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(webPort)], {
    env,
    stdio: "inherit",
  });
  try {
    backend = spawn(python, ["-m", "uvicorn", "app.v3:app", "--host", "127.0.0.1", "--port", String(apiPort)], {
      cwd: root,
      env,
      stdio: ["ignore", "inherit", "inherit"],
    });
    await expect.poll(async () => (await fetch(`http://127.0.0.1:${apiPort}/health`).catch(() => null))?.status, {
      timeout: 30_000,
    }).toBe(200);
    await expect.poll(async () => (await fetch(`${origin}/`).catch(() => null))?.status, {
      timeout: 30_000,
    }).toBe(200);

    await page.goto(`${origin}/app`);
    await page.getByRole("button", { name: "Masuk dengan identitas pengembang →" }).click();
    await page.getByRole("textbox", { name: "Identitas", exact: true }).fill("owner-4f");
    await page.getByLabel("Kode akses").fill(secret);
    await page.getByRole("button", { name: "Masuk", exact: true }).click();

    const reportPattern = "**/reports/daily?date=*";
    await page.route(reportPattern, (route) => route.fulfill({
      status: 503,
      json: { code: "database_unavailable", message: "Database belum tersedia" },
    }));
    await page.getByLabel("Nama usaha").fill("Usaha Uji 4F");
    const supportingRequests: string[] = [];
    const trackSupportingRequests = (request: { url(): string }) => {
      const match = new URL(request.url()).pathname.match(/\/(inventory\/batches|profile)$/);
      if (match) supportingRequests.push(match[1]);
    };
    page.on("request", trackSupportingRequests);
    const catalogLoaded = page.waitForResponse("**/offerings?status=active");
    await page.getByRole("button", { name: "Buat ruang kerja" }).click();
    await catalogLoaded;
    page.off("request", trackSupportingRequests);
    console.log("Dashboard startup supporting requests:", supportingRequests.sort().join(", "));
    expect(supportingRequests).toEqual(["inventory/batches", "profile"]);
    const retry = page.getByRole("button", { name: "Muat ulang data usaha", exact: true });
    await expect(retry).toBeVisible();

    await page.unroute(reportPattern);
    const dashboardRequests: string[] = [];
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (/\/workspaces\/[^/]+\/(reports\/(daily|range)|offerings|inventory\/batches|profile)$/.test(path)) {
        dashboardRequests.push(path.split("/").slice(4).join("/"));
      }
    });
    const recovered = page.waitForResponse(reportPattern);
    await retry.click();
    expect((await recovered).status()).toBe(200);
    await expect(retry).toBeHidden();
    await expect(page.getByText("Rp 0", { exact: true }).first()).toBeVisible();
    console.log("Dashboard retry requests:", dashboardRequests.sort().join(", "));
    expect(dashboardRequests).toEqual(["reports/daily"]);

    dashboardRequests.length = 0;
    const fullRefresh = page.waitForResponse("**/reports/range?**");
    await page.getByRole("button", { name: "Muat ulang ringkasan usaha", exact: true }).click();
    expect((await fullRefresh).status()).toBe(200);
    expect(dashboardRequests.sort()).toEqual([
      "inventory/batches", "offerings", "offerings", "profile", "reports/daily", "reports/range",
    ]);
  } finally {
    if (backend) await stop(backend);
    await stop(web);
    rmSync(dir, { recursive: true, force: true });
  }
});
