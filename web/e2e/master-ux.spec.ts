import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, test } from "@playwright/test";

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

test("master UX: cookie persistence, adaptive onboarding, contextual nav, 6 business submenus, FEFO, themes & responsive", async ({
  page,
}) => {
  const dir = mkdtempSync(join(tmpdir(), "ms-master-ux-"));
  const db = join(dir, "business.sqlite3");
  const identities = join(dir, "identities.json");
  writeFileSync(identities, JSON.stringify({ "ux-tester": randomBytes(32).toString("hex") }), { mode: 0o600 });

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

    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));

    await page.goto(origin);
    await expect(page.getByRole("heading", { name: "Kelola usaha dalam satu ruang kerja." })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Empat Studio untuk usaha" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Masuk" }).first()).toHaveAttribute("href", "/login");
    await page.goto(`${origin}/admin`);
    await expect(page.getByRole("alert").filter({ hasText: "Masuk untuk mengakses administrasi." })).toBeVisible();
    await page.goto(`${origin}/register`);
    await expect(page.getByRole("heading", { name: "Daftar Akun Baru" })).toBeVisible();
    await page.goto(`${origin}/login`);
    await expect(page.getByRole("button", { name: "Daftar", exact: true })).toBeVisible();
    await page.goto(`${origin}/app`);
    await page.getByRole("button", { name: "Daftar", exact: true }).click();
    await page.getByLabel("Nama Lengkap").fill("Ivano Wisnu");
    await page.getByLabel("Nama Usaha").fill("Bakso Suka Rasa");
    await page.getByLabel("NPWP (15 atau 16 Digit)").fill("01.234.567.4-901.000");
    await page.getByLabel("Alamat Email").fill("ivano@bakso.id");
    await page.getByLabel("Kata Sandi").fill("SandiKuat123!");
    await page.getByRole("button", { name: "Buat Akun" }).click();

    await expect(page.getByRole("heading", { name: "Verifikasi Alamat Email" })).toBeVisible();
    await page.getByRole("button", { name: "Verifikasi & Lanjutkan" }).click();

    // Reload BEFORE onboarding -> should stay on Onboarding with Nama Usaha preserved!
    await expect(page.getByRole("heading", { name: "Onboarding Profil Usaha" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { name: "Onboarding Profil Usaha" })).toBeVisible();
    await expect(page.getByLabel("Nama Usaha / Bisnis")).toHaveValue("Bakso Suka Rasa");
    await page.getByLabel("Kategori Usaha").fill("F&B / Kuliner");
    await page.getByLabel(/Produksi \/ Racikan/).check();
    await page.getByLabel(/Bahan Baku/).check();
    await page.getByLabel(/Kedaluwarsa \(FEFO\)/).check();
    await page.getByRole("button", { name: "Selesaikan Onboarding Usaha" }).click();

    await expect(page.getByRole("heading", { name: "Ringkasan Usaha" })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Ruang kerja", exact: true }).locator("option:checked")).toHaveText(
      "Bakso Suka Rasa",
    );

    // A stale cached identity and a malformed successful response cannot restore a session.
    await page.route("**/api/auth/session", (route) => route.fulfill({ status: 200, body: "not JSON" }));
    await page.reload();
    await expect(page.getByRole("heading", { name: "Masuk ke MarketStudio" })).toBeVisible();
    await expect(page.getByText("Respons server tidak valid. Coba lagi.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Ringkasan Usaha" })).toHaveCount(0);
    await page.unroute("**/api/auth/session");
    await page.reload();
    await expect(page.getByRole("heading", { name: "Ringkasan Usaha" })).toBeVisible();

    // Verify raw session token is NEVER stored in localStorage or sessionStorage
    const storageCheck = await page.evaluate(() => ({
      ls: localStorage.getItem("marketstudio.session"),
      ss: sessionStorage.getItem("marketstudio.session"),
    }));
    expect(storageCheck.ls).toBeNull();
    expect(JSON.parse(storageCheck.ss ?? "{}")).not.toHaveProperty("token");

    // Verify HttpOnly session cookie persistence across cleared sessionStorage + reload
    await page.evaluate(() => sessionStorage.clear());
    await page.reload();
    await expect(page.getByRole("heading", { name: "Ringkasan Usaha" })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Ruang kerja", exact: true }).locator("option:checked")).toHaveText(
      "Bakso Suka Rasa",
    );

    // Verify contextual nested navigation: Business Studio submenu visible, Intelligence hidden
    const bizSub = page.getByRole("group", { name: "Submenu Business Studio" });
    await expect(bizSub).toBeVisible();
    await expect(page.getByRole("group", { name: "Submenu Intelligence Studio" })).toHaveCount(0);

    // 1. Produk & Jasa submenu
    await bizSub.getByRole("button", { name: "Produk & Jasa" }).click();
    await expect(page.getByRole("heading", { name: "Produk & Jasa" })).toBeVisible();
    await page.getByRole("button", { name: "Tambah Produk / Jasa" }).click();
    const productDialog = page.getByRole("dialog", { name: "Tambah Produk / Jasa Baru" });
    await productDialog.getByLabel("Nama produk / layanan").fill("Daging Sapi Segar");
    await productDialog.getByLabel("Satuan", { exact: true }).fill("kg");
    await productDialog.getByLabel("Harga jual per satuan (Rp)").fill("140000");
    await productDialog.getByRole("button", { name: "Simpan produk" }).click();
    await expect(page.getByText("Daging Sapi Segar").first()).toBeVisible();

    // Archiving and restoring require an audited reason and preserve the product.
    await page.getByRole("button", { name: "Arsipkan", exact: true }).click();
    const archiveDialog = page.getByRole("dialog", { name: "Arsipkan Daging Sapi Segar" });
    await expect(archiveDialog.getByRole("button", { name: "Arsipkan" })).toBeDisabled();
    await archiveDialog.getByLabel("Alasan").fill("Tidak dijual sementara");
    await archiveDialog.getByRole("button", { name: "Arsipkan" }).click();
    await expect(archiveDialog).toHaveCount(0);
    await page.getByRole("tab", { name: /Arsip \(1\)/ }).click();
    await page.getByRole("button", { name: "Pulihkan", exact: true }).click();
    const restoreDialog = page.getByRole("dialog", { name: "Pulihkan Daging Sapi Segar" });
    await restoreDialog.getByLabel("Alasan").fill("Dijual kembali");
    await restoreDialog.getByRole("button", { name: "Pulihkan" }).click();
    await expect(restoreDialog).toHaveCount(0);
    await page.getByRole("tab", { name: /Aktif \(1\)/ }).click();
    await expect(page.getByText("Daging Sapi Segar").first()).toBeVisible();

    // 2. Pembelian submenu with FEFO expiry date
    await bizSub.getByRole("button", { name: "Pembelian" }).click();
    await expect(page.getByRole("heading", { name: "Pembelian Stok & Bahan" })).toBeVisible();
    await page.getByRole("button", { name: /^Catat Pembelian/ }).click();
    const purchaseDialog = page.getByRole("dialog", { name: /^Catat Pembelian/ });
    await purchaseDialog.getByLabel("Jumlah").fill("5");
    await purchaseDialog.getByLabel("Total biaya (Rp)").fill("500000");
    await purchaseDialog.getByLabel("Tanggal Kedaluwarsa (FEFO, opsional)").fill("2026-12-20");
    await purchaseDialog.getByRole("button", { name: "Catat pembelian" }).click();
    await expect(purchaseDialog).toHaveCount(0);

    // 3. Penjualan submenu
    await bizSub.getByRole("button", { name: "Penjualan" }).click();
    await expect(page.getByRole("heading", { name: "Penjualan", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Catat Penjualan", exact: true }).click();
    const saleDialog = page.getByRole("dialog", { name: "Catat Penjualan Tunai" });
    await saleDialog.getByLabel("Jumlah").fill("2");
    await saleDialog.getByLabel("Total penjualan (Rp)").fill("280000");
    await saleDialog.getByRole("button", { name: "Catat penjualan" }).click();
    await expect(saleDialog).toHaveCount(0);

    // 4. Persediaan FEFO submenu
    await bizSub.getByRole("button", { name: "Persediaan" }).click();
    await expect(page.getByRole("heading", { name: "Persediaan (FEFO)" })).toBeVisible();
    await expect(page.getByText("2026-12-20")).toBeVisible();

    // 5. Keuangan submenu
    await bizSub.getByRole("button", { name: "Keuangan" }).click();
    await expect(page.getByRole("heading", { name: "Keuangan & Arus Kas" })).toBeVisible();
    await expect(page.getByText("Belum dinilai").first()).toBeVisible();

    // 6. Back to Ringkasan Bento + screenshot desktop
    await bizSub.getByRole("button", { name: "Ringkasan" }).click();
    await expect(page.getByRole("heading", { name: "Ringkasan Usaha" })).toBeVisible();
    await expect(page.getByText("Daging Sapi Segar").first()).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.screenshot({ path: "/tmp/ms-master-1440.png", fullPage: true });

    // Intelligence has no manual submenu; simulation belongs to Business.
    await page.getByRole("button", { name: "Intelligence Studio" }).click();
    await expect(page.getByRole("group", { name: "Submenu Intelligence Studio" })).toHaveCount(0);
    await expect(page.getByRole("group", { name: "Submenu Business Studio" })).toHaveCount(0);
    await page.getByRole("link", { name: "Business Studio", exact: true }).click();
    await page.getByRole("button", { name: "Simulasi Harga & BEP" }).click();
    await page.getByRole("button", { name: "Hitung Simulasi" }).click();
    await expect(page.getByText(/Mode Simulasi/)).toBeVisible();

    await expect(page.getByRole("button", { name: "Commerce Studio" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Social Studio" })).toHaveCount(0);

    // Glossary / Bantuan Drawer
    await page.getByRole("button", { name: "Bantuan" }).click();
    await expect(page.getByRole("dialog", { name: /Panduan Istilah/ })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: /Panduan Istilah/ })).toHaveCount(0);

    // Quick Search (Ctrl+K) + Tab focus trap + expanded index (studios + offerings)
    await page.keyboard.press("Control+k");
    const searchDialog = page.getByRole("dialog", { name: "Pencarian cepat" });
    await expect(searchDialog).toBeVisible();
    await expect(searchDialog.getByRole("button", { name: /Creative Studio/ }).first()).toBeVisible();
    await expect(searchDialog.getByRole("button", { name: /Daging Sapi Segar/ })).toBeVisible();
    await page.keyboard.press("Shift+Tab");
    const activeInsideModal = await searchDialog.evaluate((el) => el.contains(document.activeElement));
    expect(activeInsideModal).toBe(true);
    await page.keyboard.press("Escape");

    // Adaptive capability flags: disabling inventory/raw/production hides Pembelian & Persediaan submenus
    await page.getByRole("button", { name: "Pengaturan" }).click();
    await page.getByLabel("Produksi / Racikan").uncheck();
    await page.getByLabel("Pelacakan Persediaan").uncheck();
    await page.getByLabel("Kelola Bahan Baku").uncheck();
    await page.getByRole("button", { name: "Simpan Pengaturan Adaptif" }).click();
    await expect(page.getByText(/Pengaturan kapabilitas adaptif berhasil disimpan/)).toBeVisible();
    await page.getByRole("link", { name: "Business Studio", exact: true }).click();
    await expect(bizSub.getByRole("button", { name: "Pembelian" })).toHaveCount(0);
    await expect(bizSub.getByRole("button", { name: "Persediaan" })).toHaveCount(0);

    // Re-enable capabilities & test theme presets + dark mode
    await page.getByRole("button", { name: "Pengaturan" }).click();
    await page.getByLabel("Pelacakan Persediaan").check();
    await page.getByRole("button", { name: "Simpan Pengaturan Adaptif" }).click();
    await expect(page.getByText(/Pengaturan kapabilitas adaptif berhasil disimpan/)).toBeVisible();
    await page.getByRole("button", { name: /Monochrome Coffee/ }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme-preset", "ocean-blue");
    await page.getByRole("button", { name: "Batalkan", exact: true }).click();
    await expect(page.getByRole("button", { name: /Ocean Blue/ })).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: /Monochrome Coffee/ }).click();
    await page.getByRole("button", { name: "Terapkan tema" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme-preset", "monochrome-coffee");
    await page.getByRole("button", { name: /Pastel Bloom/ }).click();
    await page.getByRole("button", { name: "Terapkan tema" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme-preset", "pastel-bloom");
    await page.getByRole("button", { name: /Ocean Blue/ }).click();
    await page.getByRole("button", { name: "Terapkan tema" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme-preset", "ocean-blue");
    await page.getByRole("button", { name: "Gelap", exact: true }).click();
    await page.getByRole("button", { name: "Terapkan tema" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme-mode", "dark");
    await page.getByLabel("Warna utama").fill("#254a77");
    await page.getByLabel("Warna aksen").fill("#aa6633");
    await expect(page.getByLabel("Pratinjau tema")).toContainText("Spreadsheet");
    await expect(page.locator("html")).not.toHaveCSS("--primary", "#254a77");
    await page.getByRole("button", { name: "Terapkan tema" }).click();
    await expect(page.locator("html")).toHaveCSS("--primary", "#254a77");
    await page.getByRole("button", { name: "Reset pilihan" }).click();
    await page.getByRole("button", { name: "Gelap", exact: true }).click();
    await page.getByRole("button", { name: "Terapkan tema" }).click();

    // Back to Ringkasan in Dark mode & capture screenshot
    await page.getByRole("link", { name: "Business Studio", exact: true }).click();
    await page.screenshot({ path: "/tmp/ms-master-dark-1440.png", fullPage: true });
    await page.getByRole("button", { name: "Ganti ke mode terang" }).click();

    // Responsive 1024, 768, 390 + mobile drawer check
    for (const width of [1024, 768, 390]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    }
    await page.getByRole("button", { name: "Buka menu navigasi" }).click();
    await page.waitForTimeout(250);
    await page.screenshot({ path: "/tmp/ms-master-390-drawer.png", fullPage: true });
    await page.keyboard.press("Escape");
    await expect(page.locator(".sidebar-backdrop")).toBeHidden();
    await page.waitForTimeout(250);
    await page.screenshot({ path: "/tmp/ms-master-390.png", fullPage: true });

    expect(errors).toEqual([]);
  } finally {
    await stop(backend);
    await stop(web);
    rmSync(dir, { recursive: true, force: true });
  }
});
