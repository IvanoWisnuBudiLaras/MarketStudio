import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";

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

async function registerAndOnboard(
  page: Page,
  opts: { fullName: string; businessName: string; email: string; npwp: string },
) {
  await page.getByRole("button", { name: "Daftar", exact: true }).click();
  await page.getByLabel("Nama Lengkap").fill(opts.fullName);
  await page.getByLabel("Nama Usaha").fill(opts.businessName);
  await page.getByLabel("NPWP (15 atau 16 Digit)").fill(opts.npwp);
  await page.getByLabel("Alamat Email").fill(opts.email);
  await page.getByLabel("Kata Sandi").fill("SandiKuat123!");
  await page.getByRole("button", { name: "Buat Akun" }).click();

  await expect(page.getByRole("heading", { name: "Verifikasi Alamat Email" })).toBeVisible();
  await page.getByRole("button", { name: "Verifikasi & Lanjutkan" }).click();

  await expect(page.getByRole("heading", { name: "Onboarding Profil Usaha" })).toBeVisible();
  await page.getByLabel("Kategori Usaha").fill("F&B / Kuliner");
  await page.getByRole("button", { name: "Selesaikan Onboarding Usaha" }).click();
  await expect(page.getByRole("combobox", { name: "Ruang kerja" }).locator("option:checked")).toHaveText(
    opts.businessName,
  );
}

