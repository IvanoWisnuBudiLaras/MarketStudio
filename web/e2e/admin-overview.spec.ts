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
  const backend = spawn(python, ["-m", "uvicorn", "app.v3:app", "--host", "127.0.0.1", "--port", String(apiPort)], { cwd: root, env, stdio: "ignore" });
  const web = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(webPort)], { env, stdio: "ignore" });
  const origin = `http://127.0.0.1:${webPort}`;
  try {
    await expect.poll(async () => (await fetch(`http://127.0.0.1:${apiPort}/health`).catch(() => undefined))?.status).toBe(200);
    await expect.poll(async () => (await fetch(origin).catch(() => undefined))?.status).toBe(200);
    await page.goto(`${origin}/login`);
    await page.getByLabel("Email", { exact: true }).fill("admin@example.test");
    await page.getByLabel("Password", { exact: true }).fill("SandiKuat123!");
    await page.getByRole("button", { name: "Masuk", exact: true }).click();
    await expect(page).toHaveURL(`${origin}/admin`);
    await expect(page.getByRole("heading", { name: "MarketStudio Administration" })).toBeVisible();
    await expect(page.getByText("Not configured", { exact: false })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Onboarding Profil Usaha" })).toHaveCount(0);
    await page.getByRole("link", { name: "Pengguna", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Pengguna dan Hak Akses" })).toBeVisible();
    await expect(page.getByText("a***@example.test")).toBeVisible();
    await page.getByRole("button", { name: "Hak akses Demo Admin" }).click();
    const entitlementEditor = page.getByRole("region", { name: "Hak akses Demo Admin" });
    await expect(entitlementEditor.getByText("ai.chat: Diizinkan")).toBeVisible();
    await entitlementEditor.getByLabel("Alasan").fill("Uji akses browser");
    await entitlementEditor.getByRole("button", { name: "Simpan hak akses" }).click();
    await expect(entitlementEditor.getByText("Hak akses disimpan dan dicatat dalam audit.")).toBeVisible();
    await expect(entitlementEditor.getByText("ai.chat: Ditolak")).toBeVisible();
    await entitlementEditor.getByRole("button", { name: "Tutup" }).click();
    await page.getByRole("button", { name: "Hak akses Demo User" }).click();
    const userEditor = page.getByRole("region", { name: "Hak akses Demo User" });
    await expect(userEditor.getByText(/Toko Uji/)).toBeVisible();
    await userEditor.getByRole("button", { name: "Tutup" }).click();
    await page.getByRole("combobox", { name: "Role", exact: true }).selectOption("SUPER_ADMIN");
    await page.getByRole("button", { name: "Cari", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "1 pengguna" })).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: "Demo User" })).toHaveCount(0);
    await page.getByRole("combobox", { name: "Role", exact: true }).selectOption("");
    await page.getByLabel("Cari nama atau ID").fill("Tidak Ada");
    await page.getByRole("button", { name: "Cari", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "0 pengguna" })).toBeVisible();
    await page.getByRole("link", { name: "Overview" }).click();
    await page.getByRole("link", { name: "Tenant", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Tenant", exact: true })).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: "Toko Uji" })).toBeVisible();
    await page.getByRole("button", { name: "Anggota Toko Uji", exact: true }).click();
    const members = page.getByRole("region", { name: "Anggota Toko Uji" });
    await expect(members.getByText(/Demo User · owner · active/)).toBeVisible();

    await page.getByRole("link", { name: "Overview" }).click();
    await page.getByRole("link", { name: "Kesehatan", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Kesehatan Sistem" })).toBeVisible();
    await expect(page.getByText("Terjangkau", { exact: true })).toHaveCount(2);
    await expect(page.getByText("Not configured", { exact: true })).toHaveCount(2);
    await page.getByRole("link", { name: "Overview" }).click();
    await page.getByRole("link", { name: "Keamanan AI", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Keamanan AI" })).toBeVisible();
    await expect(page.getByText("Lingkungan nonpublik")).toBeVisible();
    await expect(page.getByText("Not configured", { exact: true })).toBeVisible();
    await page.getByRole("link", { name: "Overview" }).click();
    await page.getByRole("link", { name: "Pengaturan Sistem" }).click();
    await expect(page.getByRole("heading", { name: "Pengaturan Sistem" })).toBeVisible();
    await expect(page.getByText("Registrasi", { exact: true })).toBeVisible();
    await expect(page.getByText("Pengaturan ini dibaca dari konfigurasi server dan tidak dapat diubah melalui halaman ini.")).toBeVisible();
    await page.getByRole("link", { name: "Overview" }).click();
    await page.getByRole("link", { name: "Log Center" }).click();
    await page.getByLabel("Kategori").selectOption("security");
    await page.getByRole("button", { name: "Filter", exact: true }).click();
    await expect(page.getByText("security.entitlement_updated").first()).toBeVisible();
    await page.getByLabel("Aksi", { exact: true }).fill("security.entitlement_updated");
    await page.getByRole("button", { name: "Filter", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "peristiwa audit" })).toBeVisible();
    await expect(page.getByText("security.entitlement_updated").first()).toBeVisible();
    await page.getByLabel("ID target pengguna").fill("usr_tidak_ada");
    await page.getByRole("button", { name: "Filter", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "0 peristiwa audit" })).toBeVisible();
    await page.getByLabel("ID target pengguna").fill("");
    await page.getByLabel("Mulai", { exact: true }).fill("2100-01-01T00:00");
    await page.getByRole("button", { name: "Filter", exact: true }).click();
    await expect(page.getByRole("status").filter({ hasText: "0 peristiwa audit" })).toBeVisible();
    await page.getByRole("link", { name: "Overview" }).click();
    await page.getByRole("button", { name: "Keluar" }).click();
    await expect(page).toHaveURL(`${origin}/login`);
    await expect(page.getByRole("heading", { name: "Masuk ke MarketStudio" })).toBeVisible();
    expect(await page.evaluate(async () => (await fetch("/api/admin/overview")).status)).toBe(401);
    await page.getByLabel("Email", { exact: true }).fill("user@example.test");
    await page.getByLabel("Password", { exact: true }).fill("SandiKuat123!");
    await page.getByRole("button", { name: "Masuk", exact: true }).click();
    await expect(page).toHaveURL(`${origin}/app`);
    await expect(page.getByRole("button", { name: "Creative Studio", exact: true })).toHaveCount(0);
    await page.getByRole("button", { name: "Intelligence Studio" }).click();
    await expect(page.getByText("AI belum tersedia pada lingkungan ini.")).toBeVisible();
    await page.getByRole("link", { name: "Business Studio", exact: true }).click();
    await expect(page.getByRole("group", { name: "Submenu Business Studio" }).getByRole("button", { name: "Produk & Jasa" })).toHaveCount(0);
    await expect(page.getByRole("group", { name: "Submenu Business Studio" }).getByRole("button", { name: "Pembelian", exact: true })).toHaveCount(0);
    await expect(page.getByRole("group", { name: "Submenu Business Studio" }).getByRole("button", { name: "Persediaan", exact: true })).toHaveCount(0);
    await page.getByRole("link", { name: "Spreadsheet Studio", exact: true }).click();
    await expect(page.getByRole("button", { name: "Simpan lembar kerja" })).toBeVisible();
    await page.getByRole("button", { name: "Keluar" }).click();
    await page.goto(`${origin}/login`);
    await page.getByLabel("Email", { exact: true }).fill("nosheet@example.test");
    await page.getByLabel("Password", { exact: true }).fill("SandiKuat123!");
    await page.getByRole("button", { name: "Masuk", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Ringkasan Usaha" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Spreadsheet Studio", exact: true })).toHaveCount(0);
    await page.getByRole("group", { name: "Submenu Business Studio" }).getByRole("button", { name: "Produk & Jasa" }).click();
    await expect(page.getByRole("group", { name: "Submenu Business Studio" }).getByRole("button", { name: "Persediaan", exact: true })).toHaveCount(0);
    await expect(page.getByRole("group", { name: "Submenu Business Studio" }).getByRole("button", { name: "Pembelian", exact: true })).toBeVisible();
    const productRow = page.getByRole("row").filter({ hasText: "Produk Terbatas" });
    await expect(productRow).toBeVisible();
    await expect(productRow.getByText("Akses dibatasi")).toHaveCount(2);

    await page.getByRole("button", { name: "Creative Studio", exact: true }).click();
    await expect(page.getByText("Daftar Draft Creative")).toBeVisible();
    await expect(page.getByText("Buat Draft Poster Promosi")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Pratinjau SVG" })).toHaveCount(0);
    await page.goto(`${origin}/worksheet`);
    await expect(page.getByText("Akun ini tidak memiliki akses ke lembar kerja.")).toBeVisible();
    await page.goto(`${origin}/app`);
    await page.getByRole("button", { name: "Keluar" }).click();
    await page.goto(`${origin}/login`);
    await page.getByLabel("Email", { exact: true }).fill("writeonly@example.test");
    await page.getByLabel("Password", { exact: true }).fill("SandiKuat123!");
    await page.getByRole("button", { name: "Masuk", exact: true }).click();
    await page.getByRole("group", { name: "Submenu Business Studio" }).getByRole("button", { name: "Produk & Jasa" }).click();
    await expect(page.getByText("Anda dapat menambah produk, tetapi tidak memiliki akses untuk melihat katalog.")).toBeVisible();
    await expect(page.getByText("Daftar Katalog Produk Usaha")).toHaveCount(0);
    await page.getByRole("button", { name: "Tambah Produk / Jasa", exact: true }).click();
    const addProduct = page.getByRole("dialog", { name: "Tambah Produk / Jasa Baru" });
    await addProduct.getByLabel("Nama produk / layanan").fill("Barang Tulis");
    await addProduct.getByLabel("Satuan", { exact: true }).fill("pcs");
    await addProduct.getByLabel("Harga jual per satuan (Rp)").fill("1000");
    await addProduct.getByRole("button", { name: "Simpan produk" }).click();
    await expect(addProduct).toHaveCount(0);

  } finally {
    await stop(web);
    await stop(backend);
    rmSync(dir, { recursive: true, force: true });
  }
});
