import { createWorkspace, accountSwitcher, activeWorkspaceId, businessNavigation } from "./dashboard-ui";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const root = resolve(process.cwd(), "..");
const python = process.env.MARKETSTUDIO_TEST_PYTHON ?? join(root, ".venv/bin/python");
const sql = (db: string, statement: string) =>
  execFileSync(
    python,
    [
      "-c",
      "import sqlite3,sys; conn=sqlite3.connect(sys.argv[1]); print(conn.execute(sys.argv[2]).fetchall()); conn.commit()",
      db,
      statement,
    ],
    { encoding: "utf8" },
  ).trim();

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

async function login(page: Page, actor: string, secret: string) {
  const devLoginLink = page.getByRole("button", { name: "Masuk dengan identitas pengembang →" });
  await devLoginLink.waitFor({ state: "visible" });
  await devLoginLink.click();
  await page.getByRole("textbox", { name: "Identitas", exact: true }).fill(actor);
  await page.getByLabel("Kode akses").fill(secret);
  await page.getByRole("button", { name: "Masuk", exact: true }).click();
  await expect(page.getByRole("button", { name: "Akun dan pengalih usaha" })).toBeVisible();
}

test("persisted Univer workbook: linked read-only tabs, cross-sheet formula CAS, live business refresh, 409 conflict & retry, tenant isolation", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(120_000);
  const dir = mkdtempSync(join(tmpdir(), "ms-workbook-e2e-"));
  const db = join(dir, "workbook.sqlite3");
  const identities = join(dir, "identities.json");
  const owner = randomBytes(32).toString("hex");
  const viewer = randomBytes(32).toString("hex");
  const outsider = randomBytes(32).toString("hex");
  writeFileSync(
    identities,
    JSON.stringify({ "owner-wb": owner, "viewer-wb": viewer, "outsider-wb": outsider }),
    { mode: 0o600 },
  );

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
    { env, stdio: "inherit" },
  );

  try {
    await expect.poll(async () => (await fetch(`${upstream}/health`).catch(() => undefined))?.status).toBe(200);
    await expect.poll(async () => (await fetch(origin).catch(() => undefined))?.status).toBe(200);

    // Report a failure after the real Univer command has changed its cells.
    // Instrument only the workbook chunk served to this test browser.
    const chunks = join(process.cwd(), process.env.NEXT_DIST_DIR || ".next", "static", "chunks");
    const workbookChunks = readdirSync(chunks).filter((file) =>
      file.endsWith(".js") && readFileSync(join(chunks, file), "utf8").includes("Proyeksi lembar terhubung gagal diperbarui."),
    );
    expect(workbookChunks).toHaveLength(1);
    await page.route(`**/_next/static/chunks/${workbookChunks[0]}`, async (route) => {
      const response = await route.fetch();
      const source = await response.text();
      const command = /([\w$]+)\.syncExecuteCommand\(("sheet\.mutation\.set-range-values"),/g;
      expect([...source.matchAll(command)]).toHaveLength(2);
      const instrumented = source.replace(command,
        '((id, params) => { const result = $1.syncExecuteCommand(id, params); return globalThis.__testLinkedMutation?.(params.subUnitId, result, () => $1.getActiveWorkbook().getSheetBySheetId(params.subUnitId).getMaxRows()) ?? result; })($2,',
      );
      await route.fulfill({ response, body: instrumented });
    });

    const errors: string[] = [];
    page.on("pageerror", (err) => errors.push(err.message));

    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto(`${origin}/app`);
    await login(page, "owner-wb", owner);

    await page.getByLabel("Nama usaha").fill("Toko Workbook");
    await page.getByRole("button", { name: "Buat ruang kerja" }).click();
    await expect(accountSwitcher(page)).toContainText(
      "Toko Workbook",
    );

    const workspaceId = await activeWorkspaceId(page);

    // Record product, purchase, and first sale via Antigravity Business Studio submenus
    const bizSub = businessNavigation(page);
    await bizSub.getByRole("button", { name: "Produk & Jasa" }).click();
    await page.getByRole("button", { name: "Tambah Produk / Jasa", exact: true }).first().click();
    const productDialog = page.getByRole("dialog", { name: "Tambah Produk / Jasa Baru" });
    await productDialog.getByLabel("Nama produk / layanan").fill("Beras Medium");
    await productDialog.getByLabel("Satuan", { exact: true }).fill("kg");
    await productDialog.getByLabel("Harga jual (Rp)", { exact: true }).fill("14500");
    await productDialog.getByRole("button", { name: "Selanjutnya", exact: true }).click();
    await productDialog.getByRole("button", { name: "Simpan Produk", exact: true }).click();
    await expect(page.getByText("Beras Medium").first()).toBeVisible();

    await bizSub.getByRole("button", { name: "Pembelian" }).click();
    await page.getByRole("button", { name: /^Catat Pembelian/ }).first().click();
    const purchaseDialog = page.getByRole("dialog", { name: /^Catat Pembelian/ });
    await purchaseDialog.getByLabel("Jumlah").fill("10");
    await purchaseDialog.getByLabel("Total biaya (Rp)").fill("120000");
    await purchaseDialog.getByRole("button", { name: "Catat pembelian" }).click();
    await expect(purchaseDialog).toHaveCount(0);

    await bizSub.getByRole("button", { name: "Penjualan" }).click();
    await page.getByRole("button", { name: /^Catat Penjualan/ }).first().click();
    const saleDialog = page.getByRole("dialog", { name: "Catat Penjualan Tunai" });
    await saleDialog.getByLabel("Jumlah").fill("2");
    await saleDialog.getByLabel("Total penjualan (Rp)").fill("29000");
    await saleDialog.getByRole("button", { name: "Catat penjualan" }).click();
    await expect(saleDialog).toHaveCount(0);

    const ledgerSnapshot = () =>
      ["offerings", "purchases", "sales", "cash_movements", "stock_movements"].map((t) =>
        sql(db, `SELECT * FROM ${t} ORDER BY rowid`),
      );
    const ledgerBeforeWorkbook = ledgerSnapshot();

    // Open Univer editor (/worksheet): simulate initial GET failure once -> retry recovers
    let failInitialGet = true;
    await page.route(`**/api/workspaces/${workspaceId}/workbook`, async (route) => {
      if (route.request().method() === "GET" && failInitialGet) {
        failInitialGet = false;
        await route.fulfill({
          status: 502,
          contentType: "application/json",
          body: JSON.stringify({ code: "upstream_unavailable", message: "Gagal memuat sementara.", field_errors: {} }),
        });
        return;
      }
      await route.continue();
    });
    await page.getByRole("link", { name: "Spreadsheet", exact: true }).click();
    await expect(page).toHaveURL(`${origin}/worksheet`);
    await expect(page.locator('p[role="alert"]')).toContainText("Gagal memuat sementara.");
    await page.getByRole("button", { name: "Muat ulang lembar kerja" }).click();
    await expect(page.getByRole("button", { name: "Simpan lembar kerja" })).toBeVisible();
    await expect(page.getByText("Data terhubung", { exact: true })).toBeVisible();
    const editorRegion = page.getByLabel("Editor lembar kerja");
    const worksheetCanvas = editorRegion.locator('canvas[id^="univer-sheet-main-canvas_"]').first();
    await expect(worksheetCanvas).toBeVisible();
    await worksheetCanvas.evaluate((canvas) => canvas.setAttribute("data-theme-probe", "same-workbook"));
    const nameBox = editorRegion.getByLabel("Nama sel", { exact: true });
    const selectedCell = await nameBox.inputValue();
    await page.getByRole("button", { name: "Ganti ke mode gelap" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme-mode", "dark");
    await expect(worksheetCanvas).toHaveAttribute("data-theme-probe", "same-workbook");
    await expect(nameBox).toHaveValue(selectedCell);
    await page.getByRole("button", { name: "Ganti ke mode terang" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme-mode", "light");
    await expect(worksheetCanvas).toHaveAttribute("data-theme-probe", "same-workbook");
    await expect(editorRegion.getByLabel("Nama sel", { exact: true })).toBeVisible();
    const borderMenu = editorRegion.getByRole("button", { name: "Border More" }).first();
    await borderMenu.focus();
    await page.keyboard.press("Enter");
    await expect(borderMenu).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Escape");
    await expect(borderMenu).toHaveAttribute("aria-expanded", "false");
    await expect(borderMenu).toBeFocused();
    await page.keyboard.press("Space");
    await expect(borderMenu).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Escape");
    await expect(borderMenu).toHaveAttribute("aria-expanded", "false");
    const borderAudit = await new AxeBuilder({ page }).include('[data-u-command="sheet.command.set-border-basic"]').analyze();
    expect(borderAudit.violations).toEqual([]);
    for (const command of ["sheet.command.set-range-font-family", "sheet.command.set-range-fontsize"]) {
      const control = editorRegion.locator(`[data-u-command="${command}"]`).filter({ visible: true });
      const dropdown = control.locator("button").first();
      await dropdown.focus();
      await page.keyboard.press("Enter");
      await expect(dropdown).toHaveAttribute("aria-expanded", "true");
      await page.keyboard.press("Escape");
      await expect(dropdown).toHaveAttribute("aria-expanded", "false");
      await expect(dropdown).toBeFocused();
      const audit = await new AxeBuilder({ page }).include(`[data-u-command="${command}"]`).analyze();
      expect(audit.violations).toEqual([]);
    }
    const namedRanges = editorRegion.getByRole("button", { name: "Daftar nama sel" });
    await namedRanges.focus();
    await expect(namedRanges).toHaveAttribute("aria-expanded", "false");
    await page.keyboard.press("Enter");
    await expect(namedRanges).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Escape");
    await expect(namedRanges).toHaveAttribute("aria-expanded", "false");
    const nameBoxAudit = await new AxeBuilder({ page }).include('[data-u-comp="defined-name"]').analyze();
    expect(nameBoxAudit.violations).toEqual([]);
    await namedRanges.focus();
    await page.keyboard.press("Space");
    await expect(namedRanges).toHaveAttribute("aria-expanded", "true");
    await page.keyboard.press("Escape");
    await expect(namedRanges).toHaveAttribute("aria-expanded", "false");
    await expect(editorRegion.getByRole("button", { name: "Tambah lembar" })).toBeVisible();
    const sheetList = page.getByRole("button", { name: "Daftar lembar", exact: true });
    await expect(sheetList).toHaveCount(1);
    const nativeSheetList = editorRegion.locator('[data-slot="dropdown-menu-trigger"]').filter({
      has: page.locator('button[data-u-comp="sheet-bar-append-button"]'),
    });
    await expect(nativeSheetList).toHaveCount(1);
    await expect(nativeSheetList).toBeHidden();
    await sheetList.focus();
    await page.keyboard.press("Enter");
    await expect(sheetList).toHaveAttribute("aria-expanded", "true");
    const menu = page.getByRole("menu", { name: "Daftar lembar" });
    const summarySheet = menu.getByRole("menuitemradio", { name: "Ringkasan", exact: true });
    await expect(summarySheet).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(menu.getByRole("menuitemradio", { name: "Produk & Jasa" })).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("Enter");
    await expect(sheetList).toBeFocused();
    await expect(editorRegion.getByRole("tab", { name: "Ringkasan", exact: true })).toHaveAttribute("aria-selected", "true");
    await page.keyboard.press("Space");
    await expect(summarySheet).toHaveAttribute("aria-checked", "true");
    expect((await new AxeBuilder({ page }).include("[data-sheet-selector]").include('[role="menu"][aria-labelledby]').analyze()).violations).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(sheetList).toBeFocused();
    for (const key of ["Tab", "Shift+Tab"]) {
      await page.keyboard.press("Enter");
      await expect(summarySheet).toBeFocused();
      await page.keyboard.press(key);
      await expect(sheetList).toHaveAttribute("aria-expanded", "false");
      await expect(sheetList).not.toBeFocused();
      await sheetList.focus();
    }
    const tabs = editorRegion.locator('[data-u-comp="slide-tab-item"]');
    const originalIds = await tabs.evaluateAll((nodes) => nodes.map((node) => node.getAttribute("data-id")));
    await editorRegion.getByRole("button", { name: "Tambah lembar" }).click();
    await expect(tabs).toHaveCount(originalIds.length + 1);
    const added = await tabs.evaluateAll((nodes, previous) => nodes
      .map((node) => ({ id: node.getAttribute("data-id"), name: node.textContent?.trim() }))
      .find((node) => !previous.includes(node.id)), originalIds);
    expect(added?.id).toBeTruthy();
    const addedTab = editorRegion.locator(`[data-u-comp="slide-tab-item"][data-id="${added!.id}"]`);
    await addedTab.dblclick();
    const rename = addedTab.locator('[contenteditable="true"]');
    await rename.fill("Lembar Uji Akses");
    await rename.press("Enter");
    await expect(addedTab).toHaveText("Lembar Uji Akses");
    const reordered = page.waitForResponse((response) =>
      response.url().endsWith("/workbook") && response.request().method() === "PUT"
      && response.ok()
      && response.request().postDataJSON().workbook?.sheetOrder?.[0] === added!.id);
    await page.getByRole("button", { name: "Geser lembar ke kiri" }).click();
    await page.getByRole("button", { name: "Simpan lembar kerja" }).click();
    await reordered;
    await page.reload();
    await expect(addedTab).toHaveText("Lembar Uji Akses");
    await expect.poll(async () => (await tabs.allTextContents()).indexOf("Lembar Uji Akses"))
      .toBeLessThan((await tabs.allTextContents()).indexOf("Lembar Kustom"));
    await expect(page.getByRole("button", { name: "Geser lembar ke kiri" })).toBeDisabled();
    await addedTab.click({ button: "right" });
    await page.getByText("Hide", { exact: true }).click();
    await expect(addedTab).toHaveCount(0);
    await editorRegion.getByRole("tab", { name: "Lembar Kustom" }).click({ button: "right" });
    await page.getByText("Unhide", { exact: true }).click();
    const hiddenSheet = menu.getByRole("menuitemradio", { name: /Lembar Uji Akses/ });
    await expect(hiddenSheet).toBeVisible();
    await expect(hiddenSheet).toBeEnabled();
    await hiddenSheet.click();
    await expect(addedTab).toHaveAttribute("aria-selected", "true");
    await addedTab.click({ button: "right" });
    await page.getByText("Delete", { exact: true }).click();
    await page.getByRole("dialog", { name: "Delete worksheet" }).getByRole("button", { name: "OK", exact: true }).click();
    await expect(addedTab).toHaveCount(0);
    await sheetList.click();
    await expect(hiddenSheet).toHaveCount(0);
    await page.keyboard.press("Escape");
    const zoomSlider = editorRegion.getByRole("slider");
    await expect(zoomSlider).toBeVisible();
    const initialZoom = await zoomSlider.getAttribute("aria-valuenow");
    await zoomSlider.focus();
    await page.keyboard.press("ArrowRight");
    await expect(zoomSlider).not.toHaveAttribute("aria-valuenow", initialZoom!);
    await page.keyboard.press("ArrowLeft");
    await expect(zoomSlider).toHaveAttribute("aria-valuenow", initialZoom!);
    await editorRegion.getByText("Ringkasan", { exact: true }).click();

    // Both exports generate an actual file from the current workbook.
    await page.getByRole("button", { name: "Ekspor", exact: true }).click();
    const xlsxDownload = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: "Ekspor ke .xlsx" }).click();
    const xlsx = await xlsxDownload;
    expect(xlsx.suggestedFilename()).toMatch(/\.xlsx$/);
    expect(readFileSync((await xlsx.path())!).subarray(0, 2).toString()).toBe("PK");
    await page.route(`**/api/workspaces/${workspaceId}/worksheet/export`, (route) => route.fulfill({ status: 200, contentType: "text/html", body: "invalid export" }));
    await page.getByRole("button", { name: "Ekspor", exact: true }).click();
    await page.getByRole("menuitem", { name: "Ekspor ke .xlsx" }).click();
    await expect(page.getByText("Gagal mengekspor .xlsx.")).toBeVisible();
    await page.unroute(`**/api/workspaces/${workspaceId}/worksheet/export`);
    await page.getByRole("button", { name: "Ekspor", exact: true }).click();
    const csvDownload = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: "Ekspor ke .csv" }).click();
    const csv = await csvDownload;
    expect(csv.suggestedFilename()).toBe("Ringkasan.csv");
    expect(readFileSync((await csv.path())!, "utf8").length).toBeGreaterThan(1);

    // Fullscreen must resize the existing editor without remounting it.
    await worksheetCanvas.evaluate((canvas) => canvas.setAttribute("data-resize-probe", "same-canvas"));
    const initialWidth = await worksheetCanvas.evaluate((canvas) => canvas.getBoundingClientRect().width);
    await page.getByRole("button", { name: "Layar penuh", exact: true }).click();
    await expect.poll(() => worksheetCanvas.evaluate((canvas) => canvas.getBoundingClientRect().width)).toBeGreaterThan(initialWidth);
    await expect(worksheetCanvas).toHaveAttribute("data-resize-probe", "same-canvas");
    await page.getByRole("button", { name: "Keluar layar penuh", exact: true }).click();
    await expect.poll(() => worksheetCanvas.evaluate((canvas) => canvas.getBoundingClientRect().width)).toBe(initialWidth);
    await expect(worksheetCanvas).toHaveAttribute("data-resize-probe", "same-canvas");

    // Verify linked tabs appear in Univer footer sheet bar; no legacy button when v3_worksheets is empty
    await expect(editorRegion.getByText("Ringkasan", { exact: true })).toBeVisible();
    await expect(editorRegion.getByText("Produk & Jasa", { exact: true })).toBeVisible();
    await expect(editorRegion.getByText("Pembelian", { exact: true })).toBeVisible();
    await expect(editorRegion.getByText("Penjualan", { exact: true })).toBeVisible();
    await expect(editorRegion.getByText("Lembar Kustom", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Buka lembar lama" })).toHaveCount(0);

    // Ringkasan is already active after export and fullscreen toggles.
    await expect(editorRegion.getByRole("tab", { name: "Ringkasan" })).toHaveAttribute("aria-selected", "true");
    await worksheetCanvas.click({ position: { x: 245, y: 52 } }); // C2 (Row 1, Col 2)
    await page.keyboard.press("Control+c");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("29000");

    const officialDetails = page.getByRole("complementary", { name: "Detail sel resmi" });
    await expect(officialDetails).toContainText("29000");
    for (const width of [375, 1440]) {
      await page.setViewportSize({ width, height: width === 375 ? 812 : 1080 });
      const tabBar = editorRegion.locator('[data-u-comp="slide-tab-bar"]');
      await tabBar.evaluate((bar) => { bar.scrollLeft = 165; });
      await expect.poll(() => tabBar.evaluate((bar) => {
        const bounds = bar.getBoundingClientRect();
        const firstVisible = Array.from(bar.querySelectorAll('[data-u-comp="slide-tab-item"]'))
          .map((item) => item.getBoundingClientRect()).find((item) => item.right > bounds.left + 2);
        return !firstVisible || firstVisible.left >= bounds.left - 1;
      })).toBe(true);
      await expect.poll(async () => {
        const canvas = await worksheetCanvas.boundingBox();
        const detail = await officialDetails.boundingBox();
        return !!(canvas && detail && canvas.y + canvas.height <= detail.y
          && detail.x >= 0 && detail.x + detail.width <= width + 1);
      }).toBe(true);
      await worksheetCanvas.click({ position: { x: 245, y: 52 } });
      await expect(officialDetails).toContainText("29000");
    }

    // Attempt to overwrite Ringkasan C2 -> must stay read-only (Univer blocks with protected alert)
    await worksheetCanvas.dblclick({ position: { x: 245, y: 52 } });
    const protectedDialog = page.getByRole("dialog", { name: "Alert" });
    await expect(protectedDialog).toBeVisible();
    await protectedDialog.getByRole("button", { name: "ok" }).click();
    await worksheetCanvas.click({ position: { x: 245, y: 52 } });
    await page.keyboard.press("Control+c");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("29000");

    // Switch to Produk & Jasa tab, verify catalog row (Beras Medium in B2)
    await editorRegion.getByText("Produk & Jasa", { exact: true }).click();
    await worksheetCanvas.click({ position: { x: 160, y: 52 } }); // B2 (Row 1, Col 1)
    await page.keyboard.press("Control+c");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("Beras Medium");

    // Switch to Pembelian & Penjualan tabs, verify live purchase/sale rows and read-only guard
    for (const tabName of ["Pembelian", "Penjualan"]) {
      await editorRegion.getByText(tabName, { exact: true }).click();
      await worksheetCanvas.click({ position: { x: 245, y: 52 } }); // C2 (Produk / Bahan or Produk / Jasa)
      await page.keyboard.press("Control+c");
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("Beras Medium");
      await worksheetCanvas.dblclick({ position: { x: 245, y: 52 } });
      const linkedAlert = page.getByRole("dialog", { name: "Alert" });
      await expect(linkedAlert).toBeVisible();
      await linkedAlert.getByRole("button", { name: "ok" }).click();
    }

    // Switch back to Lembar Kustom and enter cross-sheet formula in A1
    await editorRegion.getByText("Lembar Kustom", { exact: true }).click();
    await worksheetCanvas.dblclick({ position: { x: 64, y: 30 } });
    await page.keyboard.insertText("=Ringkasan!C2+'Produk & Jasa'!F2");
    await page.keyboard.press("Enter");

    await worksheetCanvas.click({ position: { x: 64, y: 30 } });
    await page.keyboard.press("Control+c");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("43500");
    await page.getByRole("button", { name: "Ekspor", exact: true }).click();
    const customCsvDownload = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: "Ekspor ke .csv" }).click();
    const customCsv = await customCsvDownload;
    expect(customCsv.suggestedFilename()).toBe("Lembar Kustom.csv");
    expect(readFileSync((await customCsv.path())!, "utf8")).toContain("43500");

    // Save via PUT CAS -> intercept once to verify retry on 503 works cleanly
    let failFirstPut = true;
    await page.route(`**/api/workspaces/${workspaceId}/workbook`, async (route) => {
      if (route.request().method() === "PUT" && failFirstPut) {
        failFirstPut = false;
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ code: "upstream_unavailable", message: "API sementara sibuk.", field_errors: {} }),
        });
        return;
      }
      await route.continue();
    });
    await page.getByRole("button", { name: "Simpan lembar kerja" }).click();
    await expect(page.locator('p[role="alert"]')).toContainText("API sementara sibuk.");

    // Retry save -> succeeds, linked sheets NOT persisted in v3_workbooks
    await page.getByRole("button", { name: "Simpan lembar kerja" }).click();
    await expect(page.getByText("Lembar kerja tersimpan.")).toBeVisible();

    const savedRow = execFileSync(
      python,
      [
        "-c",
        "import json,sqlite3,sys; row=sqlite3.connect(sys.argv[1]).execute('SELECT workbook_json, revision FROM v3_workbooks').fetchone(); print(json.dumps({'wb': json.loads(row[0]), 'rev': row[1]}))",
        db,
      ],
      { encoding: "utf8" },
    ).trim();
    const parsedSaved = JSON.parse(savedRow);
    expect(parsedSaved.rev).toBe(2);
    expect(parsedSaved.wb.sheetOrder).toEqual(["lembar-kustom"]);
    expect(parsedSaved.wb.sheets["lembar-kustom"].cellData["0"]["0"].f).toBe("=Ringkasan!C2+'Produk & Jasa'!F2");
    expect(parsedSaved.wb.sheets.ringkasan).toBeUndefined();
    expect(parsedSaved.wb.sheets["produk-jasa"]).toBeUndefined();
    expect(ledgerSnapshot()).toEqual(ledgerBeforeWorkbook);

    // Reload page and confirm formula + calculated value restore
    await page.reload();
    await expect(worksheetCanvas).toBeVisible();
    await worksheetCanvas.click({ position: { x: 64, y: 30 } });
    await page.keyboard.press("Control+c");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("43500");

    // An incomplete projection must fail before modifying any linked cell.
    const syncPath = `**/api/workspaces/${workspaceId}/workbook`;
    const incompleteProjection = async (route: import("@playwright/test").Route) => {
      if (route.request().method() !== "GET") return route.continue();
      const response = await route.fetch();
      const body = await response.json();
      body.item.linked_sheets = body.item.linked_sheets.filter((sheet: { id: string }) => sheet.id !== "keuangan");
      body.item.linked_sheets[0].cellData["1"]["2"].v = 1;
      await route.fulfill({ response, json: body });
    };
    await page.route(syncPath, incompleteProjection);
    await page.getByRole("button", { name: "Sinkronkan", exact: true }).click();
    await expect(page.getByText("Proyeksi lembar terhubung tidak lengkap.")).toBeVisible();
    await worksheetCanvas.click({ position: { x: 64, y: 30 } });
    await page.keyboard.press("Control+c");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("43500");
    await page.unroute(syncPath, incompleteProjection);

    // Another client writes a sale. Sync updates linked data and formulas in the same workbook.
    await worksheetCanvas.evaluate((canvas) => canvas.setAttribute("data-sync-probe", "same-workbook"));
    const newSale = await page.evaluate(async (wsId) => {
      const products = await fetch(`/api/workspaces/${wsId}/offerings`).then((res) => res.json());
      const item = products.items[0];
      return (await fetch(`/api/workspaces/${wsId}/sales`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lines: [{ offering_id: item.offering_id, qty: "2", total_price_idr: 29000 }] }),
      })).status;
    }, workspaceId);
    expect(newSale).toBe(201);
    const ledgerAfterSale2 = ledgerSnapshot();
    // Fail after both linked sheets changed. The rollback must restore the old
    // formula result, keep an unsaved custom edit, and retain permission revocation.
    await worksheetCanvas.dblclick({ position: { x: 64, y: 110 } });
    await page.keyboard.insertText("Edit lokal saat rollback");
    await page.keyboard.press("Enter");
    const ownerMembership = `WHERE workspace_id = '${workspaceId}' AND actor_id = 'owner-wb'`;
    sql(db, `UPDATE workspace_memberships SET role = 'member' ${ownerMembership}`);
    await page.route(syncPath, async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      body.item.linked_sheets[0].rowCount = 35;
      body.item.linked_sheets[1].cellData["1"]["5"].v = 1;
      await route.fulfill({ response, json: body });
    }, { times: 1 });
    await page.evaluate(() => {
      const mutations: { id: string; applied: boolean; rows: number }[] = [];
      let summaryRows: (() => number) | undefined;
      Object.assign(globalThis, {
        __testLinkedMutations: mutations,
        __testSummaryRows: () => summaryRows?.(),
        __testLinkedMutation(id: string, applied: boolean, readRows: () => number) {
          if (id === "ringkasan") summaryRows = readRows;
          mutations.push({ id, applied, rows: readRows() });
          return mutations.length === 2 ? false : applied;
        },
      });
    });

    await page.getByRole("button", { name: "Sinkronkan", exact: true }).click();
    await expect(page.getByText("Proyeksi lembar terhubung gagal diperbarui.")).toBeVisible();
    expect(await page.evaluate(() => Reflect.get(globalThis, "__testLinkedMutations"))).toEqual([
      { id: "ringkasan", applied: true, rows: 35 }, { id: "produk-jasa", applied: true, rows: 20 },
      { id: "produk-jasa", applied: true, rows: 20 }, { id: "ringkasan", applied: true, rows: 35 },
    ]);
    await expect(page.getByText("Baca saja.", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Simpan lembar kerja" })).toHaveCount(0);
    for (const [y, value] of [[30, "43500"], [110, "Edit lokal saat rollback"]] as const) {
      await worksheetCanvas.click({ position: { x: 64, y } });
      await page.keyboard.press("Control+c");
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(value);
    }
    await expect(worksheetCanvas).toHaveAttribute("data-sync-probe", "same-workbook");
    expect(sql(db, "SELECT workbook_json FROM v3_workbooks")).not.toContain("Edit lokal saat rollback");
    expect(await page.evaluate(() => Reflect.get(globalThis, "__testSummaryRows")())).toBe(20);
    sql(db, `UPDATE workspace_memberships SET role = 'owner' ${ownerMembership}`);
    await page.evaluate(() => Reflect.deleteProperty(globalThis, "__testLinkedMutation"));

    await page.getByRole("button", { name: "Sinkronkan", exact: true }).click();
    await expect(page.getByText("Data terhubung diperbarui.")).toBeVisible();
    await expect(worksheetCanvas).toHaveAttribute("data-sync-probe", "same-workbook");
    await worksheetCanvas.click({ position: { x: 64, y: 30 } });
    await page.keyboard.press("Control+c");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("72500");
    expect(ledgerSnapshot()).toEqual(ledgerAfterSale2);
    await worksheetCanvas.click({ position: { x: 64, y: 110 } });
    await page.keyboard.press("Delete");

    // Revision conflict (409): simulate concurrent PUT before clicking Save in UI
    const concurrentStatus = await page.evaluate(async (wsId) => {
      const stored = JSON.parse(sessionStorage.getItem("marketstudio.session") ?? "{}");
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (stored.token) headers.Authorization = `Bearer ${stored.token}`;
      const res = await fetch(`/api/workspaces/${wsId}/workbook`, {
        method: "PUT",
        credentials: "same-origin",
        headers,
        body: JSON.stringify({
          revision: 2,
          workbook: {
            id: "marketstudio-spreadsheet",
            name: "Data Usaha",
            sheetOrder: ["lembar-kustom"],
            sheets: {
              "lembar-kustom": {
                id: "lembar-kustom",
                name: "Lembar Kustom",
                rowCount: 100,
                columnCount: 26,
                cellData: { "0": { "0": { v: "Versi Server Baru", t: 1 } } },
              },
            },
            styles: {},
          },
        }),
      });
      return res.status;
    }, workspaceId);
    expect(concurrentStatus).toBe(200);

    await page.getByRole("button", { name: "Simpan lembar kerja" }).click();
    await expect(page.locator('p[role="alert"]')).toContainText("Workbook telah berubah");
    expect(sql(db, "SELECT workbook_json, revision FROM v3_workbooks")).toContain("Versi Server Baru");
    expect(sql(db, "SELECT workbook_json, revision FROM v3_workbooks")).toContain(", 3)");

    // Reload from conflict recovery button
    await page.getByRole("button", { name: "Muat ulang lembar kerja" }).click();
    await expect(worksheetCanvas).toBeVisible();
    await worksheetCanvas.click({ position: { x: 64, y: 30 } });
    await page.keyboard.press("Control+c");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("Versi Server Baru");

    // Legacy UI access: seed legacy v3_worksheets fixture (text + formula), verify explicit UI toggle for owner & viewer,
    // formula preservation, edit+save on legacy sheet, new linked+custom preservation on return, and workspace isolation
    execFileSync(
      python,
      [
        "-c",
        "import json,sqlite3,sys; conn=sqlite3.connect(sys.argv[1]); cells=json.dumps({'0':{'0':{'v':'Stok Lama 50 kg','t':1},'1':{'f':'=10+25'}}}); conn.execute('INSERT INTO v3_worksheets(workspace_id, cells_json, revision) VALUES (?, ?, 1) ON CONFLICT(workspace_id) DO UPDATE SET cells_json=excluded.cells_json, revision=excluded.revision', (sys.argv[2], cells)); conn.commit()",
        db,
        workspaceId,
      ],
    );

    // Reload /worksheet with simulated legacy probe 502 failure -> active workbook remains usable, retry recovers legacy access
    let failLegacyProbe = true;
    await page.route(`**/api/workspaces/${workspaceId}/worksheet`, async (route) => {
      if (route.request().method() === "GET" && failLegacyProbe) {
        failLegacyProbe = false;
        await route.fulfill({
          status: 502,
          contentType: "application/json",
          body: JSON.stringify({ code: "upstream_unavailable", message: "Probe sementara gagal.", field_errors: {} }),
        });
        return;
      }
      await route.continue();
    });

    await page.reload();
    await expect(worksheetCanvas).toBeVisible();
    await expect(editorRegion.getByText("Ringkasan", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Buka lembar lama" })).toHaveCount(0);
    await expect(page.getByRole("status", { name: "Status pemeriksaan lembar lama" })).toContainText("Probe sementara gagal.");

    await page.getByRole("button", { name: "Coba cek ulang" }).click();
    await expect(page.getByRole("button", { name: "Buka lembar lama" })).toBeVisible();
    await expect(page.getByRole("status", { name: "Status pemeriksaan lembar lama" })).toHaveCount(0);

    // Delayed PUT /workbook disables mode toggle while in-flight
    let wbPutStarted = false;
    let releaseWbPut!: () => void;
    const wbPutGate = new Promise<void>((res) => {
      releaseWbPut = res;
    });
    await page.route(`**/api/workspaces/${workspaceId}/workbook`, async (route) => {
      if (route.request().method() === "PUT") {
        wbPutStarted = true;
        await wbPutGate;
      }
      await route.continue();
    });
    await worksheetCanvas.dblclick({ position: { x: 160, y: 30 } }); // B1
    await page.keyboard.insertText("Inflight WB");
    await page.keyboard.press("Enter");
    const saveClickPromise = page.getByRole("button", { name: "Simpan lembar kerja" }).click();
    try {
      await expect.poll(() => wbPutStarted).toBe(true);
      await expect(page.getByRole("button", { name: "Buka lembar lama" })).toBeDisabled();
    } finally {
      releaseWbPut();
    }
    await saveClickPromise;
    await expect(page.getByText("Lembar kerja tersimpan.")).toBeVisible();
    await page.unroute(`**/api/workspaces/${workspaceId}/workbook`);

    // Unsaved dirty edit (including active cell edit) -> confirm dialog: Cancel preserves edit, Discard switches
    await worksheetCanvas.dblclick({ position: { x: 245, y: 30 } }); // C1 (leave active edit uncommitted!)
    await page.keyboard.insertText("Draft Belum Simpan");
    await page.getByRole("button", { name: "Buka lembar lama" }).click();
    const confirmDialog = page.getByRole("alertdialog", { name: "Konfirmasi perubahan belum disimpan" });
    await expect(confirmDialog).toBeVisible();
    await confirmDialog.getByRole("button", { name: "Batal" }).click();
    await expect(confirmDialog).toHaveCount(0);
    await worksheetCanvas.click({ position: { x: 245, y: 30 } });
    await page.keyboard.press("Control+c");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("Draft Belum Simpan");

    await page.getByRole("button", { name: "Buka lembar lama" }).click();
    await expect(confirmDialog).toBeVisible();
    await confirmDialog.getByRole("button", { name: "Buang perubahan" }).click();

    // Owner opens legacy sheet through UI -> sees legacy text and evaluated formula (=10+25 => 35)
    await expect(page.getByRole("button", { name: "Kembali ke workbook baru" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Simpan lembar kerja" })).toBeVisible();
    await expect(worksheetCanvas).toBeVisible();
    await worksheetCanvas.click({ position: { x: 64, y: 30 } });
    await page.keyboard.press("Control+c");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("Stok Lama 50 kg");
    await worksheetCanvas.click({ position: { x: 160, y: 30 } });
    await page.keyboard.press("Control+c");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("35");

    // Delayed PUT /worksheet disables "Kembali ke workbook baru" while in-flight, then saves rev 2
    let legacyPutStarted = false;
    let releaseLegacyPut!: () => void;
    const legacyPutGate = new Promise<void>((res) => {
      releaseLegacyPut = res;
    });
    await page.route(`**/api/workspaces/${workspaceId}/worksheet`, async (route) => {
      if (route.request().method() === "PUT") {
        legacyPutStarted = true;
        await legacyPutGate;
      }
      await route.continue();
    });
    await worksheetCanvas.dblclick({ position: { x: 245, y: 30 } }); // C1
    await page.keyboard.insertText("Edit Lama");
    await page.keyboard.press("Enter");
    const legacySavePromise = page.getByRole("button", { name: "Simpan lembar kerja" }).click();
    try {
      await expect.poll(() => legacyPutStarted).toBe(true);
      await expect(page.getByRole("button", { name: "Kembali ke workbook baru" })).toBeDisabled();
    } finally {
      releaseLegacyPut();
    }
    await legacySavePromise;
    await expect(page.getByText("Lembar kerja tersimpan.")).toBeVisible();
    await page.unroute(`**/api/workspaces/${workspaceId}/worksheet`);

    // Save -> clean toggle back to workbook (no confirm!) -> clean toggle back to legacy (no confirm!) -> edit & save rev 3 cleanly
    await page.getByRole("button", { name: "Kembali ke workbook baru" }).click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(editorRegion.getByText("Ringkasan", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Simpan lembar kerja" })).toBeVisible();
    await page.getByRole("button", { name: "Buka lembar lama" }).click();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Simpan lembar kerja" })).toBeVisible();
    await expect(worksheetCanvas).toBeVisible();
    await worksheetCanvas.dblclick({ position: { x: 335, y: 30 } }); // D1
    await page.keyboard.insertText("Edit Lama 2");
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Simpan lembar kerja" }).click();
    await expect(page.getByText("Lembar kerja tersimpan.")).toBeVisible();

    const legacyRow = JSON.parse(
      execFileSync(
        python,
        [
          "-c",
          "import json,sqlite3,sys; r=sqlite3.connect(sys.argv[1]).execute('SELECT cells_json, revision FROM v3_worksheets WHERE workspace_id=?', (sys.argv[2],)).fetchone(); print(json.dumps({'cells': json.loads(r[0]), 'rev': r[1]}))",
          db,
          workspaceId,
        ],
        { encoding: "utf8" },
      ).trim(),
    );
    expect(legacyRow.rev).toBe(3);
    expect(legacyRow.cells["0"]["0"].v).toBe("Stok Lama 50 kg");
    expect(legacyRow.cells["0"]["1"].f).toBe("=10+25");
    expect(legacyRow.cells["0"]["2"].v).toBe("Edit Lama");
    expect(legacyRow.cells["0"]["3"].v).toBe("Edit Lama 2");

    // Return to new workbook -> linked Ringkasan/Produk & Jasa + custom sheets continue working cleanly
    await page.getByRole("button", { name: "Kembali ke workbook baru" }).click();
    await expect(editorRegion.getByText("Ringkasan", { exact: true })).toBeVisible();
    await expect(editorRegion.getByText("Produk & Jasa", { exact: true })).toBeVisible();
    await worksheetCanvas.click({ position: { x: 64, y: 30 } });
    await page.keyboard.press("Control+c");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("Versi Server Baru");
    expect(ledgerSnapshot()).toEqual(ledgerAfterSale2);

    // Hold the first autosave response after commit, then edit another cell.
    const autosavePath = `**/api/workspaces/${workspaceId}/workbook`;
    let releaseFirstSave!: () => void;
    const held = new Promise<void>((resolve) => { releaseFirstSave = resolve; });
    let saveRequests = 0;
    await page.route(autosavePath, async (route) => {
      if (route.request().method() !== "PUT" || ++saveRequests !== 1) return route.continue();
      const response = await route.fetch();
      await held;
      await route.fulfill({ response });
    });
    try {
      await worksheetCanvas.dblclick({ position: { x: 64, y: 50 } });
      await page.keyboard.insertText("Edit autosave pertama");
      await page.keyboard.press("Enter");
      await expect.poll(() => saveRequests, { timeout: 20_000 }).toBe(1);

      await worksheetCanvas.dblclick({ position: { x: 64, y: 70 } });
      await page.keyboard.insertText("Edit autosave kedua");
      await page.keyboard.press("Enter");
      await expect(page.getByText("Perubahan lokal", { exact: true })).toBeVisible();
      // The second debounce expires while the first request is still in flight.
      await page.waitForTimeout(15_100);
      expect(saveRequests).toBe(1);
      const firstSave = page.waitForResponse((response) => response.url().endsWith("/workbook") && response.request().method() === "PUT");
      releaseFirstSave();
      expect((await firstSave).ok()).toBe(true);
      await expect(page.getByText("Perubahan lokal", { exact: true })).toBeVisible();

      await expect(page.getByText("Tersimpan", { exact: true })).toBeVisible({ timeout: 20_000 });
      expect(saveRequests).toBe(2);
      const stored = sql(db, "SELECT workbook_json FROM v3_workbooks");
      expect(JSON.stringify(stored)).toContain("Edit autosave pertama");
      expect(JSON.stringify(stored)).toContain("Edit autosave kedua");
    } finally {
      releaseFirstSave();
      await page.unroute(autosavePath);
    }

    // Refresh applies a permission change while preserving the same workbook.
    await worksheetCanvas.evaluate((canvas) => canvas.setAttribute("data-sync-probe", "same-workbook"));
    const membership = `WHERE workspace_id = '${workspaceId}' AND actor_id = 'owner-wb'`;
    sql(db, `UPDATE workspace_memberships SET role = 'member' ${membership}`);
    await page.getByRole("button", { name: "Sinkronkan", exact: true }).click();
    await expect(page.getByText("Baca saja.", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Simpan lembar kerja" })).toHaveCount(0);
    await expect(worksheetCanvas).toHaveAttribute("data-sync-probe", "same-workbook");
    sql(db, `UPDATE workspace_memberships SET role = 'owner' ${membership}`);
    await page.getByRole("button", { name: "Sinkronkan", exact: true }).click();
    await expect(page.getByRole("button", { name: "Simpan lembar kerja" })).toBeVisible();

    let remoteFormulaRequests = 0;
    const remoteFormulaUrl = "https://images.example.test/workbook-formula.png";
    await page.route(remoteFormulaUrl, (route) => {
      remoteFormulaRequests += 1;
      return route.fulfill({ status: 404 });
    });
    await worksheetCanvas.dblclick({ position: { x: 157, y: 110 } });
    await page.keyboard.insertText(`=IMAGE("${remoteFormulaUrl}")`);
    await page.keyboard.press("Enter");
    await worksheetCanvas.click({ position: { x: 157, y: 110 } });
    await page.keyboard.press("Control+c");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("#NAME?");
    expect(remoteFormulaRequests).toBe(0);
    await page.keyboard.press("Delete");
    await page.unroute(remoteFormulaUrl);

    await page.setViewportSize({ width: 375, height: 812 });
    const longCellText = "Deskripsi panjang untuk memeriksa lebar otomatis dan teks yang dibungkus.";
    await worksheetCanvas.click({ position: { x: 64, y: 30 } });
    await page.keyboard.press("Delete");
    await worksheetCanvas.dblclick({ position: { x: 64, y: 30 } });
    await page.keyboard.insertText(longCellText);
    await page.keyboard.press("Enter");
    await worksheetCanvas.click({ position: { x: 64, y: 30 } });
    await page.keyboard.press("Control+c");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(longCellText);
    await page.getByRole("button", { name: "Lebar otomatis" }).click();
    await page.getByRole("button", { name: "Bungkus teks" }).click();
    await page.getByRole("button", { name: "Tinggi otomatis" }).click();
    const sized = page.waitForResponse((response) => response.url().endsWith("/workbook")
      && response.request().method() === "PUT" && response.ok());
    await page.getByRole("button", { name: "Simpan lembar kerja" }).click();
    const dimensions = (await sized).request().postDataJSON().workbook.sheets["lembar-kustom"];
    expect(dimensions.columnData["0"].w).toBeGreaterThan(72);
    expect(dimensions.cellData["0"]["0"]).toMatchObject({ v: longCellText, s: expect.anything() });
    expect(dimensions.cellData["0"]["5"]).toBeUndefined();
    await expect(page.getByText("Tersimpan", { exact: true })).toBeVisible();

    const catalogSummary = "Kelola katalog dari Spreadsheet";
    await page.getByText(catalogSummary, { exact: true }).click();
    await page.getByRole("textbox", { name: "Nama baris 1", exact: true }).fill("Kopi penguncian grid");
    await page.getByRole("textbox", { name: "Satuan baris 1", exact: true }).fill("pcs");
    await page.getByRole("textbox", { name: "Harga jual baris 1", exact: true }).fill("18000");
    const queuedImport = page.waitForResponse((response) => response.url().endsWith("/offerings/import-jobs")
      && response.request().method() === "POST" && response.status() === 202);
    await page.getByRole("button", { name: "Simpan baris katalog" }).click();
    await queuedImport;
    await expect(page.getByRole("textbox", { name: "Nama baris 1", exact: true })).toBeDisabled();
    const peer = await page.context().newPage();
    try {
      await peer.goto(`${origin}/worksheet`);
      for (let reload = 0; reload < 2; reload += 1) {
        if (reload) await peer.reload();
        await peer.getByText(catalogSummary, { exact: true }).click();
        await expect(peer.getByText("Impor katalog sedang berjalan di sesi lain. Grid terkunci sampai pekerjaan selesai.")).toBeVisible();
        await expect(peer.getByRole("textbox", { name: "Nama baris 1", exact: true })).toBeDisabled();
        await expect(peer.getByRole("button", { name: "Simpan baris katalog" })).toBeDisabled();
      }
      execFileSync(python, ["-c", "import sys; from app.jobs import JobWorker; from app.service import BaselineService; service=BaselineService(sys.argv[1]); JobWorker(service).run_once(); service.close()", db], { cwd: root, env });
      await expect(peer.getByRole("textbox", { name: "Nama baris 1", exact: true })).toBeEnabled();
      await expect(page.getByText("1 baris tersimpan, 0 baris perlu dikoreksi.")).toBeVisible();
    } finally {
      await peer.close();
    }
    await page.getByText(catalogSummary, { exact: true }).click();

    await page.getByRole("button", { name: "Ekspor", exact: true }).click();
    const mobileCsv = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: "Ekspor ke .csv" }).click();
    expect((await mobileCsv).suggestedFilename()).toMatch(/\.csv$/);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
    await page.setViewportSize({ width: 1440, height: 1080 });

    // Create a second workspace -> must NOT see first workspace's legacy sheet or button
    await page.getByRole("link", { name: /MarketStudio/ }).last().click();
    await createWorkspace(page, "Toko Tanpa Legacy");
    await page.getByRole("link", { name: "Spreadsheet", exact: true }).click();
    await expect(worksheetCanvas).toBeVisible();
    await expect(page.getByRole("button", { name: "Buka lembar lama" })).toHaveCount(0);

    // Viewer (member) can open and view Ringkasan/Produk & Jasa/custom tabs as read-only (no Save button, 403 on PUT)
    // AND can open & read legacy sheet in read-only mode
    execFileSync(
      python,
      [
        "-c",
        "import sqlite3,sys; conn=sqlite3.connect(sys.argv[1]); conn.execute(\"INSERT INTO workspace_memberships(workspace_id, actor_id, role, created_at) VALUES (?, 'viewer-wb', 'member', '2026-12-03T00:00:00Z')\", (sys.argv[2],)); conn.commit()",
        db,
        workspaceId,
      ],
    );
    const viewerPage = await browser.newPage();
    try {
      await viewerPage.context().grantPermissions(["clipboard-read", "clipboard-write"]);
      await viewerPage.goto(`${origin}/worksheet`);
      await login(viewerPage, "viewer-wb", viewer);
      const viewerEditor = viewerPage.getByLabel("Editor lembar kerja");
      await expect(viewerEditor.getByText("Ringkasan", { exact: true })).toBeVisible();
      await expect(viewerEditor.getByText("Produk & Jasa", { exact: true })).toBeVisible();
      await expect(viewerPage.getByText("Baca saja.", { exact: true })).toBeVisible();
      await expect(viewerPage.getByRole("button", { name: "Simpan lembar kerja" })).toHaveCount(0);
      await expect(viewerPage.getByRole("button", { name: "Buka lembar lama" })).toBeVisible();

      // Viewer opens legacy sheet via UI -> read-only, no confirm dialog, sees legacy data & formula
      await viewerPage.getByRole("button", { name: "Buka lembar lama" }).click();
      await expect(viewerPage.getByRole("alertdialog")).toHaveCount(0);
      const viewerCanvas = viewerEditor.locator('canvas[id^="univer-sheet-main-canvas_"]').first();
      await expect(viewerCanvas).toBeVisible();
      await expect(viewerPage.getByText("Baca saja.", { exact: true })).toBeVisible();
      await expect(viewerPage.getByRole("button", { name: "Simpan lembar kerja" })).toHaveCount(0);
      await viewerCanvas.click({ position: { x: 64, y: 30 } });
      await viewerPage.keyboard.press("Control+c");
      await expect.poll(() => viewerPage.evaluate(() => navigator.clipboard.readText())).toBe("Stok Lama 50 kg");
      await viewerPage.getByRole("button", { name: "Kembali ke workbook baru" }).click();
      await expect(viewerPage.getByRole("alertdialog")).toHaveCount(0);
      await expect(viewerEditor.getByText("Ringkasan", { exact: true })).toBeVisible();

      const putStatus = await viewerPage.evaluate(async (wsId) => {
        const stored = JSON.parse(sessionStorage.getItem("marketstudio.session") ?? "{}");
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (stored.token) headers.Authorization = `Bearer ${stored.token}`;
        const res = await fetch(`/api/workspaces/${wsId}/workbook`, {
          method: "PUT",
          credentials: "same-origin",
          headers,
          body: JSON.stringify({
            revision: 2,
            workbook: {
              sheetOrder: ["lembar-kustom"],
              sheets: { "lembar-kustom": { id: "lembar-kustom", name: "Lembar Kustom", cellData: {} } },
            },
          }),
        });
        return res.status;
      }, workspaceId);
      expect(putStatus).toBe(403);
    } finally {
      await viewerPage.close();
    }

    const otherPage = await browser.newPage();
    try {
      await otherPage.goto(`${origin}/app`);
      await login(otherPage, "outsider-wb", outsider);
      const isolated = await otherPage.evaluate(async (wsId) => {
        const stored = JSON.parse(sessionStorage.getItem("marketstudio.session") ?? "{}");
        const headers: Record<string, string> = stored.token ? { Authorization: `Bearer ${stored.token}` } : {};
        const getWb = await fetch(`/api/workspaces/${wsId}/workbook`, { credentials: "same-origin", headers });
        const putWb = await fetch(`/api/workspaces/${wsId}/workbook`, {
          method: "PUT",
          credentials: "same-origin",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({ workbook: { sheetOrder: ["lembar-kustom"], sheets: { "lembar-kustom": { id: "lembar-kustom", name: "Lembar Kustom", cellData: {} } } }, revision: 0 }),
        });
        const getLegacy = await fetch(`/api/workspaces/${wsId}/worksheet`, { credentials: "same-origin", headers });
        return { getStatus: getWb.status, putStatus: putWb.status, legacyStatus: getLegacy.status };
      }, workspaceId);
      expect(isolated).toEqual({ getStatus: 404, putStatus: 404, legacyStatus: 404 });
    } finally {
      await otherPage.close();
    }

    await page.screenshot({ path: testInfo.outputPath("workbook-linked-e2e.png"), fullPage: true });
    expect(errors).toEqual([]);
  } finally {
    await stop(backend);
    await stop(web);
    rmSync(dir, { recursive: true, force: true });
  }
});
