import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer as createHttpsServer } from "node:https";
import { request as httpRequest } from "node:http";
import { createServer, type Socket } from "node:net";
import { createServer as createTlsServer } from "node:tls";
import AxeBuilder from "@axe-core/playwright";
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

function startLoopbackSmtp(tls: { key: Buffer; cert: Buffer }) {
  const messages: { to: string; body: string }[] = [];
  const server = createTlsServer(tls, (conn: Socket) => {
    conn.write("220 localhost ESMTP MarketStudio-E2E\r\n");
    let buf = "";
    let inData = false;
    let rcpt = "";
    let dataBuf = "";

    conn.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      while (true) {
        if (inData) {
          const endIdx = buf.indexOf("\r\n.\r\n");
          if (endIdx === -1) return;
          dataBuf += buf.slice(0, endIdx);
          buf = buf.slice(endIdx + 5);
          inData = false;
          messages.push({ to: rcpt, body: dataBuf });
          dataBuf = "";
          conn.write("250 2.0.0 Queued\r\n");
          continue;
        }
        const nl = buf.indexOf("\r\n");
        if (nl === -1) return;
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 2);
        const upper = line.toUpperCase();
        if (upper.startsWith("EHLO") || upper.startsWith("HELO")) {
          conn.write("250-localhost\r\n250 OK\r\n");
        } else if (upper.startsWith("MAIL FROM:")) {
          conn.write("250 2.1.0 Ok\r\n");
        } else if (upper.startsWith("RCPT TO:")) {
          rcpt = line.split(":", 2)[1].trim().replace(/^<|>$/g, "");
          conn.write("250 2.1.5 Ok\r\n");
        } else if (upper === "DATA") {
          inData = true;
          conn.write("354 End data with <CR><LF>.<CR><LF>\r\n");
        } else if (upper === "QUIT") {
          conn.write("221 2.0.0 Bye\r\n");
          conn.end();
          return;
        } else {
          conn.write("250 Ok\r\n");
        }
      }
    });
  });

  return new Promise<{ port: number; messages: { to: string; body: string }[]; close: () => Promise<void> }>(
    (resolveSmtp, reject) => {
      server.once("error", reject).listen(0, "127.0.0.1", () => {
        const addr = server.address();
        if (!addr || typeof addr === "string") return reject(new Error("Missing SMTP port"));
        resolveSmtp({
          port: addr.port,
          messages,
          close: () => new Promise<void>((res) => server.close(() => res())),
        });
      });
    },
  );
}

function extractToken(body: string): string {
  for (const line of body.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (/^[A-Za-z0-9_-]{32,}$/.test(trimmed)) return trimmed;
  }
  throw new Error(`Token not found in email body: ${body}`);
}

