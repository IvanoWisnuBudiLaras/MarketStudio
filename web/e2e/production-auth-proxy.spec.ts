import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { createServer as createHttpsServer } from "node:https";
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

function startGoTrueStub(anonKey: string, tls: { key: Buffer; cert: Buffer }) {
  const usersByEmail = new Map<string, { id: string; email: string; password: string; confirmedAt: string | null }>();
  const usersById = new Map<string, { id: string; email: string; password: string; confirmedAt: string | null }>();
  const otps = new Map<string, { uid: string; type: string }>();
  const lastOtp = new Map<string, string>();
  const lastRecoveryOtp = new Map<string, string>();
  const sessions = new Map<string, { uid: string; exp: number }>();

  const server = createHttpsServer(tls, (req, res) => {
    const send = (code: number, body: unknown) => {
      const raw = JSON.stringify(body);
      res.writeHead(code, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(raw) });
      res.end(raw);
    };

    if ((req.headers["apikey"] ?? "") !== anonKey) {
      return send(401, { error: "invalid_apikey", msg: "Invalid API key" });
    }

    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const url = new URL(req.url ?? "/", "https://127.0.0.1");
      const rawBody = Buffer.concat(chunks).toString("utf8");
      const body = rawBody ? (JSON.parse(rawBody) as Record<string, unknown>) : {};
      const auth = String(req.headers["authorization"] ?? "");
      const bearer = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";

      if (req.method === "GET" && url.pathname === "/auth/v1/user") {
        const sess = sessions.get(bearer);
        if (!sess) return send(401, { error_code: "bad_jwt", msg: "Invalid JWT" });
        if (sess.exp < Date.now()) return send(401, { error_code: "jwt_expired", msg: "Token is expired" });
        const user = usersById.get(sess.uid);
        if (!user) return send(401, { error_code: "user_not_found", msg: "User not found" });
        return send(200, { id: user.id, email: user.email, email_confirmed_at: user.confirmedAt });
      }

      if (req.method === "PUT" && url.pathname === "/auth/v1/user") {
        const sess = sessions.get(bearer);
        if (!sess || sess.exp < Date.now()) return send(401, { error_code: "jwt_expired", msg: "Token is expired" });
        const user = usersById.get(sess.uid);
        if (!user) return send(401, { msg: "User not found" });
        if (typeof body.password === "string") user.password = body.password;
        return send(200, { id: user.id, email: user.email });
      }

      if (req.method === "POST" && url.pathname === "/auth/v1/signup") {
        const email = String(body.email ?? "").trim().toLowerCase();
        const password = String(body.password ?? "");
        if (usersByEmail.has(email)) {
          return send(422, { error_code: "user_already_exists", msg: "User already registered" });
        }
        const uid = randomUUID();
        const user = { id: uid, email, password, confirmedAt: null };
        usersByEmail.set(email, user);
        usersById.set(uid, user);
        const otp = String(randomInt(100000, 999999));
        otps.set(otp, { uid, type: "signup" });
        lastOtp.set(email, otp);
        return send(200, { id: uid, email, identities: [{ id: uid, provider: "email" }] });
      }

      if (req.method === "POST" && url.pathname === "/auth/v1/verify") {
        const vtype = String(body.type ?? "");
        const tok = String(body.token ?? body.token_hash ?? "").trim();
        const email = String(body.email ?? "").trim().toLowerCase();
        const entry = otps.get(tok);
        if (!entry || entry.type !== vtype) {
          return send(400, { error_code: "otp_expired", msg: "Token has expired or is invalid" });
        }
        const user = usersById.get(entry.uid);
        if (!user || (email && user.email !== email)) {
          return send(400, { error_code: "otp_expired", msg: "Invalid verification request" });
        }
        otps.delete(tok);
        if (vtype === "signup") user.confirmedAt = new Date().toISOString();
        const accessToken = `sb.jwt.${randomBytes(24).toString("base64url")}`;
        sessions.set(accessToken, { uid: user.id, exp: Date.now() + 3600_000 });
        return send(200, {
          access_token: accessToken,
          token_type: "bearer",
          expires_in: 3600,
          user: { id: user.id, email: user.email, email_confirmed_at: user.confirmedAt },
        });
      }

      if (req.method === "POST" && url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "password") {
        const email = String(body.email ?? "").trim().toLowerCase();
        const password = String(body.password ?? "");
        const user = usersByEmail.get(email);
        if (!user || user.password !== password) {
          return send(400, { error_code: "invalid_credentials", msg: "Invalid login credentials" });
        }
        if (!user.confirmedAt) {
          return send(400, { error_code: "email_not_confirmed", msg: "Email not confirmed" });
        }
        const accessToken = `sb.jwt.${randomBytes(24).toString("base64url")}`;
        sessions.set(accessToken, { uid: user.id, exp: Date.now() + 3600_000 });
        return send(200, {
          access_token: accessToken,
          token_type: "bearer",
          expires_in: 3600,
          user: { id: user.id, email: user.email, email_confirmed_at: user.confirmedAt },
        });
      }

      if (req.method === "POST" && url.pathname === "/auth/v1/recover") {
        const email = String(body.email ?? "").trim().toLowerCase();
        const user = usersByEmail.get(email);
        if (user) {
          const otp = String(randomInt(100000, 999999));
          otps.set(otp, { uid: user.id, type: "recovery" });
          lastRecoveryOtp.set(email, otp);
        }
        return send(200, {});
      }

      if (req.method === "POST" && url.pathname === "/auth/v1/logout") {
        if (bearer) sessions.delete(bearer);
        return send(200, {});
      }

      return send(404, { msg: "Not found" });
    });
  });

  return new Promise<{
    url: string;
    lastOtp: Map<string, string>;
    lastRecoveryOtp: Map<string, string>;
    expireToken: (tok: string) => void;
    close: () => Promise<void>;
  }>((resolveStub, reject) => {
    server.once("error", reject).listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") return reject(new Error("Missing GoTrue port"));
      resolveStub({
        url: `https://127.0.0.1:${addr.port}`,
        lastOtp,
        lastRecoveryOtp,
        expireToken: (tok: string) => {
          const entry = sessions.get(tok);
          if (entry) entry.exp = Date.now() - 10_000;
        },
        close: () => new Promise<void>((res) => server.close(() => res())),
      });
    });
  });
}

