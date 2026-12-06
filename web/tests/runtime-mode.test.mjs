import assert from "node:assert/strict";
import test from "node:test";
import { isLocalAiEnabled, isLocalDevMode, isPrivateAiProxyEnabled, isRegistrationClosed, resolveUpstreamApiBaseUrl } from "../app/lib/runtime-mode.ts";

function withEnv(vars, fn) {
  const keys = Object.keys(vars);
  const prev = Object.fromEntries(keys.map((k) => [k, process.env[k]]));
  for (const k of keys) {
    if (vars[k] === undefined) delete process.env[k];
    else process.env[k] = vars[k];
  }
  try {
    fn();
  } finally {
    for (const k of keys) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  }
}

test("local development/test enables local AI and host/port fallback", () => {
  withEnv(
    {
      MARKETSTUDIO_ENV: "test",
      VERCEL: undefined,
      MARKETSTUDIO_PUBLIC_MODE: undefined,
      MARKETSTUDIO_V3_API_URL: undefined,
      MARKETSTUDIO_V3_API_HOST: "127.0.0.1",
      MARKETSTUDIO_V3_API_PORT: "8101",
    },
    () => {
      assert.equal(isLocalDevMode(), true);
      assert.equal(isLocalAiEnabled(), true);
      assert.equal(resolveUpstreamApiBaseUrl(), "http://127.0.0.1:8101");
    },
  );
});

test("Vercel / production / public mode disables AI and requires HTTPS upstream URL in production/Vercel", () => {
  for (const envCase of [
    { MARKETSTUDIO_ENV: "production", VERCEL: undefined, MARKETSTUDIO_PUBLIC_MODE: undefined },
    { MARKETSTUDIO_ENV: "test", VERCEL: "1", MARKETSTUDIO_PUBLIC_MODE: undefined },
  ]) {
    withEnv(
      {
        ...envCase,
        MARKETSTUDIO_V3_API_URL: undefined,
        MARKETSTUDIO_V3_API_HOST: "127.0.0.1",
        MARKETSTUDIO_V3_API_PORT: "8101",
      },
      () => {
        assert.equal(isLocalDevMode(), false);
        assert.equal(isLocalAiEnabled(), false);
        assert.equal(resolveUpstreamApiBaseUrl(), null);
      },
    );
  }

  withEnv(
    {
      MARKETSTUDIO_ENV: "development",
      VERCEL: undefined,
      MARKETSTUDIO_PUBLIC_MODE: "1",
      MARKETSTUDIO_V3_API_URL: undefined,
      MARKETSTUDIO_V3_API_HOST: "127.0.0.1",
      MARKETSTUDIO_V3_API_PORT: "8101",
    },
    () => {
      assert.equal(isLocalDevMode(), false);
      assert.equal(isLocalAiEnabled(), false);
      assert.equal(resolveUpstreamApiBaseUrl(), "http://127.0.0.1:8101");
    },
  );

  withEnv(
    {
      MARKETSTUDIO_ENV: "production",
      VERCEL: "1",
      MARKETSTUDIO_PUBLIC_MODE: undefined,
      MARKETSTUDIO_V3_API_URL: "http://api.example.com",
    },
    () => {
      assert.equal(resolveUpstreamApiBaseUrl(), null);
    },
  );

  withEnv(
    {
      MARKETSTUDIO_ENV: "production",
      VERCEL: "1",
      MARKETSTUDIO_PUBLIC_MODE: undefined,
      MARKETSTUDIO_V3_API_URL: "https://user:pass@api.example.com",
    },
    () => {
      assert.equal(resolveUpstreamApiBaseUrl(), null);
    },
  );

  withEnv(
    {
      MARKETSTUDIO_ENV: "production",
      VERCEL: "1",
      MARKETSTUDIO_PUBLIC_MODE: undefined,
      MARKETSTUDIO_V3_API_URL: "https://api.example.com/v1",
    },
    () => {
      assert.equal(resolveUpstreamApiBaseUrl(), null);
    },
  );

  withEnv(
    {
      MARKETSTUDIO_ENV: "production",
      VERCEL: "1",
      MARKETSTUDIO_PUBLIC_MODE: undefined,
      MARKETSTUDIO_V3_API_URL: "https://api.example.com/",
    },
    () => {
      assert.equal(resolveUpstreamApiBaseUrl(), "https://api.example.com");
    },
  );
});

test("isRegistrationClosed detects explicit closed registration mode", () => {
  withEnv({ MARKETSTUDIO_REGISTRATION_MODE: undefined }, () => {
    assert.equal(isRegistrationClosed(), false);
  });
  withEnv({ MARKETSTUDIO_REGISTRATION_MODE: "open" }, () => {
    assert.equal(isRegistrationClosed(), false);
  });
  withEnv({ MARKETSTUDIO_REGISTRATION_MODE: "closed" }, () => {
    assert.equal(isRegistrationClosed(), true);
  });
  withEnv({ MARKETSTUDIO_REGISTRATION_MODE: " CLOSED " }, () => {
    assert.equal(isRegistrationClosed(), true);
  });
});

test("isolated demo permits only its dedicated upstream prefix", () => {
  withEnv({ MARKETSTUDIO_ENV: "production", VERCEL: "1", MARKETSTUDIO_ISOLATED_DEMO: "1", MARKETSTUDIO_V3_API_URL: "https://api.example.com/marketstudio-demo" }, () => {
    assert.equal(resolveUpstreamApiBaseUrl(), "https://api.example.com/marketstudio-demo");
  });
  withEnv({ MARKETSTUDIO_ENV: "production", VERCEL: "1", MARKETSTUDIO_ISOLATED_DEMO: undefined, MARKETSTUDIO_V3_API_URL: "https://api.example.com/marketstudio-demo" }, () => {
    assert.equal(resolveUpstreamApiBaseUrl(), null);
  });
  withEnv({ MARKETSTUDIO_ENV: "production", VERCEL: "1", MARKETSTUDIO_ISOLATED_DEMO: "1", MARKETSTUDIO_V3_API_URL: "http://api.example.com/marketstudio-demo" }, () => {
    assert.equal(resolveUpstreamApiBaseUrl(), null);
  });
  withEnv({ MARKETSTUDIO_ENV: "production", VERCEL: "1", MARKETSTUDIO_ISOLATED_DEMO: "1", MARKETSTUDIO_V3_API_URL: "https://api.example.com" }, () => {
    assert.equal(resolveUpstreamApiBaseUrl(), null);
  });
});

test("production private AI stays suspended with the previous proxy configuration", () => {
  withEnv({
    MARKETSTUDIO_ENV: "production",
    MARKETSTUDIO_PUBLIC_MODE: "0",
    MARKETSTUDIO_PRIVATE_AI: "1",
    MARKETSTUDIO_REGISTRATION_MODE: "closed",
    MARKETSTUDIO_PROXY_SECRET: "synthetic-proxy-secret-for-tests",
  }, () => {
    assert.equal(isPrivateAiProxyEnabled(), false);
    assert.equal(isLocalAiEnabled(), false);
  });
});
