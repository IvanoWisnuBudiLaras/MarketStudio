import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { deflateSync } from "node:zlib";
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

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function makeTestPngBase64(r: number, g: number, b: number, width = 8, height = 6): string {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const rowSize = 1 + width * 3;
  const raw = Buffer.alloc(rowSize * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * rowSize;
    raw[rowStart] = 0;
    for (let x = 0; x < width; x++) {
      const px = rowStart + 1 + x * 3;
      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
    }
  }
  const idat = deflateSync(raw);
  return Buffer.concat([
    signature,
    pngChunk("IHDR", ihdr),
    pngChunk("IDAT", idat),
    pngChunk("IEND", Buffer.alloc(0)),
  ]).toString("base64");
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

test("creative studio: generate, regenerate, download, archive, restore and isolate accounts", async ({
  page,
}) => {
  const dir = mkdtempSync(join(tmpdir(), "ms-creative-image-"));
  const db = join(dir, "business.sqlite3");
  const identities = join(dir, "identities.json");
  writeFileSync(identities, JSON.stringify({ "creative-tester": randomBytes(32).toString("hex") }), { mode: 0o600 });

  let stubMode: "valid" | "slow" | "error" = "valid";
  let requestCount = 0;
  const receivedPrompts: string[] = [];

  const stubRouter = createHttpServer((req, res) => {
    if (req.method !== "POST" || req.url !== "/v1/images/generations") {
      res.writeHead(404).end();
      return;
    }
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      const parsed = JSON.parse(Buffer.concat(chunks).toString("utf-8") || "{}");
      receivedPrompts.push(String(parsed.prompt ?? ""));
      requestCount += 1;

      const respond = () => {
        if (stubMode === "error") {
          res.writeHead(503, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: { message: "Stub upstream failure" } }));
          return;
        }
        const b64 = makeTestPngBase64((requestCount * 47) % 255, 99, 235);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ data: [{ b64_json: b64 }] }));
      };

      if (stubMode === "slow") {
        setTimeout(respond, 350);
      } else {
        respond();
      }
    });
  });

  await new Promise<void>((resolveListen) => stubRouter.listen(0, "127.0.0.1", resolveListen));
  const stubAddr = stubRouter.address();
  if (!stubAddr || typeof stubAddr === "string") throw new Error("Missing stub port");

  const webPort = await freePort();
  const apiPort = await freePort();
  const env = {
    ...process.env,
    MARKETSTUDIO_ENV: "test",
    MARKETSTUDIO_V3_SQLITE: db,
    MARKETSTUDIO_V3_IDENTITIES: identities,
    MARKETSTUDIO_V3_API_PORT: String(apiPort),
    MARKETSTUDIO_9ROUTER_URL: `http://127.0.0.1:${stubAddr.port}`,
    MARKETSTUDIO_9ROUTER_API_KEY: "test-stub-key",
    NINE_ROUTER_IMAGE_MODEL: "ag/gemini-3.1-flash-image",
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

    const pageErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(e.message));

    // Verify strict same-origin proxy allowlist rejects non-allowlisted image paths
    const blockedRes = await fetch(`${origin}/api/workspaces/ws_000000000000/images/arbitrary`, { method: "POST" });
    expect(blockedRes.status).toBe(404);

    // Negative auth: unauthenticated image generation and model listing must fail closed (401)
    const unauthGenRes = await fetch(`${origin}/api/workspaces/ws_000000000000/images/generations`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "unauthenticated" }),
    });
    expect(unauthGenRes.status).toBe(401);
    const unauthModelsRes = await fetch(`${origin}/api/models/image`);
    expect(unauthModelsRes.status).toBe(401);

    await page.goto(`${origin}/app`);

    // Account A registers and opens Creative Studio
    await registerAndOnboard(page, {
      fullName: "Pemilik A",
      businessName: "Kedai Kopi A",
      email: "owner-a@kopia.id",
      npwp: "01.234.567.4-901.000",
    });
    const wsA = await page.getByRole("combobox", { name: "Ruang kerja" }).inputValue();

    await page.getByRole("button", { name: "Creative Studio", exact: true }).click();
    const imageStudio = page.getByTestId("creative-image-studio");
    await expect(imageStudio).toBeVisible();
    await expect(imageStudio.getByText("Belum ada gambar AI tersimpan.")).toBeVisible();

    // Generate with slow stub to verify loading state
    stubMode = "slow";
    await imageStudio.getByRole("button", { name: "Buat Konten" }).click();
    await imageStudio.getByLabel("Prompt Gambar").fill("Poster promo es kopi susu gula aren");
    await imageStudio.getByRole("button", { name: "Buat Gambar" }).click();
    await expect(imageStudio.getByText("Sedang membuat gambar AI…")).toBeVisible();

    // Wait for completion and preview
    await expect(imageStudio.getByText("Riwayat Gambar Lokal (1)")).toBeVisible();
    const previewImg = imageStudio.locator("img").first();
    await expect(previewImg).toBeVisible();
    expect(await previewImg.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth === 8)).toBe(true);
    await expect(imageStudio.getByText("8×6 · image/png")).toBeVisible();

    // Regenerate creates a second stored artifact
    stubMode = "valid";
    await imageStudio.getByRole("button", { name: "Buat Ulang" }).click();
    await expect(imageStudio.getByText("Riwayat Gambar Lokal (2)")).toBeVisible();
    expect(requestCount).toBe(2);
    await imageStudio.getByLabel("Cari gambar").fill("tidak ada kecocokan");
    await expect(imageStudio.getByText("Tidak ada gambar yang cocok.")).toBeVisible();
    await imageStudio.getByLabel("Cari gambar").clear();
    await expect(imageStudio.getByText("Riwayat Gambar Lokal (2)")).toBeVisible();

    // Download triggers browser download
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      imageStudio.getByRole("button", { name: "Unduh", exact: true }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^marketstudio-creative-.*\.png$/);

    // Page refresh preserves IndexedDB artifacts for Account A + Workspace A
    await page.reload();
    await page.getByRole("button", { name: "Creative Studio", exact: true }).click();
    await expect(imageStudio.getByText("Riwayat Gambar Lokal (2)")).toBeVisible();

    // Archiving requires a reason, preserves the image, and supports restoration.
    await imageStudio.getByRole("button", { name: "Arsipkan", exact: true }).click();
    let archiveDialog = page.getByRole("dialog", { name: "Arsipkan gambar" });
    await expect(archiveDialog.getByRole("button", { name: "Arsipkan" })).toBeDisabled();
    await archiveDialog.getByLabel("Alasan").fill("Tidak digunakan sementara");
    await archiveDialog.getByRole("button", { name: "Arsipkan" }).click();
    await expect(imageStudio.getByText("Riwayat Gambar Lokal (1)")).toBeVisible();
    const readStoredHistory = () => page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("marketstudio_creative_artifacts");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        return await new Promise<{ archived?: boolean; archiveHistory?: { action: string; reason: string }[] }[]>((resolve, reject) => {
          const request = db.transaction("images", "readonly").objectStore("images").getAll();
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
      } finally { db.close(); }
    });
    const storedHistory = await readStoredHistory();
    expect(storedHistory).toHaveLength(2);
    expect(storedHistory.some((item) => item.archiveHistory?.some((entry) => entry.reason === "Tidak digunakan sementara"))).toBe(true);
    await imageStudio.getByRole("tab", { name: "Arsip (1)" }).click();
    await imageStudio.getByRole("button", { name: "Pulihkan", exact: true }).click();
    const restoreDialog = page.getByRole("dialog", { name: "Pulihkan gambar" });
    await restoreDialog.getByLabel("Alasan").fill("Digunakan kembali");
    await restoreDialog.getByRole("button", { name: "Pulihkan" }).click();
    await expect(imageStudio.getByRole("tab", { name: "Aktif (2)" })).toBeVisible();
    const restoredHistory = await readStoredHistory();
    expect(restoredHistory.some((item) => item.archiveHistory?.some((entry) => entry.action === "restore" && entry.reason === "Digunakan kembali"))).toBe(true);
    await imageStudio.getByRole("tab", { name: "Aktif (2)" }).click();
    await imageStudio.getByRole("button", { name: "Arsipkan", exact: true }).click();
    archiveDialog = page.getByRole("dialog", { name: "Arsipkan gambar" });
    await archiveDialog.getByLabel("Alasan").fill("Disimpan untuk nanti");
    await archiveDialog.getByRole("button", { name: "Arsipkan" }).click();
    await expect(imageStudio.getByText("Riwayat Gambar Lokal (1)")).toBeVisible();
    await page.reload();
    await page.getByRole("button", { name: "Creative Studio", exact: true }).click();
    await expect(imageStudio.getByText("Riwayat Gambar Lokal (1)")).toBeVisible();

    // Error state preserves existing artifacts and shows alert
    stubMode = "error";
    await imageStudio.getByRole("button", { name: "Buat Konten" }).click();
    await imageStudio.getByLabel("Prompt Gambar").fill("Prompt gagal sementara");
    await imageStudio.getByRole("button", { name: "Buat Gambar" }).click();
    await expect(imageStudio.getByRole("alert")).toBeVisible();
    await expect(imageStudio.getByText("Riwayat Gambar Lokal (1)")).toBeVisible();
    await imageStudio.getByRole("button", { name: "Batal" }).click();

    // Account switching: logout A -> register B -> verify B has isolated empty partition
    await page.getByRole("button", { name: "Keluar" }).click();
    await expect(page.getByRole("heading", { name: "Masuk ke MarketStudio" })).toBeVisible();

    await registerAndOnboard(page, {
      fullName: "Pemilik B",
      businessName: "Toko Roti B",
      email: "owner-b@rotib.id",
      npwp: "01.234.567.4-902.000",
    });

    await page.getByRole("button", { name: "Creative Studio", exact: true }).click();
    await expect(imageStudio.getByText("Belum ada gambar AI tersimpan.")).toBeVisible();
    await expect(imageStudio.getByText("Poster promo es kopi susu gula aren")).toHaveCount(0);

    // Account B generates its own artifact
    stubMode = "valid";
    await imageStudio.getByRole("button", { name: "Buat Konten" }).click();
    await imageStudio.getByLabel("Prompt Gambar").fill("Foto roti sourdough hangat");
    await imageStudio.getByRole("button", { name: "Buat Gambar" }).click();
    await expect(imageStudio.getByText("Riwayat Gambar Lokal (1)")).toBeVisible();

    // Negative auth / cross-tenant isolation: Account B cannot call image endpoint on Account A's workspace
    const crossTenantStatus = await page.evaluate(async (targetWs) => {
      const res = await fetch(`/api/workspaces/${targetWs}/images/generations`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: "cross tenant probe" }),
      });
      return res.status;
    }, wsA);
    expect(crossTenantStatus).toBe(404);

    // Switch back to Account A -> verify A still has only A's artifact, not B's
    await page.getByRole("button", { name: "Keluar" }).click();
    await page.getByLabel("Email", { exact: true }).fill("owner-a@kopia.id");
    await page.getByLabel("Password", { exact: true }).fill("SandiKuat123!");
    await page.getByRole("button", { name: "Masuk", exact: true }).click();
    await expect(page.getByRole("combobox", { name: "Ruang kerja" }).locator("option:checked")).toHaveText(
      "Kedai Kopi A",
    );

    await page.getByRole("button", { name: "Creative Studio", exact: true }).click();
    await expect(imageStudio.getByText("Riwayat Gambar Lokal (1)")).toBeVisible();
    await expect(imageStudio.getByText("Poster promo es kopi susu gula aren").first()).toBeVisible();
    await expect(imageStudio.getByText("Foto roti sourdough hangat")).toHaveCount(0);

    expect(pageErrors).toEqual([]);
    expect(receivedPrompts.slice(0, 2)).toEqual([
      "Poster promo es kopi susu gula aren",
      "Poster promo es kopi susu gula aren",
    ]);
  } finally {
    await stop(backend);
    await stop(web);
    await new Promise<void>((resolveClose) => stubRouter.close(() => resolveClose()));
    rmSync(dir, { recursive: true, force: true });
  }
});
