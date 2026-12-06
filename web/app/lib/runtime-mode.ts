export function isLocalRuntime(): boolean {
  const env = (process.env.MARKETSTUDIO_ENV ?? "").trim().toLowerCase();
  const isVercel = (process.env.VERCEL ?? "").trim() !== "";
  return (env === "development" || env === "test") && !isVercel;
}

export function isLocalDevMode(): boolean {
  const publicFlag = ["1", "true", "yes"].includes(
    (process.env.MARKETSTUDIO_PUBLIC_MODE ?? "").trim().toLowerCase(),
  );
  return isLocalRuntime() && !publicFlag;
}

export function isLocalAiEnabled(): boolean {
  return isLocalDevMode();
}

export function isRegistrationClosed(): boolean {
  const raw = (process.env.MARKETSTUDIO_REGISTRATION_MODE ?? "").trim().toLowerCase();
  return raw === "closed";
}

// Product Owner release freeze. Re-enable with the FastAPI gate after approval.
const PRODUCTION_AI_RELEASE_ENABLED = false;

export function isPrivateAiProxyEnabled(): boolean {
  return PRODUCTION_AI_RELEASE_ENABLED
    && process.env.MARKETSTUDIO_PRIVATE_AI === "1"
    && isRegistrationClosed()
    && !["1", "true", "yes"].includes((process.env.MARKETSTUDIO_PUBLIC_MODE ?? "").trim().toLowerCase())
    && (process.env.MARKETSTUDIO_PROXY_SECRET ?? "").trim().length >= 24;
}

export function resolveUpstreamApiBaseUrl(): string | null {
  const localRuntime = isLocalRuntime();
  const explicitUrl = (process.env.MARKETSTUDIO_V3_API_URL ?? "").trim();
  if (explicitUrl) {
    let parsed: URL;
    try {
      parsed = new URL(explicitUrl);
    } catch {
      return null;
    }
    if (parsed.username || parsed.password || parsed.search || parsed.hash) {
      return null;
    }
    const isolatedDemo = (process.env.MARKETSTUDIO_ISOLATED_DEMO ?? "").trim() === "1";
    const demoPath = isolatedDemo && parsed.pathname === "/marketstudio-demo";
    if (isolatedDemo && !demoPath) return null;
    if (parsed.pathname !== "/" && parsed.pathname !== "" && !demoPath) {
      return null;
    }
    if (!localRuntime && parsed.protocol !== "https:") {
      return null;
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    return parsed.origin + (demoPath ? parsed.pathname : "");
  }

  if (!localRuntime) {
    return null;
  }

  if ((process.env.MARKETSTUDIO_ISOLATED_DEMO ?? "").trim() === "1") return null;

  const host = (process.env.MARKETSTUDIO_V3_API_HOST ?? "127.0.0.1").trim();
  const port = (process.env.MARKETSTUDIO_V3_API_PORT ?? "8101").trim();
  if (!host || /[\s/@?#]/.test(host)) {
    return null;
  }
  if (!/^\d{1,5}$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    return null;
  }
  return `http://${host}:${port}`;
}