test("Vercel HTTPS proxy, SMTP email verification, cookie CSRF, no dev auth, and tenant isolation", async ({ page }) => {
  const dir = mkdtempSync(join(tmpdir(), "ms-prod-proxy-"));
  const db = join(dir, "business.sqlite3");
  const identities = join(dir, "identities.json");
  const secret = randomBytes(32).toString("hex");
  const proxySecret = randomBytes(24).toString("hex");
  writeFileSync(identities, JSON.stringify({ "e2e-unused": secret }), { mode: 0o600 });

  const keyPath = join(dir, "tls.key");
  const certPath = join(dir, "tls.crt");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      keyPath,
      "-out",
      certPath,
      "-days",
      "1",
      "-subj",
      "/CN=127.0.0.1",
      "-addext",
      "subjectAltName=IP:127.0.0.1",
    ],
    { stdio: "ignore" },
  );

  const smtp = await startLoopbackSmtp({ key: readFileSync(keyPath), cert: readFileSync(certPath) });
  const apiPort = await freePort();
  const tlsPort = await freePort();
  const webPort = await freePort();
  const badHttpWebPort = await freePort();

  const tlsProxy = createHttpsServer(
    { key: readFileSync(keyPath), cert: readFileSync(certPath) },
    (req, res) => {
      const proxyReq = httpRequest(
        {
          hostname: "127.0.0.1",
          port: apiPort,
          path: req.url,
          method: req.method,
          headers: req.headers,
        },
        (proxyRes) => {
          res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
          proxyRes.pipe(res);
        },
      );
      proxyReq.on("error", () => {
        res.writeHead(502, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ code: "upstream_unavailable" }));
      });
      req.pipe(proxyReq);
    },
  );
  await new Promise<void>((res) => tlsProxy.listen(tlsPort, "127.0.0.1", res));

  const pgTestUrl = (process.env.MARKETSTUDIO_TEST_POSTGRES_URL ?? "").trim();
  const backendEnv: NodeJS.ProcessEnv = {
    ...process.env,
    MARKETSTUDIO_ENV: "test",
    MARKETSTUDIO_PUBLIC_MODE: "1",
    ...(pgTestUrl
      ? { MARKETSTUDIO_DB_BACKEND: "postgres", DATABASE_URL: pgTestUrl, MARKETSTUDIO_AUTO_MIGRATE: "1" }
      : { MARKETSTUDIO_V3_SQLITE: db }),
    MARKETSTUDIO_V3_IDENTITIES: identities,
    MARKETSTUDIO_PROXY_SECRET: proxySecret,
    MARKETSTUDIO_SMTP_HOST: "127.0.0.1",
    MARKETSTUDIO_SMTP_PORT: String(smtp.port),
    MARKETSTUDIO_SMTP_SECURITY: "ssl",
    MARKETSTUDIO_SMTP_CA_FILE: certPath,
    MARKETSTUDIO_SMTP_FROM: "no-reply@marketstudio.test",
  };

  const vercelGoodEnv: NodeJS.ProcessEnv = {
    ...process.env,
    VERCEL: "1",
    MARKETSTUDIO_ENV: "production",
    MARKETSTUDIO_PUBLIC_MODE: "1",
    MARKETSTUDIO_V3_API_URL: `https://127.0.0.1:${tlsPort}`,
    MARKETSTUDIO_PROXY_SECRET: proxySecret,
    NODE_EXTRA_CA_CERTS: certPath,
  };

  const vercelBadHttpEnv: NodeJS.ProcessEnv = {
    ...process.env,
    VERCEL: "1",
    MARKETSTUDIO_ENV: "production",
    MARKETSTUDIO_PUBLIC_MODE: "1",
    MARKETSTUDIO_V3_API_URL: `http://127.0.0.1:${apiPort}`,
  };

  const origin = `http://127.0.0.1:${webPort}`;
  const badWebOrigin = `http://127.0.0.1:${badHttpWebPort}`;

  const backend = spawn(python, ["-m", "uvicorn", "app.v3:app", "--host", "127.0.0.1", "--port", String(apiPort)], {
    cwd: root,
    env: backendEnv,
    stdio: ["ignore", "inherit", "inherit"],
  });
  const web = spawn(
    process.execPath,
    ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(webPort)],
    { env: vercelGoodEnv, stdio: "inherit" },
  );
  const badWeb = spawn(
    process.execPath,
    ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(badHttpWebPort)],
    { env: vercelBadHttpEnv, stdio: "inherit" },
  );

  try {
    await expect.poll(async () => (await fetch(`http://127.0.0.1:${apiPort}/health`).catch(() => undefined))?.status).toBe(200);
    await expect.poll(async () => (await fetch(origin).catch(() => undefined))?.status).toBe(200);
    await expect.poll(async () => (await fetch(badWebOrigin).catch(() => undefined))?.status).toBe(200);

    // 1. Non-HTTPS upstream on Vercel/production fails closed (503 configuration_error)
    const badRes = await fetch(`${badWebOrigin}/api/auth/session`);
    expect(badRes.status).toBe(503);
    expect((await badRes.json()).code).toBe("configuration_error");

    // 2. Direct backend access without proxy secret is rejected (403 proxy_auth_required)
    const directRes = await fetch(`http://127.0.0.1:${apiPort}/v1/auth/session`);
    expect(directRes.status).toBe(403);
    expect((await directRes.json()).code).toBe("proxy_auth_required");

    // 3. Browser UI on Vercel production mode: no dev login button, no auto-filled token
    await page.goto(`${origin}/app`);
    await expect(page.getByRole("heading", { name: "Masuk ke MarketStudio" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Masuk dengan identitas pengembang/ })).toHaveCount(0);

    await page.getByRole("button", { name: "Daftar", exact: true }).click();
    await page.getByLabel("Nama Lengkap").fill("Andi Produksi");
    await page.getByLabel("NPWP (15 atau 16 Digit)").fill("01.234.567.4-901.000");
    await page.getByLabel("Alamat Email").fill("andi@produksi.id");
    await page.getByLabel("Kata Sandi").fill("SandiProduksi123!");
    await page.getByRole("button", { name: "Buat Akun" }).click();

    await expect(page.getByRole("heading", { name: "Verifikasi Alamat Email" })).toBeVisible();
    // Critical: token is NOT auto-filled in UI response when SMTP is active
    await expect(page.getByLabel("Kode / Token Verifikasi Email")).toHaveValue("");
    expect(smtp.messages.length).toBe(1);
    const verifyTokenA = extractToken(smtp.messages[0].body);

    // Unverified user cannot login yet
    await page.getByRole("button", { name: "Kembali ke Login" }).click();
    await page.getByLabel("Email", { exact: true }).fill("andi@produksi.id");
    await page.getByLabel("Password", { exact: true }).fill("SandiProduksi123!");
    await page.getByRole("button", { name: "Masuk", exact: true }).click();
    await expect(page.locator("#auth-error-alert")).toContainText("Email belum diverifikasi");

    // Verify via token delivered to SMTP
    const verifyRes = await page.evaluate(async (tok) => {
      const r = await fetch("/api/auth/verify-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: tok }),
      });
      return { status: r.status, body: await r.json() };
    }, verifyTokenA);
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.item.session_token).toBeUndefined();

    // Reload picks up HttpOnly cookie and routes to Onboarding!
    await page.reload();
    await expect(page.getByRole("heading", { name: "Onboarding Profil Usaha" })).toBeVisible();
    await page.getByLabel("Nama Usaha / Bisnis").fill("Kopi Produksi");
    await page.getByRole("button", { name: "Selesaikan Onboarding Usaha" }).click();
    await expect(page.getByRole("heading", { name: "Ringkasan Usaha" })).toBeVisible();

    const wsA = await page.getByRole("combobox", { name: "Ruang kerja", exact: true }).inputValue();

    const newAccountChecks = await page.evaluate(async (workspaceId) => {
      const offerings = await fetch(`/api/workspaces/${workspaceId}/offerings`);
      const batches = await fetch(`/api/workspaces/${workspaceId}/inventory/batches`);
      const admin = await fetch("/api/admin/overview");
      return {
        offerings: await offerings.json(),
        batches: await batches.json(),
        adminStatus: admin.status,
      };
    }, wsA);
    expect(newAccountChecks.offerings.items).toEqual([]);
    expect(newAccountChecks.batches.items).toEqual([]);
    expect(newAccountChecks.adminStatus).toBe(403);

    // 4. Proxy blocks dev auth & public AI + enforces CSRF origin & scheme
    const cookies = await page.context().cookies();
    const sessionCookie = cookies.find((c) => c.name === "ms_session");
    expect(sessionCookie).toBeTruthy();

    const evilCsrf = await fetch(`${origin}/api/workspaces/${wsA}/offerings`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `ms_session=${sessionCookie!.value}`,
        Origin: "https://evil.example",
      },
      body: JSON.stringify({ name: "Bad", offering_type: "goods", unit: "pcs", unit_price_idr: 1000 }),
    });
    expect(evilCsrf.status).toBe(403);
    expect((await evilCsrf.json()).code).toBe("csrf_origin_mismatch");

    const schemeDowngradeCsrf = await fetch(`${origin}/api/workspaces/${wsA}/offerings`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `ms_session=${sessionCookie!.value}`,
        "X-Forwarded-Proto": "https",
        Origin: origin,
      },
      body: JSON.stringify({ name: "Downgrade", offering_type: "goods", unit: "pcs", unit_price_idr: 1000 }),
    });
    expect(schemeDowngradeCsrf.status).toBe(403);
    expect((await schemeDowngradeCsrf.json()).code).toBe("csrf_origin_mismatch");

    const devSessProxy = await fetch(`${origin}/api/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actor_id: "superadmin", passcode: "password" }),
    });
    expect(devSessProxy.status).toBe(403);
    expect((await devSessProxy.json()).code).toBe("dev_auth_disabled");

    const aiProxy = await fetch(`${origin}/api/models/chat`, {
      headers: { Cookie: `ms_session=${sessionCookie!.value}` },
    });
    expect(aiProxy.status).toBe(403);
    expect((await aiProxy.json()).code).toBe("ai_public_disabled");

    // 5. Forgot password -> transitions to reset-password with empty token -> reset via SMTP token -> relogin
    await page.getByRole("button", { name: "Keluar" }).click();
    await page.getByRole("button", { name: "Lupa kata sandi?" }).click();
    await page.getByLabel("Alamat Email Terdaftar").fill("andi@produksi.id");
    await page.getByRole("button", { name: "Kirim Instruksi Reset" }).click();
    await expect(page.getByRole("heading", { name: "Atur Ulang Kata Sandi" })).toBeVisible();
    await expect(page.getByLabel("Token Reset")).toHaveValue("");
    expect(smtp.messages.length).toBe(2);
    const resetTokenA = extractToken(smtp.messages[1].body);
    await page.getByLabel("Token Reset").fill(resetTokenA);
    await page.getByLabel("Kata Sandi Baru").fill("SandiBaru789!");
    await page.getByRole("button", { name: "Simpan Kata Sandi Baru" }).click();
    await expect(page.getByRole("heading", { name: "Masuk ke MarketStudio" })).toBeVisible();

    await page.getByLabel("Email", { exact: true }).fill("andi@produksi.id");
    await page.getByLabel("Password", { exact: true }).fill("SandiBaru789!");
    await page.getByRole("button", { name: "Masuk", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Ringkasan Usaha" })).toBeVisible();

    // 6. Per-tenant isolation through Vercel proxy: Register & verify User B -> 404 on wsA
    await page.getByRole("button", { name: "Keluar" }).click();
    await page.getByRole("button", { name: "Daftar", exact: true }).click();
    await page.getByLabel("Nama Lengkap").fill("Budi Tenant");
    await page.getByLabel("NPWP (15 atau 16 Digit)").fill("3171010101010002");
    await page.getByLabel("Alamat Email").fill("budi@produksi.id");
    await page.getByLabel("Kata Sandi").fill("SandiBudi123!");
    await page.getByRole("button", { name: "Buat Akun" }).click();
    await expect(page.getByRole("heading", { name: "Verifikasi Alamat Email" })).toBeVisible();
    await expect(page.getByLabel("Kode / Token Verifikasi Email")).toHaveValue("");
    expect(smtp.messages.length).toBe(3);
    const verifyTokenB = extractToken(smtp.messages[2].body);
    await page.getByLabel("Kode / Token Verifikasi Email").fill(verifyTokenB);
    await page.getByRole("button", { name: "Verifikasi & Lanjutkan" }).click();
    await page.getByLabel("Nama Usaha / Bisnis").fill("Toko Budi");
    await page.getByRole("button", { name: "Selesaikan Onboarding Usaha" }).click();
    await expect(page.getByRole("heading", { name: "Ringkasan Usaha" })).toBeVisible();

    const crossTenantStatus = await page.evaluate(async (targetWs) => {
      const r = await fetch(`/api/workspaces/${targetWs}/offerings`);
      return r.status;
    }, wsA);
    expect(crossTenantStatus).toBe(404);
  } finally {
    await stop(backend);
    await stop(web);
    await stop(badWeb);
    await new Promise<void>((res) => tlsProxy.close(() => res()));
    await smtp.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Closed registration mode (admin-only without SMTP): CLI admin provisioning, blocked self-auth, UI feedback, no public AI, and tenant isolation", async ({
  page,
}) => {
  const dir = mkdtempSync(join(tmpdir(), "ms-closed-prod-"));
  const db = join(dir, "business.sqlite3");
  const identities = join(dir, "identities.json");
  const secret = randomBytes(32).toString("hex");
  const proxySecret = randomBytes(24).toString("hex");
  writeFileSync(identities, JSON.stringify({ "e2e-unused": secret }), { mode: 0o600 });

  const keyPath = join(dir, "tls.key");
  const certPath = join(dir, "tls.crt");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-keyout",
      keyPath,
      "-out",
      certPath,
      "-days",
      "1",
      "-subj",
      "/CN=127.0.0.1",
      "-addext",
      "subjectAltName=IP:127.0.0.1",
    ],
    { stdio: "ignore" },
  );

  const apiPort = await freePort();
  const tlsPort = await freePort();
  const webPort = await freePort();

  const tlsProxy = createHttpsServer(
    { key: readFileSync(keyPath), cert: readFileSync(certPath) },
    (req, res) => {
      const proxyReq = httpRequest(
        {
          hostname: "127.0.0.1",
          port: apiPort,
          path: req.url,
          method: req.method,
          headers: req.headers,
        },
        (proxyRes) => {
          res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
          proxyRes.pipe(res);
        },
      );
      proxyReq.on("error", () => {
        res.writeHead(502, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ code: "upstream_unavailable" }));
      });
      req.pipe(proxyReq);
    },
  );
  await new Promise<void>((res) => tlsProxy.listen(tlsPort, "127.0.0.1", res));

  const pgTestUrl = (process.env.MARKETSTUDIO_TEST_POSTGRES_URL ?? "").trim();
  const dbArgs = pgTestUrl ? ["--backend", "postgres", "--database-url", pgTestUrl] : ["--db-path", db];
  const adminPwA = "AdminClosedA123!";
  const adminPwB = "AdminClosedB123!";

  // Provision two admins via server-side CLI without SMTP or passwords in argv
  const provA = execFileSync(
    python,
    [
      "-m",
      "app.admin_cli",
      ...dbArgs,
      "provision-admin",
      "--email",
      "admin-a@closed.id",
      "--full-name",
      "Admin Closed A",
      "--npwp",
      "3171010101010011",
      "--password-stdin",
    ],
    { cwd: root, input: `${adminPwA}\n`, encoding: "utf8" },
  );
  expect(provA).not.toContain(adminPwA);

  const provB = execFileSync(
    python,
    [
      "-m",
      "app.admin_cli",
      ...dbArgs,
      "provision-admin",
      "--email",
      "admin-b@closed.id",
      "--full-name",
      "Admin Closed B",
      "--npwp",
      "3171010101010012",
      "--workspace-name",
      "Toko Admin Closed B",
      "--password-stdin",
    ],
    { cwd: root, input: `${adminPwB}\n`, encoding: "utf8" },
  );
  expect(provB).not.toContain(adminPwB);

  const backendEnv: NodeJS.ProcessEnv = {
    ...process.env,
    MARKETSTUDIO_ENV: "test",
    MARKETSTUDIO_PUBLIC_MODE: "1",
    MARKETSTUDIO_REGISTRATION_MODE: "closed",
    ...(pgTestUrl
      ? { MARKETSTUDIO_DB_BACKEND: "postgres", DATABASE_URL: pgTestUrl, MARKETSTUDIO_AUTO_MIGRATE: "1" }
      : { MARKETSTUDIO_V3_SQLITE: db }),
    MARKETSTUDIO_V3_IDENTITIES: identities,
    MARKETSTUDIO_PROXY_SECRET: proxySecret,
    MARKETSTUDIO_SMTP_HOST: "",
  };

  const vercelClosedEnv: NodeJS.ProcessEnv = {
    ...process.env,
    VERCEL: "1",
    MARKETSTUDIO_ENV: "production",
    MARKETSTUDIO_PUBLIC_MODE: "1",
    MARKETSTUDIO_REGISTRATION_MODE: "closed",
    MARKETSTUDIO_V3_API_URL: `https://127.0.0.1:${tlsPort}`,
    MARKETSTUDIO_PROXY_SECRET: proxySecret,
    NODE_EXTRA_CA_CERTS: certPath,
  };

  const origin = `http://127.0.0.1:${webPort}`;
  const backend = spawn(python, ["-m", "uvicorn", "app.v3:app", "--host", "127.0.0.1", "--port", String(apiPort)], {
    cwd: root,
    env: backendEnv,
    stdio: ["ignore", "inherit", "inherit"],
  });
  const web = spawn(
    process.execPath,
    ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(webPort)],
    { env: vercelClosedEnv, stdio: "inherit" },
  );

  try {
    await expect.poll(async () => (await fetch(`http://127.0.0.1:${apiPort}/health`).catch(() => undefined))?.status).toBe(200);
    await expect.poll(async () => (await fetch(origin).catch(() => undefined))?.status).toBe(200);

    // 1. UI shows closed-registration notice and hides Daftar / Lupa kata sandi / dev login
    await page.goto(`${origin}/app`);
    await expect(page.getByRole("heading", { name: "Masuk ke MarketStudio" })).toBeVisible();
    await expect(page.getByTestId("closed-registration-notice")).toContainText("Mode akses terbatas (admin-only)");
    await expect(page.getByRole("button", { name: "Daftar", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Lupa kata sandi?" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Masuk dengan identitas pengembang/ })).toHaveCount(0);

    // 2. Proxy & backend reject self-registration, verify, forgot/reset password, and dev sessions
    for (const [endpoint, body] of [
      ["register", { full_name: "Liars", npwp: "3171010101010099", email: "liar@closed.id", password: "Password123" }],
      ["verify-email", { token: "tok" }],
      ["forgot-password", { email: "admin-a@closed.id" }],
      ["reset-password", { token: "tok", new_password: "PasswordBaru123" }],
    ] as const) {
      const res = await fetch(`${origin}/api/auth/${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      expect(res.status).toBe(403);
      expect((await res.json()).code).toBe("registration_closed");
    }

    const devRes = await fetch(`${origin}/api/sessions`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ actor_id: "superadmin", passcode: "password" }),
    });
    expect(devRes.status).toBe(403);
    expect((await devRes.json()).code).toBe("dev_auth_disabled");

    // 3. Provisioned Admin A logs in, onboards workspace, sees no public AI, and survives reload
    await page.getByLabel("Email", { exact: true }).fill("admin-a@closed.id");
    await page.getByLabel("Password", { exact: true }).fill(adminPwA);
    await page.getByRole("button", { name: "Masuk", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Onboarding Profil Usaha" })).toBeVisible();
    await page.getByLabel("Nama Usaha / Bisnis").fill("Toko Admin Closed A");
    await page.getByRole("button", { name: "Selesaikan Onboarding Usaha" }).click();
    await expect(page.getByRole("heading", { name: "Ringkasan Usaha" })).toBeVisible();
    const wsA = await page.getByRole("combobox", { name: "Ruang kerja", exact: true }).inputValue();

    await page.reload();
    await expect(page.getByRole("heading", { name: "Ringkasan Usaha" })).toBeVisible();

    const aiCheck = await page.evaluate(async () => {
      const r = await fetch("/api/models/chat");
      return { status: r.status, body: await r.json() };
    });
    expect(aiCheck.status).toBe(403);
    expect(aiCheck.body.code).toBe("ai_public_disabled");

    // Simulate a private capability response in the production frontend.
    // The real public-denial assertions above run before any interception.
    await page.route(`**/api/workspaces/${wsA}/capabilities`, async (route) => {
      const response = await route.fetch();
      const body = await response.json();
      body.item["ai.chat"] = true;
      await route.fulfill({ response, json: body });
    });
    let providerRequests = 0;
    let sentConsent: string | undefined;
    await page.route("**/api/models/chat?*", (route) => route.fulfill({ json: { configured: true, data: [{ id: "fixture/model" }] } }));
    await page.route(`**/api/workspaces/${wsA}/chat/completions`, (route) => {
      providerRequests += 1;
      sentConsent = route.request().headers()["x-marketstudio-ai-consent"];
      return route.fulfill({ status: 503, json: { code: "chat_provider_unconfigured", message: "Konfigurasi provider uji belum tersedia." } });
    });
    await page.reload();
    await expect(page.getByRole("heading", { name: "Ringkasan Usaha" })).toBeVisible();
    await page.getByRole("button", { name: "Intelligence Studio" }).click();
    await expect(page.getByRole("button", { name: "Kirim", exact: true })).toHaveCount(0);
    expect(providerRequests).toBe(0);
    await page.getByRole("button", { name: "Setujui pengiriman data untuk AI" }).click();
    await page.getByLabel("Pertanyaan asisten Intelligence Studio").fill("Data sintetis");
    await page.getByRole("button", { name: "Kirim", exact: true }).click();
    await expect.poll(() => providerRequests).toBe(1);
    expect(sentConsent).toBe("1");
    await page.getByRole("button", { name: "Cabut persetujuan AI" }).click();
    await expect(page.getByRole("button", { name: "Kirim", exact: true })).toHaveCount(0);

    // 4. Logout works cleanly; Admin B logs in and cannot access Admin A's workspace (404)
    await page.getByRole("button", { name: "Keluar" }).click();
    await expect(page.getByRole("heading", { name: "Masuk ke MarketStudio" })).toBeVisible();
    await page.getByLabel("Email", { exact: true }).fill("admin-b@closed.id");
    await page.getByLabel("Password", { exact: true }).fill(adminPwB);
    await page.getByRole("button", { name: "Masuk", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Ringkasan Usaha" })).toBeVisible();

    const crossStatus = await page.evaluate(async (targetWs) => {
      const r = await fetch(`/api/workspaces/${targetWs}/offerings`);
      return r.status;
    }, wsA);
    expect(crossStatus).toBe(404);
  } finally {
    await stop(backend);
    await stop(web);
    await new Promise<void>((res) => tlsProxy.close(() => res()));
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Super Admin assigns and revokes access for six private demo accounts", async ({ browser }) => {
  const dsn = process.env.MARKETSTUDIO_TEST_PRIVATE_DEMO_BROWSER_URL;
  test.skip(!dsn, "Requires a dedicated PostgreSQL 17 browser database");
  test.setTimeout(180_000);
  const fixtureDb = new URL(dsn!);
  if (fixtureDb.pathname !== "/marketstudio_demo_browser" || fixtureDb.hostname !== "127.0.0.1") {
    throw new Error("Use a dedicated loopback database marketstudio_demo_browser");
  }
  const dir = mkdtempSync(join(tmpdir(), "ms-private-demo-browser-"));
  const keyPath = join(dir, "tls.key");
  const certPath = join(dir, "tls.crt");
  const password = `Fixture${randomBytes(12).toString("hex")}!9`;
  const proxySecret = randomBytes(24).toString("hex");
  const adminSecret = execFileSync(python, ["-c", "import base64,secrets;print(base64.b32encode(secrets.token_bytes(20)).decode())"], { encoding: "utf8" }).trim();
  const apiPort = await freePort();
  const tlsPort = await freePort();
  const webPort = await freePort();
  const ingressPort = await freePort();
  const origin = `https://127.0.0.1:${ingressPort}`;
  const children: ChildProcess[] = [];
  const closeProxy: (() => Promise<void>)[] = [];
  try {
    execFileSync("openssl", [
      "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", keyPath, "-out", certPath,
      "-days", "1", "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1",
    ], { stdio: "ignore" });
    execFileSync(python, ["-c", `
import os
from app.migrations import apply_migrations
from app.service import BaselineService
from scripts.provision_private_demos import SCENARIOS, _seed_account
url = os.environ["MARKETSTUDIO_TEST_PRIVATE_DEMO_BROWSER_URL"]
apply_migrations(url)
svc = BaselineService(database_url=url, backend="postgres", registration_mode="closed")
try:
    admin = svc.provision_admin_user(full_name="Admin Fixture", email="demo-admin@fixture.example",
                                    password=os.environ["MS_BROWSER_FIXTURE_PASSWORD"])
    svc.provision_super_admin(admin["user_id"])
    for slot, scenario in enumerate(SCENARIOS, 1):
        _seed_account(svc, slot, scenario)
finally:
    svc.close()
`], { cwd: root, env: { ...process.env, MS_BROWSER_FIXTURE_PASSWORD: password }, stdio: "pipe" });

    async function tlsForward(publicPort: number, targetPort: number, vercelIngress = false) {
      const server = createHttpsServer({ key: readFileSync(keyPath), cert: readFileSync(certPath) }, (req, res) => {
        const headers = { ...req.headers };
        if (vercelIngress) {
          // Emulate Vercel's overwrite of platform-owned request headers.
          headers["x-vercel-forwarded-for"] = "203.0.113.41";
          headers["x-forwarded-proto"] = "https";
        }
        const upstream = httpRequest({ hostname: "127.0.0.1", port: targetPort, path: req.url, method: req.method, headers },
          (result) => { res.writeHead(result.statusCode ?? 502, result.headers); result.pipe(res); });
        upstream.on("error", () => { res.statusCode = 502; res.end(); });
        req.pipe(upstream);
      });
      await new Promise<void>((done) => server.listen(publicPort, "127.0.0.1", done));
      closeProxy.push(() => new Promise<void>((done) => server.close(() => done())));
    }
    await tlsForward(tlsPort, apiPort);
    await tlsForward(ingressPort, webPort, true);

    children.push(spawn(python, ["-m", "uvicorn", "app.v3:app", "--host", "127.0.0.1", "--port", String(apiPort)], {
      cwd: root, stdio: "inherit", env: {
        ...process.env, MARKETSTUDIO_ENV: "production", MARKETSTUDIO_PUBLIC_MODE: "1",
        MARKETSTUDIO_DB_BACKEND: "postgres", DATABASE_URL: dsn, MARKETSTUDIO_AUTO_MIGRATE: "0",
        MARKETSTUDIO_ALLOWED_ORIGINS: origin, MARKETSTUDIO_REGISTRATION_MODE: "closed",
        MARKETSTUDIO_PROXY_SECRET: proxySecret, MARKETSTUDIO_ADMIN_TOTP_SECRET: adminSecret,
      },
    }));
    children.push(spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "--hostname", "127.0.0.1", "--port", String(webPort)], {
      stdio: "inherit", env: {
        ...process.env, VERCEL: "1", VERCEL_ENV: "production", MARKETSTUDIO_ENV: "production",
        MARKETSTUDIO_PUBLIC_MODE: "1", MARKETSTUDIO_REGISTRATION_MODE: "closed",
        MARKETSTUDIO_V3_API_URL: `https://127.0.0.1:${tlsPort}`,
        MARKETSTUDIO_PROXY_SECRET: proxySecret, NODE_EXTRA_CA_CERTS: certPath,
      },
    }));
    await expect.poll(async () => (await fetch(`http://127.0.0.1:${apiPort}/health`).catch(() => undefined))?.status).toBe(200);
    await expect.poll(async () => (await fetch(`http://127.0.0.1:${webPort}/login`).catch(() => undefined))?.status).toBe(200);
    const adminContext = await browser.newContext({ ignoreHTTPSErrors: true });
    const adminPage = await adminContext.newPage();
    await adminPage.goto(`${origin}/login`);
    await adminPage.getByLabel("Email", { exact: true }).fill("demo-admin@fixture.example");
    await adminPage.getByLabel("Password", { exact: true }).fill(password);
    const submit = adminPage.getByRole("button", { name: "Masuk", exact: true });
    await submit.click();
    const totpField = adminPage.getByLabel("Kode authenticator administrator");
    await expect(totpField).toBeVisible();
    const code = execFileSync(python, ["-c", "import time;from app.admin_auth import admin_totp_secret,_totp;print(_totp(admin_totp_secret(),int(time.time())//30))"],
      { cwd: root, env: { ...process.env, MARKETSTUDIO_ADMIN_TOTP_SECRET: adminSecret }, encoding: "utf8" }).trim();
    await totpField.fill(code);
    await submit.click();
    await expect(adminPage).toHaveURL(`${origin}/admin`);
    await adminPage.goto(`${origin}/admin/users`);
    const demo = adminPage.getByRole("region", { name: "Akun demo privat" });
    const names = ["Toko Sembako", "Kedai Kopi", "Studio Desain", "Bengkel Sepeda", "Laundry Kiloan", "Toko Tanaman"];
    await expect(demo.getByRole("row")).toHaveCount(7);
    const tags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
    expect((await new AxeBuilder({ page: adminPage }).include('[aria-labelledby="private-demo-heading"]').withTags(tags).analyze()).violations
      .map(({ id }) => id)).toEqual([]);

    for (const name of names) {
      await demo.getByRole("button", { name: `Kelola Demo ${name}` }).click();
      const details = demo.getByRole("region", { name: `Demo ${name}`, exact: true });
      await details.getByLabel("Nama atau ID reviewer").fill("Reviewer fixture");
      await details.getByLabel("Akhir akses (WIB)").fill(
        new Date(Date.now() + 31 * 3600_000).toISOString().slice(0, 16),
      );
      await details.getByRole("button", { name: "Tugaskan reviewer" }).click();
      const inviteButton = details.getByRole("button", { name: "Buat undangan sekali pakai" });
      await expect(inviteButton).toBeEnabled();
      await inviteButton.click();
      const invite = details.getByRole("region", { name: "Undangan sekali pakai" });
      const email = await invite.locator("div code").innerText();
      const token = await invite.getByLabel("Kode undangan").inputValue();

      const reviewerContext = await browser.newContext({
        ignoreHTTPSErrors: true,
        extraHTTPHeaders: { "x-marketstudio-demo-ip": "192.0.2.51", "x-vercel-forwarded-for": "192.0.2.52" },
      });
      try {
        const reviewer = await reviewerContext.newPage();
        await reviewer.goto(`${origin}/terima-demo`);
        await expect(reviewer.getByRole("link", { name: "Pemberitahuan privasi" })).toHaveAttribute("href", "/privasi");
        if (name === names[0]) {
          expect((await new AxeBuilder({ page: reviewer }).withTags(tags).analyze()).violations.map(({ id }) => id)).toEqual([]);
          await reviewer.keyboard.press("Tab");
          await expect(reviewer.getByLabel("Kode undangan")).toBeFocused();
        }
        await reviewer.getByLabel("Kode undangan").fill(token);
        await reviewer.getByLabel("Kata sandi baru").fill(password);
        await reviewer.getByRole("button", { name: "Tetapkan kata sandi" }).click();
        await reviewer.getByRole("link", { name: "Masuk dengan email akun demo Anda" }).click();
        await reviewer.getByLabel("Email", { exact: true }).fill(email);
        await reviewer.getByLabel("Password", { exact: true }).fill(password);
        await reviewer.getByRole("button", { name: "Masuk", exact: true }).click();
        await expect(reviewer.getByText("DATA SIMULASI", { exact: true })).toBeVisible();
        const wid = await reviewer.getByRole("combobox", { name: "Ruang kerja", exact: true }).inputValue();
        const workbook = await (await reviewer.request.get(`${origin}/api/workspaces/${wid}/workbook`)).json();
        expect(workbook.item.workbook.sheetOrder).toEqual(["annual-snapshot", "break-even-scenario"]);
        const drafts = await (await reviewer.request.get(`${origin}/api/workspaces/${wid}/creative-drafts`)).json();
        expect(drafts.items).toHaveLength(2);

        // Reopen detail for a fresh session snapshot.
        await details.getByRole("button", { name: "Tutup detail" }).click();
        await demo.getByRole("button", { name: `Kelola Demo ${name}` }).click();
        await expect(details.getByText("203.0.113.0/24", { exact: true })).toBeVisible();
        await details.getByRole("button", { name: "Buka IP lengkap" }).click();
        await expect(details.getByText("203.0.113.41", { exact: true })).toBeVisible();
        await details.getByRole("button", { name: "Cabut sesi", exact: true }).click();
        await expect(details.getByText("Tidak ada sesi aktif.")).toBeVisible();
        expect((await reviewer.request.get(`${origin}/api/auth/me`)).status()).toBe(401);
        await details.getByRole("button", { name: "Cabut penugasan" }).click();
        await expect(demo.getByRole("row", { name: new RegExp(name) })).toContainText("Belum ditugaskan");
        await details.getByRole("button", { name: "Tutup detail" }).click();
      } finally {
        await reviewerContext.close();
      }
    }
    await adminContext.close();
  } finally {
    await Promise.all(children.map(stop));
    await Promise.all(closeProxy.map((close) => close()));
    rmSync(dir, { recursive: true, force: true });
  }
});
