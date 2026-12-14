import { spawn, execFileSync, type ChildProcess } from "node:child_process";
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
      socket.close((error) => error ? reject(error) : resolvePort(address.port));
    });
  });
}

async function stop(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((done) => { child.once("exit", () => done()); child.kill("SIGTERM"); });
}

test("provisioned administrator reaches protected overview without a workspace", async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), "ms-admin-browser-"));
  const db = join(dir, "admin.sqlite3");
  const identities = join(dir, "identities.json");
  writeFileSync(identities, JSON.stringify({ "admin-test": randomBytes(32).toString("hex") }), { mode: 0o600 });
  execFileSync(python, ["-c", "import sys; from app.db import init_db; from app.service import BaselineService; p=sys.argv[1]; init_db(db_path=p); s=BaselineService(p); a=s.provision_admin_user(full_name='Demo Admin',email='admin@example.test',password='SandiKuat123!'); s.provision_super_admin(a['user_id']); u=s.provision_admin_user(full_name='Demo User',email='user@example.test',password='SandiKuat123!'); s.create_workspace({'name':'Toko Uji','business_type':'goods'},actor=u['user_id']); s.set_user_entitlement(a['user_id'],u['user_id'],'ai.chat',False,'Uji'); s.set_user_entitlement(a['user_id'],u['user_id'],'creative.generate',False,'Uji'); s.set_user_entitlement(a['user_id'],u['user_id'],'creative.read',False,'Uji'); s.set_user_entitlement(a['user_id'],u['user_id'],'products.read',False,'Uji'); s.set_user_entitlement(a['user_id'],u['user_id'],'products.write',False,'Uji'); z=s.provision_admin_user(full_name='Demo Tulis',email='writeonly@example.test',password='SandiKuat123!'); s.create_workspace({'name':'Toko Tulis','business_type':'goods'},actor=z['user_id']); s.set_user_entitlement(a['user_id'],z['user_id'],'products.read',False,'Uji'); x=s.provision_admin_user(full_name='Demo Tanpa Lembar',email='nosheet@example.test',password='SandiKuat123!'); _, w=s.create_workspace({'name':'Toko Tanpa Lembar','business_type':'goods'},actor=x['user_id']); s.create_offering(w['workspace_id'],x['user_id'],{'name':'Produk Terbatas','offering_type':'goods','unit':'pcs','unit_price_idr':1000}); s.set_user_entitlement(a['user_id'],x['user_id'],'finance.read',False,'Uji'); s.set_user_entitlement(a['user_id'],x['user_id'],'inventory.read',False,'Uji'); s.set_user_entitlement(a['user_id'],x['user_id'],'spreadsheet.read',False,'Uji'); s.set_user_entitlement(a['user_id'],x['user_id'],'creative.write',False,'Uji'); s.close()", db], { cwd: root });
  const webPort = await freePort();
  const apiPort = await freePort();
  const env = { ...process.env, MARKETSTUDIO_ENV: "test", MARKETSTUDIO_V3_SQLITE: db, MARKETSTUDIO_V3_IDENTITIES: identities, MARKETSTUDIO_V3_API_PORT: String(apiPort) };
  const totpSecret = execFileSync(python, ["-c", "import base64,secrets; print(base64.b32encode(secrets.token_bytes(20)).decode())"], { encoding: "utf8" }).trim();
  const backendEnv = { ...env, MARKETSTUDIO_ADMIN_TOTP_SECRET: totpSecret };
  const backend = spawn(python, ["-m", "uvicorn", "app.v3:app", "--host", "127.0.0.1", "--port", String(apiPort)], { cwd: root, env: backendEnv, stdio: "ignore" });
  const web = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start",
    "--hostname", "127.0.0.1", "--port", String(webPort)], { env, stdio: "ignore" });
  const origin = `http://127.0.0.1:${webPort}`;
  try {
    await expect.poll(async () => (await fetch(`http://127.0.0.1:${apiPort}/health`).catch(() => undefined))?.status).toBe(200);
    await expect.poll(async () => (await fetch(`${origin}/login`).catch(() => undefined))?.status, { timeout: 10_000 }).toBe(200);
    await page.goto(`${origin}/login`);
    await page.getByLabel("Email", { exact: true }).fill("admin@example.test");
    await page.getByLabel("Password", { exact: true }).fill("SandiKuat123!");
    await page.getByRole("button", { name: "Masuk", exact: true }).click();
    const authenticator = page.getByLabel("Kode authenticator administrator");
    await expect(authenticator).toBeVisible();
    const code = execFileSync(python, ["-c", "import time; from app.admin_auth import _totp,admin_totp_secret; print(_totp(admin_totp_secret(), int(time.time())//30))"],
      { cwd: root, env: backendEnv, encoding: "utf8" }).trim();
    await authenticator.fill(code);
    await page.getByRole("button", { name: "Masuk", exact: true }).click();
    await expect(page).toHaveURL(`${origin}/admin`);
    await expect(page.getByRole("heading", { name: "Ringkasan Sistem" })).toBeVisible();
    await expect(page.getByText("Chat: Belum")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Onboarding Profil Usaha" })).toHaveCount(0);
    await page.getByRole("link", { name: "Pengguna", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Pengguna & Hak Akses" })).toBeVisible();
    await expect(page.getByText("a***@example.test")).toBeVisible();
    await page.getByRole("button", { name: "Hak akses Demo Admin" }).click();
    const entitlementEditor = page.getByRole("complementary", { name: "Hak akses Demo Admin" });
    await expect(entitlementEditor.getByLabel(/Asisten AI Chat/)).toBeChecked();
    await entitlementEditor.getByLabel(/Asisten AI Chat/).uncheck();
    await entitlementEditor.getByLabel(/Alasan Audit Perubahan/).fill("Uji akses browser");
    await entitlementEditor.getByRole("button", { name: /Simpan \(1 perubahan\)/ }).click();
    await expect(entitlementEditor.getByText(/perubahan hak akses disimpan dan dicatat dalam audit/)).toBeVisible();
    await expect(entitlementEditor.getByLabel(/Asisten AI Chat/)).not.toBeChecked();
    await entitlementEditor.getByRole("button", { name: "Tutup panel hak akses" }).click();
    await page.getByRole("button", { name: "Hak akses Demo User" }).click();
    const userEditor = page.getByRole("complementary", { name: "Hak akses Demo User" });
    await expect(userEditor.getByText(/Toko Uji/)).toBeVisible();
    await userEditor.getByRole("button", { name: "Tutup panel hak akses" }).click();
    await page.getByLabel("Peran Sistem").selectOption("SUPER_ADMIN");
    await page.getByRole("button", { name: "Terapkan Filter", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "1 pengguna ditemukan" })).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: "Demo User" })).toHaveCount(0);
    await page.getByLabel("Peran Sistem").selectOption("");
    await page.getByLabel("Cari nama atau ID pengguna").fill("Tidak Ada");
    await page.getByRole("button", { name: "Terapkan Filter", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "0 pengguna ditemukan" })).toBeVisible();
    await page.getByRole("link", { name: "Ringkasan Sistem" }).first().click();
    await page.getByRole("link", { name: "Usaha", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Manajemen Usaha", exact: true })).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: "Toko Uji" })).toBeVisible();
    await page.getByRole("button", { name: "Anggota Toko Uji", exact: true }).click();
    const members = page.getByRole("complementary", { name: "Anggota Toko Uji" });
    await expect(members.getByText(/Demo User/)).toBeVisible();
    await members.getByRole("button", { name: "Tutup panel anggota" }).click();

    await page.getByRole("link", { name: "Monitoring Teknis", exact: true }).first().click();
    await expect(page.getByRole("heading", { name: /Monitoring Teknis/ })).toBeVisible();
    await expect(page.getByText("Terjangkau", { exact: true })).toHaveCount(2);
    await expect(page.getByText("Pemantauan Provider AI", { exact: true }).locator(".."))
      .toContainText("Belum dikonfigurasi");
    await page.getByRole("link", { name: "Keamanan AI", exact: true }).click();
    await expect(page.getByRole("heading", { name: /Keamanan & Kebijakan AI/ })).toBeVisible();
    await expect(page.getByText("Lingkungan nonpublik")).toBeVisible();
    await expect(page.getByText("Belum dikonfigurasi", { exact: true }).first()).toBeVisible();
    await page.route("**/admin/ai-config/test", async (route) => {
      if (route.request().postDataJSON().service !== "message") return route.continue();
      await route.fulfill({ json: { item: {
        reachable: true,
        message: "Endpoint merespons.",
        capability_status: {
          chat: { configured: true, enabled: true, model_available: true },
          vision: { configured: true, enabled: true, model_available: false },
        },
      } } });
    });
    await page.getByRole("link", { name: "Layanan AI & Pengaturan" }).click();
    await expect(page.getByRole("heading", { name: /Layanan AI & Pengaturan Sistem/ })).toBeVisible();
    const fallback = page.locator("section").filter({ has: page.getByRole("heading", { name: "Provider Cadangan Chat" }) }).last();
    const saveProvider = fallback.getByRole("button", { name: "Simpan Konfigurasi" });
    await expect(saveProvider).toBeDisabled();
    await fallback.getByLabel("Base URL Endpoint").fill("https://ai.example.test/v1");
    await fallback.getByLabel("Model ID Aktif").fill("fixture-chat-fallback");
    await fallback.getByLabel("Alasan perubahan konfigurasi").fill("Uji pengaturan provider melalui admin");
    await fallback.getByLabel("Konfirmasi perubahan konfigurasi").check();
    await saveProvider.click();
    await expect(fallback.getByRole("status").filter({ hasText: "Konfigurasi provider berhasil disimpan." })).toBeVisible();
    const vision = page.getByRole("listitem").filter({ hasText: "Analisis gambar" });
    await expect(vision.getByText("Layanan pesan · Pemahaman foto")).toBeVisible();
    await expect(vision.getByText("Model aktif tidak tercantum. Inferensi belum diuji.")).toBeVisible();
    const chat = page.getByRole("listitem").filter({ hasText: "Chat asisten" });
    await expect(chat.getByText("Model aktif tercantum. Inferensi belum diuji.")).toBeVisible();
    await expect(vision.getByLabel("Model vision (wajib diisi untuk analisis foto)")).toBeVisible();
    await vision.getByLabel("Model vision (wajib diisi untuk analisis foto)").fill("fixture-vision");
    await vision.getByLabel("Alasan audit").fill("Verifikasi penyimpanan model vision");
    await vision.getByLabel("Konfirmasi perubahan model").check();
    await vision.getByRole("button", { name: "Simpan model" }).click();
    await expect(vision.getByPlaceholder("fixture-vision")).toBeVisible();
    await page.reload();
    await expect(fallback.getByLabel("Model ID Aktif")).toHaveValue("fixture-chat-fallback");
    await expect(vision.getByPlaceholder("fixture-vision")).toBeVisible();
    const quota = page.getByRole("region", { name: "Kuota harian AI" });
    const targetUser = execFileSync(python, ["-c",
      `import sqlite3,sys; print(sqlite3.connect(sys.argv[1]).execute("SELECT user_id FROM users WHERE email = 'user@example.test'").fetchone()[0])`, db],
      { cwd: root, encoding: "utf8" }).trim();
    await quota.getByLabel("ID pengguna").fill(targetUser);
    await quota.getByLabel("Batas harian khusus").fill("2");
    await quota.getByLabel("Alasan perubahan kuota").fill("Uji kuota poster");
    await quota.getByLabel("Konfirmasi perubahan kuota").check();
    await quota.getByRole("button", { name: "Simpan kuota" }).click();
    await expect(quota.getByRole("status")).toHaveText("Kuota harian tersimpan.");
    await page.reload();
    await quota.getByLabel("ID pengguna").fill(targetUser);
    await expect(quota.getByText(/Batas saat ini 2 per hari/)).toBeVisible();
    await page.getByRole("tab", { name: "Pengaturan Runtime" }).click();
    await expect(page.getByText("Registrasi Efektif", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Simpan pengaturan" })).toBeEnabled();
    await page.getByRole("link", { name: "Aktivitas & Audit" }).click();
    await expect(page).toHaveURL(`${origin}/admin/logs`);
    await expect(page.getByRole("heading", { name: "Aktivitas & Audit" })).toBeVisible();
    await page.getByRole("combobox", { name: /Kategori/ }).selectOption("security");
    await page.getByRole("button", { name: "Terapkan Filter", exact: true }).click();
    await expect(page.getByText("security.entitlement_updated").first()).toBeVisible();
    await page.getByLabel("Aksi", { exact: true }).fill("security.entitlement_updated");
    await page.getByRole("button", { name: "Terapkan Filter", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "peristiwa audit" })).toBeVisible();
    await expect(page.getByText("security.entitlement_updated").first()).toBeVisible();
    await page.getByLabel("ID Target Pengguna").fill("usr_tidak_ada");
    await page.getByRole("button", { name: "Terapkan Filter", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "0 peristiwa audit" })).toBeVisible();
    await page.getByLabel("ID Target Pengguna").fill("");
    await page.getByLabel("Mulai", { exact: true }).fill("2100-01-01T00:00");
    await page.getByRole("button", { name: "Terapkan Filter", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "0 peristiwa audit" })).toBeVisible();
    await page.getByRole("button", { name: "Keluar" }).click();
    await expect(page).toHaveURL(`${origin}/login`);
    await expect(page.getByRole("heading", { name: "Masuk ke MarketStudio" })).toBeVisible();
    expect(await page.evaluate(async () => (await fetch("/api/admin/overview")).status)).toBe(401);
    await page.getByLabel("Email", { exact: true }).fill("user@example.test");
    await page.getByLabel("Password", { exact: true }).fill("SandiKuat123!");
    await page.getByRole("button", { name: "Masuk", exact: true }).click();
    await expect(page).toHaveURL(`${origin}/app`);
    for (const path of ["ai-config", "ai-capabilities", "ai-quota"]) {
      expect((await page.request.get(`${origin}/api/admin/${path}`)).status()).toBe(403);
    }
    const sidebar = page.getByLabel("Navigasi utama");
    await expect(page.getByRole("button", { name: "Desain & Promosi", exact: true })).toHaveCount(0);
    await sidebar.getByRole("button", { name: "Asisten AI", exact: true }).click();
    await expect(page.getByText("AI belum tersedia pada lingkungan ini.")).toBeVisible();
    await expect(sidebar.getByRole("button", { name: "Produk & Jasa", exact: true })).toHaveCount(0);
    await expect(sidebar.getByRole("button", { name: "Pembelian", exact: true })).toHaveCount(0);
    await expect(sidebar.getByRole("button", { name: "Persediaan", exact: true })).toHaveCount(0);
    await page.getByRole("link", { name: "Spreadsheet", exact: true }).click();
    await expect(page.getByRole("button", { name: "Simpan lembar kerja" })).toBeVisible();
    await page.getByRole("button", { name: "Akun dan pengalih usaha" }).click();
    await page.getByRole("menuitem", { name: "Keluar" }).click();
    await expect(page).toHaveURL(`${origin}/login`);
    await page.getByLabel("Email", { exact: true }).fill("nosheet@example.test");
    await page.getByLabel("Password", { exact: true }).fill("SandiKuat123!");
    await page.getByRole("button", { name: "Masuk", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Ringkasan Usaha" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Spreadsheet", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Produk & Jasa", exact: true }).click();
    await expect(sidebar.getByRole("button", { name: "Persediaan", exact: true })).toHaveCount(0);
    await expect(sidebar.getByRole("button", { name: "Pembelian", exact: true })).toBeVisible();
    const productRow = page.getByRole("row").filter({ hasText: "Produk Terbatas" });
    await expect(productRow).toBeVisible();
    await expect(productRow.getByText("Akses dibatasi", { exact: true })).toHaveCount(2);

    await page.getByRole("button", { name: "Desain & Promosi", exact: true }).click();
    await expect(page.getByText("Daftar Draft Creative")).toBeVisible();
    await expect(page.getByText("Buat Draft Poster Promosi")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Pratinjau SVG" })).toHaveCount(0);
    await page.goto(`${origin}/worksheet`);
    await expect(page.getByText("Akun ini tidak memiliki akses ke lembar kerja.")).toBeVisible();
    await page.goto(`${origin}/app`);
    await page.getByRole("button", { name: "Akun dan pengalih usaha" }).click();
    await page.getByRole("menuitem", { name: "Keluar" }).click();
    await expect(page).toHaveURL(`${origin}/login`);
    await page.getByLabel("Email", { exact: true }).fill("writeonly@example.test");
    await page.getByLabel("Password", { exact: true }).fill("SandiKuat123!");
    await page.getByRole("button", { name: "Masuk", exact: true }).click();
    await page.getByRole("button", { name: "Produk & Jasa", exact: true }).click();
    await expect(page.getByText("Anda dapat menambah produk, tetapi tidak memiliki akses untuk melihat katalog.")).toBeVisible();
    await expect(page.getByRole("table")).toHaveCount(0);
    await page.getByRole("button", { name: "Tambah Produk / Jasa", exact: true }).first().click();
    const addProduct = page.getByRole("dialog", { name: "Tambah Produk / Jasa Baru" });
    await addProduct.getByLabel("Nama produk / layanan").fill("Barang Tulis");
    await addProduct.getByLabel("Satuan", { exact: true }).fill("pcs");
    await addProduct.getByLabel("Harga jual (Rp)").fill("1000");
    await addProduct.getByRole("button", { name: "Selanjutnya" }).click();
    await addProduct.getByRole("button", { name: "Simpan Produk" }).click();
    await expect(addProduct).toHaveCount(0);

  } finally {
    await stop(web);
    await stop(backend);
    rmSync(dir, { recursive: true, force: true });
  }
});