test("Vercel HTTPS proxy with Supabase GoTrue auth, expired session, no dev fallback, and tenant isolation", async ({
  page,
}) => {
  const dir = mkdtempSync(join(tmpdir(), "ms-prod-supabase-"));
  const db = join(dir, "business.sqlite3");
  const identities = join(dir, "identities.json");
  const secret = randomBytes(32).toString("hex");
  const proxySecret = randomBytes(24).toString("hex");
  const anonKey = "sb_publishable_test_key_isolated";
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

  const tls = { key: readFileSync(keyPath), cert: readFileSync(certPath) };
  const gotrue = await startGoTrueStub(anonKey, tls);
  const apiPort = await freePort();
  const tlsPort = await freePort();
  const webPort = await freePort();
  const badHttpWebPort = await freePort();

  const tlsProxy = createHttpsServer(tls, (req, res) => {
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
  });
  await new Promise<void>((res) => tlsProxy.listen(tlsPort, "127.0.0.1", res));

  const backendEnv: NodeJS.ProcessEnv = {
    ...process.env,
    MARKETSTUDIO_ENV: "test",
    MARKETSTUDIO_PUBLIC_MODE: "1",
    MARKETSTUDIO_V3_SQLITE: db,
    MARKETSTUDIO_V3_IDENTITIES: identities,
    MARKETSTUDIO_PROXY_SECRET: proxySecret,
    SUPABASE_URL: gotrue.url,
    SUPABASE_ANON_KEY: anonKey,
    MARKETSTUDIO_SUPABASE_CA_FILE: certPath,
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
    await page.goto(origin);
    await expect(page.getByRole("heading", { name: "Masuk ke MarketStudio" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Masuk dengan identitas pengembang/ })).toHaveCount(0);

    await page.getByRole("button", { name: "Daftar", exact: true }).click();
    await page.getByLabel("Nama Lengkap").fill("Andi Supabase");
    await page.getByLabel("NPWP (15 atau 16 Digit)").fill("01.234.567.4-901.000");
    await page.getByLabel("Alamat Email").fill("andi@produksi.id");
    await page.getByLabel("Kata Sandi").fill("SandiProduksi123!");
    await page.getByRole("button", { name: "Buat Akun" }).click();

    await expect(page.getByRole("heading", { name: "Verifikasi Alamat Email" })).toBeVisible();
    await expect(page.getByLabel("Kode / Token Verifikasi Email")).toHaveValue("");
    const verifyOtpA = gotrue.lastOtp.get("andi@produksi.id");
    expect(verifyOtpA).toBeTruthy();

    // Unverified user cannot login yet
    await page.getByRole("button", { name: "Kembali ke Login" }).click();
    await page.getByLabel("Email", { exact: true }).fill("andi@produksi.id");
    await page.getByLabel("Password", { exact: true }).fill("SandiProduksi123!");
    await page.getByRole("button", { name: "Masuk", exact: true }).click();
    await expect(page.locator("#auth-error-alert")).toContainText("Email belum diverifikasi");

    // Verify via GoTrue OTP
    const verifyRes = await page.evaluate(async ({ tok, email }) => {
      const r = await fetch("/api/auth/verify-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: tok, email }),
      });
      return { status: r.status, body: await r.json() };
    }, { tok: verifyOtpA!, email: "andi@produksi.id" });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.item.session_token).toBeUndefined();

    // Reload picks up HttpOnly cookie and routes to Onboarding!
    await page.reload();
    await expect(page.getByRole("heading", { name: "Onboarding Profil Usaha" })).toBeVisible();
    await page.getByLabel("Nama Usaha / Bisnis").fill("Kopi Produksi");
    await page.getByRole("button", { name: "Selesaikan Onboarding Usaha" }).click();
    await expect(page.getByRole("heading", { name: "Ringkasan Usaha" })).toBeVisible();

    const wsA = await page.getByRole("combobox", { name: "Ruang kerja", exact: true }).inputValue();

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

    // 5. Expired session token is rejected 401
    gotrue.expireToken(sessionCookie!.value);
    const expiredCheck = await page.evaluate(async (ws) => {
      const r = await fetch(`/api/workspaces/${ws}/offerings`);
      return { status: r.status, body: await r.json() };
    }, wsA);
    expect(expiredCheck.status).toBe(401);
    expect(expiredCheck.body.code).toBe("session_expired");

    // 6. Forgot password -> reset via GoTrue recovery OTP -> relogin
    await page.getByRole("button", { name: "Keluar" }).click();
    await page.getByRole("button", { name: "Lupa kata sandi?" }).click();
    await page.getByLabel("Alamat Email Terdaftar").fill("andi@produksi.id");
    await page.getByRole("button", { name: "Kirim Instruksi Reset" }).click();
    await expect(page.getByRole("heading", { name: "Atur Ulang Kata Sandi" })).toBeVisible();
    await expect(page.getByLabel("Token Reset")).toHaveValue("");
    const resetOtpA = gotrue.lastRecoveryOtp.get("andi@produksi.id");
    expect(resetOtpA).toBeTruthy();
    await page.getByLabel("Token Reset").fill(resetOtpA!);
    await page.getByLabel("Kata Sandi Baru").fill("SandiBaru789!");
    await page.getByRole("button", { name: "Simpan Kata Sandi Baru" }).click();
    await expect(page.getByRole("heading", { name: "Masuk ke MarketStudio" })).toBeVisible();

    await page.getByLabel("Email", { exact: true }).fill("andi@produksi.id");
    await page.getByLabel("Password", { exact: true }).fill("SandiBaru789!");
    await page.getByRole("button", { name: "Masuk", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Ringkasan Usaha" })).toBeVisible();

    // 7. Per-tenant isolation through Vercel proxy: Register & verify User B -> 404 on wsA
    await page.getByRole("button", { name: "Keluar" }).click();
    await page.getByRole("button", { name: "Daftar", exact: true }).click();
    await page.getByLabel("Nama Lengkap").fill("Budi Tenant");
    await page.getByLabel("NPWP (15 atau 16 Digit)").fill("3171010101010002");
    await page.getByLabel("Alamat Email").fill("budi@produksi.id");
    await page.getByLabel("Kata Sandi").fill("SandiBudi123!");
    await page.getByRole("button", { name: "Buat Akun" }).click();
    await expect(page.getByRole("heading", { name: "Verifikasi Alamat Email" })).toBeVisible();
    await expect(page.getByLabel("Kode / Token Verifikasi Email")).toHaveValue("");
    const verifyOtpB = gotrue.lastOtp.get("budi@produksi.id");
    expect(verifyOtpB).toBeTruthy();
    await page.getByLabel("Kode / Token Verifikasi Email").fill(verifyOtpB!);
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
    await gotrue.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