test("intelligence split workspace: toggle, pointer & keyboard resize, chat retention, real AIReviewPanel, workspace isolation, and mobile zero overflow", async ({
  page,
}) => {
  const dir = mkdtempSync(join(tmpdir(), "ms-intel-split-e2e-"));
  const db = join(dir, "business.sqlite3");
  const identities = join(dir, "identities.json");
  writeFileSync(identities, JSON.stringify({ "split-tester": randomBytes(32).toString("hex") }), { mode: 0o600 });

  const routerServer = createHttpServer((req: IncomingMessage, res: ServerResponse) => {
    if (req.method !== "POST" || req.url !== "/v1/chat/completions") {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
    const artifact = JSON.stringify({ type: "form", data: { action: "simulate_offering_price", offeringId: "off_other_tenant", price: 20000, discount: 10 } });
    const content = `Analisis singkat siap membantu.\n\`\`\`mermaid\nflowchart LR\nA-->B\n\`\`\`\n\`\`\`marketstudio-artifact\n${artifact}\n\`\`\``;
    res.write(`data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason: "stop" }] })}\n\n`);
    res.write("data: [DONE]\n\n");
    res.end();
  });

  const routerPort = await freePort();
  await new Promise<void>((resolveListen) => routerServer.listen(routerPort, "127.0.0.1", resolveListen));

  const webPort = await freePort();
  const apiPort = await freePort();
  const env = {
    ...process.env,
    MARKETSTUDIO_ENV: "test",
    MARKETSTUDIO_V3_SQLITE: db,
    MARKETSTUDIO_V3_IDENTITIES: identities,
    MARKETSTUDIO_V3_API_PORT: String(apiPort),
    NINE_ROUTER_BASE_URL: `http://127.0.0.1:${routerPort}`,
    NINE_ROUTER_CHAT_MODEL: "test-chat-model",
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

    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto(`${origin}/app`);
    await registerAndOnboard(page, {
      fullName: "Split Tester",
      businessName: "Toko Satu",
      email: "split@marketstudio.test",
      npwp: "01.234.567.4-901.000",
    });

    // Seed one product + sale so real AI Business Review report has actual workspace data
    const bizSub = page.getByRole("group", { name: "Submenu Business Studio" });
    await bizSub.getByRole("button", { name: "Produk & Jasa" }).click();
    await page.getByRole("button", { name: "Tambah Produk / Jasa" }).click();
    const productDialog = page.getByRole("dialog", { name: "Tambah Produk / Jasa Baru" });
    await productDialog.getByLabel("Nama produk / layanan").fill("Kopi Susu");
    await productDialog.getByLabel("Satuan", { exact: true }).fill("cup");
    await productDialog.getByLabel("Harga jual per satuan (Rp)").fill("20000");
    await productDialog.getByRole("button", { name: "Simpan produk" }).click();
    await expect(page.getByText("Kopi Susu").first()).toBeVisible();

    await bizSub.getByRole("button", { name: "Pembelian" }).click();
    await page.getByRole("button", { name: /^Catat Pembelian/ }).click();
    const purchaseDialog = page.getByRole("dialog", { name: /^Catat Pembelian/ });
    await purchaseDialog.getByLabel("Jumlah").fill("10");
    await purchaseDialog.getByLabel("Total biaya (Rp)").fill("100000");
    await purchaseDialog.getByRole("button", { name: "Catat pembelian" }).click();
    await expect(purchaseDialog).toHaveCount(0);

    await bizSub.getByRole("button", { name: "Penjualan" }).click();
    await page.getByRole("button", { name: "Catat Penjualan", exact: true }).click();
    const saleDialog = page.getByRole("dialog", { name: "Catat Penjualan Tunai" });
    await saleDialog.getByLabel("Jumlah").fill("2");
    await saleDialog.getByLabel("Total penjualan (Rp)").fill("40000");
    await saleDialog.getByRole("button", { name: "Catat penjualan" }).click();
    await expect(saleDialog).toHaveCount(0);

    // Navigate to Intelligence Studio -> AI Business Review
    await page.getByRole("button", { name: "Intelligence Studio" }).click();
    await expect(page.getByTestId("intelligence-split-workspace")).toBeVisible();
    await expect(page.getByTestId("intelligence-chat-panel")).toBeVisible();
    await expect(page.getByTestId("intelligence-split-handle")).toBeVisible();

    // Send a real chat turn and keep an unsent draft in textarea to prove no remount occurs
    const chatInput = page.getByLabel("Pertanyaan asisten Intelligence Studio");
    await chatInput.fill("Cek ringkasan usaha");
    await page.getByRole("button", { name: "Kirim", exact: true }).click();
    await expect(page.getByTestId("chat-message-assistant")).toContainText("Analisis singkat siap membantu.");

    await chatInput.fill("Draf belum terkirim");

    // Run real authorized AIReviewPanel report in the right panel
    const reviewBtn = page.getByRole("button", { name: "Jalankan AI Review" });
    await expect(reviewBtn).toBeEnabled();
    await reviewBtn.click();
    const reviewArticle = page.getByRole("article", { name: "Hasil AI Business Review" });
    await expect(reviewArticle).toBeVisible();
    await expect(reviewArticle).toContainText("Ringkasan Analisis");
    await expect(reviewArticle).toContainText("Snapshot:");

    await page.getByRole("button", { name: "Buka artefak" }).click();
    const reference = page.getByLabel("Produk referensi (opsional)");
    await expect(reference).toHaveValue("");
    await reference.selectOption({ label: "Kopi Susu" });
    await page.route("**/simulations", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ item: { read_only: false, net_price_idr: 18000, unit_cost_idr: null, gross_delta_idr: null } }) }));
    await page.getByRole("button", { name: "Hitung simulasi" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Respons simulasi tidak valid" })).toBeVisible();
    await expect(page.getByText("Hasil simulasi", { exact: true })).toHaveCount(0);
    await page.unroute("**/simulations");
    await page.getByRole("button", { name: "Hitung simulasi" }).click();
    await expect(page.getByText(/Harga setelah diskon:.*18\.000/)).toBeVisible();
    await expect(page.getByText("Dibuat dari jawaban AI. Periksa angka pada laporan usaha sebelum digunakan.")).toBeVisible();
    await page.getByRole("tab", { name: "AI Business Review" }).click();
    // AI output can be opened only through the bounded, validated Mermaid artifact.
    await page.getByRole("button", { name: "Buka diagram" }).click();
    await expect(page.getByRole("img", { name: "Diagram Mermaid" })).toBeVisible();
    await page.getByRole("tab", { name: "AI Business Review" }).click();
    await expect(reviewArticle).toBeVisible();

    // Toggle close right panel -> chat history & unsent draft stay intact (no remount)
    const toggleBtn = page.getByTestId("intelligence-split-toggle");
    await expect(toggleBtn).toHaveAttribute("aria-expanded", "true");
    await toggleBtn.click();
    await expect(toggleBtn).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByTestId("intelligence-split-secondary")).toBeHidden();
    await expect(page.getByTestId("intelligence-split-handle")).toHaveCount(0);
    await expect(page.getByTestId("chat-message-assistant")).toContainText("Analisis singkat siap membantu.");
    await expect(chatInput).toHaveValue("Draf belum terkirim");

    // Reopen right panel -> report & chat still retained
    await toggleBtn.click();
    await expect(toggleBtn).toHaveAttribute("aria-expanded", "true");
    await expect(reviewArticle).toBeVisible();
    await expect(chatInput).toHaveValue("Draf belum terkirim");

    // Pointer resize via handle
    const handle = page.getByTestId("intelligence-split-handle");
    const box = await handle.boundingBox();
    expect(box).not.toBeNull();
    const startX = box!.x + box!.width / 2;
    const startY = box!.y + 40;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX - 120, startY, { steps: 6 });
    await page.mouse.up();

    const afterPointerPct = Number(await handle.getAttribute("aria-valuenow"));
    expect(afterPointerPct).toBeGreaterThan(35);
    expect(afterPointerPct).toBeLessThanOrEqual(55);
    await expect(chatInput).toHaveValue("Draf belum terkirim");

    // Keyboard resize: Home (min 25), End (max 55), ArrowRight (-2), ArrowLeft (+2)
    await handle.focus();
    await page.keyboard.press("Home");
    await expect(handle).toHaveAttribute("aria-valuenow", "25");
    await page.keyboard.press("End");
    await expect(handle).toHaveAttribute("aria-valuenow", "55");
    await page.keyboard.press("ArrowRight");
    await expect(handle).toHaveAttribute("aria-valuenow", "53");
    await page.keyboard.press("Shift+ArrowRight");
    await expect(handle).toHaveAttribute("aria-valuenow", "48");
    await expect(page.getByTestId("intelligence-split-ratio")).toContainText("48%");

    // Verify localStorage has partitioned split prefs only (no duplicate chat transcript)
    const lsAudit = await page.evaluate(() => {
      const keys = Object.keys(localStorage).filter((k) => k.startsWith("marketstudio.intel_split:"));
      const values = keys.map((k) => ({ key: k, raw: localStorage.getItem(k) ?? "" }));
      return { keys, values };
    });
    expect(lsAudit.keys.length).toBe(1);
    expect(lsAudit.values[0].raw).not.toContain("Analisis singkat siap membantu.");
    expect(JSON.parse(lsAudit.values[0].raw)).toEqual({ open: true, rightWidthPct: 48 });

    // Verify Antigravity artifact tab creation + IndexedDB save without remounting chat
    await page.getByRole("button", { name: "Tambah Artefak" }).click();
    await page.getByRole("menuitem", { name: "Tabel Interaktif" }).click();
    await expect(page.getByText("Belum ada baris data pada tabel ini.")).toBeVisible();
    await page.evaluate(() => Object.defineProperty(indexedDB, "open", { configurable: true, value: () => { throw new Error("blocked"); } }));
    await page.getByRole("button", { name: "Simpan", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Artefak gagal disimpan di browser." })).toBeVisible();
    await page.evaluate(() => { delete (indexedDB as unknown as { open?: unknown }).open; });
    await page.getByRole("button", { name: "Simpan", exact: true }).click();
    await expect(page.getByRole("button", { name: "Artefak (1)" })).toBeVisible();
    await page.getByRole("button", { name: "Tambah Artefak" }).click();
    await page.getByRole("menuitem", { name: "Diagram Mermaid" }).click();
    const diagramInput = page.getByLabel("Sumber diagram Mermaid");
    await diagramInput.fill("flowchart LR\nA[Mulai] --> B[Selesai]");
    const diagram = page.getByRole("img", { name: "Diagram Mermaid" });
    await expect(diagram).toBeVisible();
    for (const source of [
      "sequenceDiagram\nA->>B: Halo",
      "stateDiagram-v2\n[*] --> A",
      "erDiagram\nA ||--o{ B : has",
      "gantt\ntitle Jadwal\ndateFormat YYYY-MM-DD\nsection Rencana\nTugas :a, 2026-12-04, 1d",
    ]) {
      const previous = await diagram.getAttribute("src");
      await diagramInput.fill(source);
      await expect.poll(async () => diagram.getAttribute("src").catch(() => null)).not.toBe(previous);
      await expect(diagram).toBeVisible();
    }
    await diagramInput.fill("flowchart LR\nA -->");
    await expect(page.getByText("Diagram tidak valid atau tidak dapat ditampilkan.")).toBeVisible();
    await diagramInput.fill("flowchart LR\nclick A https://example.com");
    await expect(page.getByText("Data artefak tidak valid atau melebihi batas.")).toBeVisible();
    await page.getByRole("button", { name: "Simpan", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Data artefak tidak valid atau melebihi batas." }).first()).toBeVisible();
    await page.getByRole("tab", { name: "AI Business Review" }).click();
    await expect(reviewArticle).toBeVisible();
    await expect(chatInput).toHaveValue("Draf belum terkirim");

    // Verify persistence across page reload
    await page.reload();
    await page.getByRole("button", { name: "Intelligence Studio" }).click();
    await expect(page.getByTestId("intelligence-split-handle")).toHaveAttribute("aria-valuenow", "48");
    await expect(page.getByTestId("chat-message-assistant")).toContainText("Analisis singkat siap membantu.");
    await expect(page.getByRole("button", { name: "Artefak (1)" })).toBeVisible();

    // Create a second workspace to test workspace isolation of split preferences
    await page.getByRole("button", { name: "Pengaturan" }).click();
    await page.locator("details summary", { hasText: "Buat profil usaha" }).click();
    const createWsPanel = page.locator("details", { hasText: "Buat profil usaha" });
    await createWsPanel.getByLabel("Nama usaha").fill("Toko Dua");
    await createWsPanel.getByRole("button", { name: "Buat ruang kerja" }).click();

    const wsSelect = page.getByRole("combobox", { name: "Ruang kerja" });
    await expect(wsSelect.locator("option", { hasText: "Toko Dua" })).toHaveCount(1);
    const tokoDuaValue = await wsSelect.locator("option", { hasText: "Toko Dua" }).getAttribute("value");
    const tokoSatuValue = await wsSelect.locator("option", { hasText: "Toko Satu" }).getAttribute("value");
    await wsSelect.selectOption(tokoDuaValue!);

    await page.getByRole("button", { name: "Intelligence Studio" }).click();
    // Toko Dua starts with default 35% and open=true, isolated from Toko Satu's 48%
    await expect(page.getByTestId("intelligence-split-handle")).toHaveAttribute("aria-valuenow", "35");
    await page.getByTestId("intelligence-split-toggle").click();
    await expect(page.getByTestId("intelligence-split-secondary")).toBeHidden();

    // Switch back to Toko Satu -> retains 48% and open=true
    await wsSelect.selectOption(tokoSatuValue!);
    await expect(page.getByTestId("intelligence-split-handle")).toHaveAttribute("aria-valuenow", "48");
    await expect(page.getByTestId("intelligence-split-secondary")).toBeVisible();

    // Mobile 390px verification: zero horizontal overflow with panel open and closed
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId("intelligence-split-handle")).toBeHidden();
    const overflowOpen = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(overflowOpen.scrollWidth).toBeLessThanOrEqual(overflowOpen.clientWidth);

    const mobileToggleBox = await page.getByTestId("intelligence-split-toggle").boundingBox();
    expect(mobileToggleBox?.height).toBeGreaterThanOrEqual(44);

    await page.getByTestId("intelligence-split-toggle").click();
    await expect(page.getByTestId("intelligence-split-secondary")).toBeHidden();
    const overflowClosed = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(overflowClosed.scrollWidth).toBeLessThanOrEqual(overflowClosed.clientWidth);

    expect(errors).toEqual([]);
  } finally {
    await stop(web);
    await stop(backend);
    await new Promise<void>((resolveClose) => routerServer.close(() => resolveClose()));
    rmSync(dir, { recursive: true, force: true });
  }
});
