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

test("intelligence chat IndexedDB history: reload, conversations, 2 accounts, 2 workspaces, switch/persist race, and storage error fallback", async ({
  browser,
}) => {
  const dir = mkdtempSync(join(tmpdir(), "ms-intel-idb-e2e-"));
  const db = join(dir, "business.sqlite3");
  const identities = join(dir, "identities.json");
  writeFileSync(identities, JSON.stringify({ "idb-tester": randomBytes(32).toString("hex") }), { mode: 0o600 });

  const routerServer = createHttpServer(async (req: IncomingMessage, res: ServerResponse) => {
    if (req.method !== "POST" || req.url !== "/v1/chat/completions") {
      res.writeHead(404).end();
      return;
    }
    const body = await readJsonBody(req);
    const messages = (body.messages as Array<{ role: string; content?: string | null }>) ?? [];
    const lastUser = [...messages].reverse().find((m) => m.role === "user")?.content ?? "";

    if (lastUser.includes("Stream panjang") || lastUser.includes("Race stream")) {
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
      res.write('data: {"choices":[{"delta":{"content":"Awal stream "},"finish_reason":null}]}\n\n');
      const timer = setTimeout(() => {
        if (!res.writableEnded) {
          res.write('data: {"choices":[{"delta":{"content":"akhir stream."},"finish_reason":"stop"}]}\n\n');
          res.write("data: [DONE]\n\n");
          res.end();
        }
      }, 6000);
      res.on("close", () => clearTimeout(timer));
      req.on("close", () => clearTimeout(timer));
      return;
    }

    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
    res.write(
      `data: {"choices":[{"delta":{"content":"Jawaban untuk: ${lastUser.replace(/"/g, "'")}"},"finish_reason":"stop"}]}\n\n`,
    );
    res.write("data: [DONE]\n\n");
    res.end();
  });

  await new Promise<void>((resolveListen) => routerServer.listen(0, "127.0.0.1", () => resolveListen()));
  const routerAddress = routerServer.address();
  if (!routerAddress || typeof routerAddress === "string") throw new Error("Missing stub port");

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

    const context = await browser.newContext({ viewport: { width: 1440, height: 1080 } });
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto(`${origin}/app`);

    // 1. Account A registers Workspace A1
    await registerAndOnboard(page, {
      fullName: "Pemilik Satu",
      businessName: "Kopi A1",
      email: "owner-a1@kopi.id",
      npwp: "01.234.567.4-901.000",
    });
    const wsA1 = await page.getByRole("combobox", { name: "Ruang kerja" }).inputValue();

    // Create second workspace A2 for Account A while in Business Studio (Pengaturan)
    await page.getByRole("button", { name: "Pengaturan" }).click();
    await page.locator("details summary", { hasText: "Buat profil usaha" }).click();
    const createWsPanel = page.locator("details", { hasText: "Buat profil usaha" });
    await createWsPanel.getByLabel("Nama usaha").fill("Roti A2");
    await createWsPanel.getByRole("button", { name: "Buat ruang kerja" }).click();
    await expect(page.getByRole("combobox", { name: "Ruang kerja" }).locator("option")).toHaveCount(2);

    // Switch back to Workspace A1 explicitly
    await page.getByRole("combobox", { name: "Ruang kerja" }).selectOption(wsA1);
    await expect(page.getByRole("combobox", { name: "Ruang kerja" }).locator("option:checked")).toHaveText("Kopi A1");

    // Open Intelligence Studio
    await page.getByRole("button", { name: "Intelligence Studio" }).click();
    const chatPanel = page.getByTestId("intelligence-chat-panel");
    await expect(chatPanel).toBeVisible();
    await expect(chatPanel.getByText("Riwayat lokal (0/30)")).toBeVisible();

    // Send completed turn + cancelled turn in Conversation 1
    const input = chatPanel.getByLabel("Pertanyaan asisten Intelligence Studio");
    await input.fill("Tanya A1 pertama");
    await chatPanel.getByRole("button", { name: "Kirim" }).click();
    await expect(chatPanel.getByText("Jawaban untuk: Tanya A1 pertama")).toBeVisible();

    await input.fill("Stream panjang A1");
    await chatPanel.getByRole("button", { name: "Kirim" }).click();
    await expect(chatPanel.getByText("Awal stream")).toBeVisible();
    await chatPanel.getByRole("button", { name: "Hentikan" }).click();
    await expect(chatPanel.getByText("Respons dihentikan.")).toBeVisible();

    // Start new conversation (Conversation 2)
    await chatPanel.getByRole("button", { name: "Percakapan baru" }).click();
    await input.fill("Tanya A1 kedua");
    await chatPanel.getByRole("button", { name: "Kirim" }).click();
    await expect(chatPanel.getByText("Jawaban untuk: Tanya A1 kedua")).toBeVisible();
    await expect(chatPanel.getByText("Riwayat lokal (2/30)")).toBeVisible();

    // 2. Reload page -> verify both conversations and cancelled partial response persisted
    await page.reload();
    await page.getByRole("button", { name: "Intelligence Studio" }).click();
    await expect(chatPanel.getByText("Riwayat lokal (2/30)")).toBeVisible();
    await expect(chatPanel.getByText("Jawaban untuk: Tanya A1 kedua")).toBeVisible();

    // Select Conversation 1 and verify completed + cancelled turns survived reload
    await chatPanel.getByRole("button", { name: "Tanya A1 pertama", exact: true }).click();
    await expect(chatPanel.getByText("Jawaban untuk: Tanya A1 pertama")).toBeVisible();
    await expect(chatPanel.getByText("Awal stream")).toBeVisible();
    await expect(chatPanel.getByText("Respons dihentikan.")).toBeVisible();

    // Delete Conversation 1, verify Conversation 2 remains after reload
    await chatPanel.getByRole("button", { name: "Hapus percakapan Tanya A1 pertama" }).click();
    await expect(chatPanel.getByText("Riwayat lokal (1/30)")).toBeVisible();
    await page.reload();
    await page.getByRole("button", { name: "Intelligence Studio" }).click();
    await expect(chatPanel.getByText("Riwayat lokal (1/30)")).toBeVisible();
    await expect(chatPanel.getByText("Jawaban untuk: Tanya A1 kedua")).toBeVisible();

    // 3. Different workspace (A2): isolated partition
    const wsOptions = await page
      .getByRole("combobox", { name: "Ruang kerja" })
      .locator("option")
      .evaluateAll((els) => els.map((e) => ({ value: (e as HTMLOptionElement).value, text: e.textContent })));
    const wsA2 = wsOptions.find((o) => o.text === "Roti A2")!.value;

    await page.route(`**/api/workspaces/${wsA2}/capabilities`, (route) => route.fulfill({
      status: 502, json: { code: "upstream_unavailable", message: "Akses uji belum tersedia." },
    }), { times: 1 });
    await page.getByRole("combobox", { name: "Ruang kerja" }).selectOption(wsA2);
    await expect(chatPanel.getByText("Riwayat lokal (0/30)")).toBeVisible();
    await expect(chatPanel.getByText("Tanya A1 kedua")).toHaveCount(0);

    await input.fill("Tanya A2 pertama");
    await chatPanel.getByRole("button", { name: "Kirim" }).click();
    await expect(chatPanel.getByText("Jawaban untuk: Tanya A2 pertama")).toBeVisible();

    // Switch/persist race: start slow stream in A2, switch to A1 mid-stream -> A1 must stay isolated
    await input.fill("Race stream A2");
    await chatPanel.getByRole("button", { name: "Kirim" }).click();
    await expect(chatPanel.getByText("Awal stream")).toBeVisible();
    await page.getByRole("combobox", { name: "Ruang kerja" }).selectOption(wsA1);

    // Wait briefly for any late abort/persist settlement; A1 must still only have Tanya A1 kedua
    await page.waitForTimeout(300);
    await expect(chatPanel.getByText("Riwayat lokal (1/30)")).toBeVisible();
    await expect(chatPanel.getByText("Race stream A2")).toHaveCount(0);
    await expect(chatPanel.getByText("Awal stream")).toHaveCount(0);

    // Clear active partition (A1) only -> A2 must remain intact
    await chatPanel.getByRole("button", { name: "Bersihkan riwayat" }).click();
    await expect(chatPanel.getByText("Riwayat lokal (0/30)")).toBeVisible();

    await page.getByRole("combobox", { name: "Ruang kerja" }).selectOption(wsA2);
    await expect(chatPanel.getByText("Riwayat lokal (1/30)")).toBeVisible();
    await expect(chatPanel.getByText("Jawaban untuk: Tanya A2 pertama")).toBeVisible();
    await expect(chatPanel.getByText("Race stream A2")).toBeVisible();
    await expect(chatPanel.getByText("Respons dihentikan.")).toBeVisible();

    // Verify stored IndexedDB records use accountId/workspaceId and never tokens
    const idbCheck = await page.evaluate(async () => {
      return await new Promise<{ count: number; hasTokenField: boolean }>((resolveCheck, rejectCheck) => {
        const req = indexedDB.open("marketstudio_intelligence_chat");
        req.onerror = () => rejectCheck(req.error);
        req.onsuccess = () => {
          const idb = req.result;
          const tx = idb.transaction("conversations", "readonly");
          const allReq = tx.objectStore("conversations").getAll();
          allReq.onsuccess = () => {
            const rows = allReq.result as Array<Record<string, unknown>>;
            const hasTokenField = rows.some((r) => "token" in r || String(r.accountId ?? "").includes("Bearer"));
            resolveCheck({ count: rows.length, hasTokenField });
          };
          tx.oncomplete = () => idb.close();
        };
      });
    });
    expect(idbCheck.count).toBe(1);
    expect(idbCheck.hasTokenField).toBe(false);

    // 4. Two accounts in the same browser. A transient gateway failure during
    // logout is retried before the application clears the current session.
    await page.route("**/api/auth/logout", (route) => route.fulfill({
      status: 502, json: { code: "upstream_unavailable", message: "Logout uji belum tersedia." },
    }), { times: 1 });
    await page.getByRole("button", { name: "Keluar" }).click();
    await expect(page.getByRole("heading", { name: "Masuk ke MarketStudio" })).toBeVisible();

    await registerAndOnboard(page, {
      fullName: "Pemilik Dua",
      businessName: "Warung B1",
      email: "owner-b1@warung.id",
      npwp: "01.234.567.4-902.000",
    });

    await page.getByRole("button", { name: "Intelligence Studio" }).click();
    await expect(chatPanel.getByText("Riwayat lokal (0/30)")).toBeVisible();
    await expect(chatPanel.getByText("Tanya A2 pertama")).toHaveCount(0);

    await input.fill("Tanya B1 rahasia");
    await chatPanel.getByRole("button", { name: "Kirim" }).click();
    await expect(chatPanel.getByText("Jawaban untuk: Tanya B1 rahasia")).toBeVisible();

    // Switch back to Account A -> A still sees A2's conversation and zero B1 data
    await page.getByRole("button", { name: "Keluar" }).click();
    await page.getByLabel("Email", { exact: true }).fill("owner-a1@kopi.id");
    await page.getByLabel("Password", { exact: true }).fill("SandiKuat123!");
    await page.getByRole("button", { name: "Masuk", exact: true }).click();
    await page.getByRole("combobox", { name: "Ruang kerja" }).selectOption(wsA2);
    await page.getByRole("button", { name: "Intelligence Studio" }).click();
    await expect(chatPanel.getByText("Riwayat lokal (1/30)")).toBeVisible();
    await expect(chatPanel.getByText("Jawaban untuk: Tanya A2 pertama")).toBeVisible();
    await expect(chatPanel.getByText("Tanya B1 rahasia")).toHaveCount(0);

    // 5. Held/delayed IndexedDB GET regression: gate actions while loadingHistory, no state overwrite, normal chat works after settle
    const heldPage = await context.newPage();
    heldPage.on("pageerror", (e) => errors.push(e.message));
    await heldPage.addInitScript(() => {
      const origOpen = IDBFactory.prototype.open;
      let heldOnce = false;
      IDBFactory.prototype.open = function (name, ...rest) {
        const req = origOpen.call(this, name, ...rest);
        if (!heldOnce && name === "marketstudio_intelligence_chat") {
          heldOnce = true;
          let userOnSuccess: ((this: IDBOpenDBRequest, ev: Event) => unknown) | null = null;
          let capturedEvent: Event | null = null;
          let released = false;
          Object.defineProperty(req, "onsuccess", {
            configurable: true,
            get() {
              return userOnSuccess;
            },
            set(fn) {
              userOnSuccess = fn;
            },
          });
          req.addEventListener("success", (ev) => {
            if (!released) {
              capturedEvent = ev;
              return;
            }
            userOnSuccess?.call(req, ev);
          });
          (window as unknown as { __releaseHeldIdbGet?: () => void }).__releaseHeldIdbGet = () => {
            released = true;
            if (capturedEvent) {
              userOnSuccess?.call(req, capturedEvent);
            }
          };
        }
        return req;
      };
    });

    await heldPage.goto(`${origin}/app`);
    await heldPage.getByRole("combobox", { name: "Ruang kerja" }).selectOption(wsA2);
    await heldPage.getByRole("button", { name: "Intelligence Studio" }).click();
    const heldPanel = heldPage.getByTestId("intelligence-chat-panel");
    await expect(heldPanel.getByText("Memuat riwayat lokal…")).toBeVisible();
    await expect(heldPanel.getByText("Memuat riwayat percakapan lokal…")).toBeVisible();
    await expect(heldPanel.getByRole("button", { name: "Percakapan baru" })).toBeDisabled();
    await expect(heldPanel.getByRole("button", { name: "Bersihkan riwayat" })).toBeDisabled();
    await expect(heldPanel.getByLabel("Pertanyaan asisten Intelligence Studio")).toBeDisabled();
    await expect(heldPanel.getByRole("button", { name: "Kirim" })).toBeDisabled();
    await expect(heldPanel.getByRole("button", { name: "Ringkasan omzet, HPP, dan arus kas hari ini" })).toHaveCount(0);

    await heldPage.evaluate(() => {
      (window as unknown as { __releaseHeldIdbGet?: () => void }).__releaseHeldIdbGet?.();
    });
    await expect(heldPanel.getByText("Riwayat lokal (1/30)")).toBeVisible();
    await expect(heldPanel.getByText("Jawaban untuk: Tanya A2 pertama")).toBeVisible();
    await expect(heldPanel.getByRole("button", { name: "Percakapan baru" })).toBeEnabled();
    await expect(heldPanel.getByLabel("Pertanyaan asisten Intelligence Studio")).toBeEnabled();

    await heldPanel.getByLabel("Pertanyaan asisten Intelligence Studio").fill("Tanya setelah IDB settle");
    await heldPanel.getByRole("button", { name: "Kirim" }).click();
    await expect(heldPanel.getByText("Jawaban untuk: Tanya setelah IDB settle")).toBeVisible();
    await heldPage.close();

    // 5b. Two-tab cross-tab clear vs pending save in real Chromium IndexedDB
    const tab2 = await context.newPage();
    tab2.on("pageerror", (e) => errors.push(e.message));
    await tab2.goto(`${origin}/app`);
    await tab2.getByRole("combobox", { name: "Ruang kerja" }).selectOption(wsA2);
    await tab2.getByRole("button", { name: "Intelligence Studio" }).click();
    const tab2Panel = tab2.getByTestId("intelligence-chat-panel");
    await expect(tab2Panel.getByText("Riwayat lokal (1/30)")).toBeVisible();

    // Tab 1 starts an in-flight turn in a new conversation capturing generation=0
    await chatPanel.getByRole("button", { name: "Percakapan baru" }).click();
    await input.fill("Race stream cross-tab clear");
    await chatPanel.getByRole("button", { name: "Kirim" }).click();
    await expect(chatPanel.getByText("Awal stream")).toBeVisible();

    // Tab 2 clears active partition while Tab 1's turn is in-flight
    await tab2Panel.getByRole("button", { name: "Bersihkan riwayat" }).click();
    await expect(tab2Panel.getByText("Riwayat lokal (0/30)")).toBeVisible();

    // Tab 1 finishes/cancels turn -> stale save is rejected, UI syncs to 0/30, zero resurrection
    await chatPanel.getByRole("button", { name: "Hentikan" }).click();
    await expect(chatPanel.getByTestId("chat-storage-error")).toContainText("dibersihkan di tab lain");
    await expect(chatPanel.getByText("Riwayat lokal (0/30)")).toBeVisible();
    await expect(chatPanel.getByText("Race stream cross-tab clear")).toHaveCount(0);

    // Tab 2 still sees 0 conversations after reload
    await tab2.reload();
    await tab2.getByRole("combobox", { name: "Ruang kerja" }).selectOption(wsA2);
    await tab2.getByRole("button", { name: "Intelligence Studio" }).click();
    await expect(tab2Panel.getByText("Riwayat lokal (0/30)")).toBeVisible();

    // New conversation after clear in Tab 1 saves cleanly and persists across reload
    await input.fill("Percakapan baru pasca clear");
    await chatPanel.getByRole("button", { name: "Kirim" }).click();
    await expect(chatPanel.getByText("Jawaban untuk: Percakapan baru pasca clear")).toBeVisible();
    await expect(chatPanel.getByText("Riwayat lokal (1/30)")).toBeVisible();
    await page.reload();
    await page.getByRole("combobox", { name: "Ruang kerja" }).selectOption(wsA2);
    await page.getByRole("button", { name: "Intelligence Studio" }).click();
    await expect(chatPanel.getByText("Riwayat lokal (1/30)")).toBeVisible();
    await expect(chatPanel.getByText("Jawaban untuk: Percakapan baru pasca clear")).toBeVisible();

    // 5c. Two-tab cross-tab delete race (Atlas repro):
    // Tab 1 and Tab 2 both load X and Y at generation g; Tab 2 deletes X;
    // Tab 1 (still seeing X+Y) deletes Y -> CAS rejects & resyncs, X is gone and cannot be continued or resurrected.
    await chatPanel.getByRole("button", { name: "Bersihkan riwayat" }).click();
    await expect(chatPanel.getByText("Riwayat lokal (0/30)")).toBeVisible();

    await input.fill("Percakapan X");
    await chatPanel.getByRole("button", { name: "Kirim" }).click();
    await expect(chatPanel.getByText("Jawaban untuk: Percakapan X")).toBeVisible();

    await chatPanel.getByRole("button", { name: "Percakapan baru" }).click();
    await input.fill("Percakapan Y");
    await chatPanel.getByRole("button", { name: "Kirim" }).click();
    await expect(chatPanel.getByText("Jawaban untuk: Percakapan Y")).toBeVisible();
    await expect(chatPanel.getByText("Riwayat lokal (2/30)")).toBeVisible();

    // Reload Tab 2 so both tabs hold X and Y at generation g
    await tab2.reload();
    await tab2.getByRole("combobox", { name: "Ruang kerja" }).selectOption(wsA2);
    await tab2.getByRole("button", { name: "Intelligence Studio" }).click();
    await expect(tab2Panel.getByText("Riwayat lokal (2/30)")).toBeVisible();

    // Tab 2 deletes X (generation g -> g+1)
    await tab2Panel.getByRole("button", { name: "Hapus percakapan Percakapan X" }).click();
    await expect(tab2Panel.getByText("Riwayat lokal (1/30)")).toBeVisible();

    // Tab 1 (still holding stale X+Y at generation g) deletes Y -> CAS rejects and resyncs Tab 1 to [Y]
    await chatPanel.getByRole("button", { name: "Hapus percakapan Percakapan Y" }).click();
    await expect(chatPanel.getByTestId("chat-storage-error")).toContainText("berubah atau dibersihkan di tab lain");
    await expect(chatPanel.getByText("Riwayat lokal (1/30)")).toBeVisible();
    await expect(chatPanel.getByRole("button", { name: "Percakapan X", exact: true })).toHaveCount(0);
    await expect(chatPanel.getByRole("button", { name: "Percakapan Y", exact: true })).toBeVisible();

    // Tab 1 (now synced to g+1) deletes Y cleanly, and Tab 2 reload confirms X and Y are gone
    await chatPanel.getByRole("button", { name: "Hapus percakapan Percakapan Y" }).click();
    await expect(chatPanel.getByText("Riwayat lokal (0/30)")).toBeVisible();
    await tab2.reload();
    await tab2.getByRole("combobox", { name: "Ruang kerja" }).selectOption(wsA2);
    await tab2.getByRole("button", { name: "Intelligence Studio" }).click();
    await expect(tab2Panel.getByText("Riwayat lokal (0/30)")).toBeVisible();
    await expect(tab2Panel.getByText("Percakapan X")).toHaveCount(0);

    // 5d. Single readonly transaction failure right on stale resync, then IDB recovers:
    // Stale generation must NOT be adopted early, stale view is cleared, and deleted chat Z is NOT re-saved.
    const resyncPage = await context.newPage();
    resyncPage.on("pageerror", (e) => errors.push(e.message));
    await resyncPage.addInitScript(() => {
      const origTx = IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction = function (storeNames, mode, ...rest) {
        const tx = origTx.call(this, storeNames, mode, ...rest);
        if (
          mode === "readonly" &&
          (window as unknown as { __failNextReadonlyTx?: boolean }).__failNextReadonlyTx
        ) {
          (window as unknown as { __failNextReadonlyTx?: boolean }).__failNextReadonlyTx = false;
          queueMicrotask(() => {
            try {
              tx.abort();
            } catch {
              // ignore if transaction already finished
            }
          });
        }
        return tx;
      };
    });

    await resyncPage.goto(`${origin}/app`);
    await resyncPage.getByRole("combobox", { name: "Ruang kerja" }).selectOption(wsA2);
    await resyncPage.getByRole("button", { name: "Intelligence Studio" }).click();
    const resyncPanel = resyncPage.getByTestId("intelligence-chat-panel");
    await expect(resyncPanel.getByText("Riwayat lokal (0/30)")).toBeVisible();

    await resyncPanel.getByLabel("Pertanyaan asisten Intelligence Studio").fill("Percakapan Z");
    await resyncPanel.getByRole("button", { name: "Kirim" }).click();
    await expect(resyncPanel.getByText("Jawaban untuk: Percakapan Z")).toBeVisible();
    await expect(resyncPanel.getByText("Riwayat lokal (1/30)")).toBeVisible();

    // Tab 2 loads and deletes Percakapan Z
    await tab2.reload();
    await tab2.getByRole("combobox", { name: "Ruang kerja" }).selectOption(wsA2);
    await tab2.getByRole("button", { name: "Intelligence Studio" }).click();
    await expect(tab2Panel.getByText("Riwayat lokal (1/30)")).toBeVisible();
    await tab2Panel.getByRole("button", { name: "Hapus percakapan Percakapan Z" }).click();
    await expect(tab2Panel.getByText("Riwayat lokal (0/30)")).toBeVisible();

    // Trigger stale delete on resyncPage while forcing a single readonly tx failure on stale resync
    await resyncPage.evaluate(() => {
      (window as unknown as { __failNextReadonlyTx?: boolean }).__failNextReadonlyTx = true;
    });
    await resyncPanel.getByRole("button", { name: "Hapus percakapan Percakapan Z" }).click();
    await expect(resyncPanel.getByTestId("chat-storage-error")).toBeVisible();
    await expect(resyncPanel.getByText("Riwayat lokal (0/30)")).toBeVisible();
    await expect(resyncPanel.getByText("Percakapan Z")).toHaveCount(0);

    // IDB has now recovered; sending a message on resyncPage must NOT re-save deleted Percakapan Z
    await resyncPanel.getByLabel("Pertanyaan asisten Intelligence Studio").fill("Pesan pasca recovery");
    await resyncPanel.getByRole("button", { name: "Kirim" }).click();
    await expect(resyncPanel.getByText("Riwayat lokal (0/30)")).toBeVisible();
    await tab2.reload();
    await tab2.getByRole("combobox", { name: "Ruang kerja" }).selectOption(wsA2);
    await tab2.getByRole("button", { name: "Intelligence Studio" }).click();
    await expect(tab2Panel.getByText("Riwayat lokal (0/30)")).toBeVisible();
    await expect(tab2Panel.getByText("Percakapan Z")).toHaveCount(0);

    await resyncPage.close();
    await tab2.close();

    // 6. Storage error handling keeps in-memory chat working
    const errorPage = await context.newPage();
    errorPage.on("pageerror", (e) => errors.push(e.message));
    await errorPage.addInitScript(() => {
      Object.defineProperty(window, "indexedDB", {
        configurable: true,
        get() {
          return {
            open() {
              throw new Error("IndexedDB diblokir kebijakan browser");
            },
          };
        },
      });
    });

    await errorPage.goto(`${origin}/app`);
    await errorPage.getByRole("button", { name: "Intelligence Studio" }).click();
    const errPanel = errorPage.getByTestId("intelligence-chat-panel");
    await expect(errPanel.getByTestId("chat-storage-error")).toContainText("IndexedDB diblokir kebijakan browser");
    await expect(errPanel.getByTestId("chat-storage-error")).toContainText("Chat tetap berjalan sementara di memori");

    await errPanel.getByLabel("Pertanyaan asisten Intelligence Studio").fill("Chat in-memory saat IDB gagal");
    await errPanel.getByRole("button", { name: "Kirim" }).click();
    await expect(errPanel.getByText("Jawaban untuk: Chat in-memory saat IDB gagal")).toBeVisible();

    // Mobile 390px zero horizontal overflow check
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

    expect(errors).toEqual([]);
    await context.close();
  } finally {
    await stop(backend);
    await stop(web);
    await new Promise<void>((resolveClose) => routerServer.close(() => resolveClose()));
    rmSync(dir, { recursive: true, force: true });
  }
});
