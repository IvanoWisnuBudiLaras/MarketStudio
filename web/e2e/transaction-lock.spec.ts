import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { activeWorkspaceId } from "./dashboard-ui";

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

async function login(page: Page, actor: string, secret: string) {
  const devLoginLink = page.getByRole("button", { name: "Masuk dengan identitas pengembang →" });
  await devLoginLink.waitFor({ state: "visible" });
  await devLoginLink.click();
  await page.getByRole("textbox", { name: "Identitas", exact: true }).fill(actor);
  await page.getByLabel("Kode akses").fill(secret);
  await page.getByRole("button", { name: "Masuk", exact: true }).click();
  await expect(page.getByRole("button", { name: "Akun dan pengalih usaha" })).toBeVisible();
}

test("transaction grid pending submission is shared across tabs and resolves after confirmation", async ({ page, context }) => {
  const dir = mkdtempSync(join(tmpdir(), "ms-transaction-lock-"));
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
    cwd: root, env, stdio: ["ignore", "inherit", "inherit"],
  });
  const web = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(webPort)], {
    env, stdio: "inherit",
  });
  try {
    await expect.poll(async () => (await fetch(`http://127.0.0.1:${apiPort}/health`).catch(() => undefined))?.status, { timeout: 15000 }).toBe(200);
    await expect.poll(async () => (await fetch(origin).catch(() => undefined))?.status, { timeout: 15000 }).toBe(200);
    await page.goto(`${origin}/app`);
    await login(page, "owner-test", owner);
    await page.getByLabel("Nama usaha").fill("Warung Kunci");
    await page.getByRole("button", { name: "Buat ruang kerja" }).click();
    await expect(page.getByRole("button", { name: "Akun dan pengalih usaha" })).toContainText("Warung Kunci");
    await page.goto(`${origin}/worksheet`);
    // The shared lock lives in localStorage per actor and workspace; seed it as a crashed tab would.
    const workspaceId = await activeWorkspaceId(page);
    const workspaceKey = `marketstudio:transaction-grid:owner-test:${workspaceId}`;
    await page.evaluate(([key]) => localStorage.setItem(key, JSON.stringify({
      kind: "purchases", key: "pending-shared-key", body: { payment_method: "cash", offering_id: "off_x", qty: "1", total_cost_idr: 1 },
    })), [workspaceKey]);

    const second = await context.newPage();
    second.on("console", (msg) => console.log("[tab2 console]", msg.type(), msg.text().slice(0, 300)));
    second.on("requestfailed", (req) => console.log("[tab2 failed]", req.url(), req.failure()?.errorText));
    second.on("response", (res) => { if (res.status() >= 400) console.log("[tab2 http]", res.status(), res.url()); });
    await second.goto(`${origin}/worksheet`);
    await second.waitForTimeout(4000);
    console.log("[diag keys]", await second.evaluate(() => Object.keys(localStorage)));
    console.log("[diag text]", (await second.evaluate(() => document.body.innerText)).slice(0, 600).replace(/\n/g, " | "));
    const cat = await second.request.get(`${origin}/api/v1/workspaces/${workspaceId}/workbooks`);
    console.log("[diag catalog]", cat.status(), (await cat.text()).slice(0, 300));
    const trigger = second.getByText("Catat transaksi tunai", { exact: true });
    // The editor retries its first load once; give the grid time to mount.
    await trigger.waitFor({ state: "attached", timeout: 60000 });
    await trigger.click();
    await expect(second.getByText("Penyimpanan belum dikonfirmasi. Periksa ulang transaksi yang sama.")).toBeVisible();
    // Clearing from the first tab releases the shared lock in the second tab.
    await page.evaluate(([key]) => localStorage.removeItem(key), [workspaceKey]);
    await expect(second.getByText("Penyimpanan belum dikonfirmasi. Periksa ulang transaksi yang sama.")).toHaveCount(0);
    await second.close();
  } finally {
    await stop(web);
    await stop(backend);
    rmSync(dir, { recursive: true, force: true });
  }
});
