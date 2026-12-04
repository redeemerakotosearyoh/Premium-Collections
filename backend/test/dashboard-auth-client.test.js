import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const sessionValues = new Map();
const sessionStorage = {
  getItem(key) {
    return sessionValues.get(key) ?? null;
  },
  setItem(key, value) {
    sessionValues.set(key, value);
  },
  removeItem(key) {
    sessionValues.delete(key);
  },
};

globalThis.sessionStorage = sessionStorage;

async function loadTypeScriptModule(relativePath) {
  const source = await readFile(new URL(relativePath, import.meta.url), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.ES2022,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  return import(
    `data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`
  );
}

const ownerAuth = await loadTypeScriptModule(
  "../../src/features/business/devAuth.ts",
);
const developerAuth = await loadTypeScriptModule(
  "../../src/features/developer/devAdminAuth.ts",
);

test("owner and developer clients authenticate, restore, and clear rejected sessions", async () => {
  const originalFetch = globalThis.fetch;
  const requests = [];
  let rejectSession = false;
  let rejectLogin = false;
  const tokenByPath = {
    "/api/dev-auth/login": "owner-test-session",
    "/api/dev-admin/login": "developer-test-session",
  };
  const expiresAt = Date.now() + 60_000;

  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(input, "http://localhost");
    requests.push({ path: url.pathname, init });
    if (url.pathname.endsWith("/login")) {
      if (rejectLogin) {
        return new Response(JSON.stringify({ error: "Invalid credentials." }), {
          status: 401,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({ token: tokenByPath[url.pathname] }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    if (url.pathname.endsWith("/session")) {
      assert.match(
        init.headers?.Authorization ?? "",
        /^Bearer (owner|developer)-test-session$/,
      );
      if (rejectSession) {
        return new Response(
          JSON.stringify({ error: "Session is missing or invalid." }),
          { status: 401, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(
        JSON.stringify({ authenticated: true, expiresAt }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }

    throw new Error(`Unexpected authentication request: ${url.pathname}`);
  };

  try {
    assert.equal(
      await ownerAuth.authenticateDemoOwner({
        username: "owner-test",
        password: "test-only-password",
      }),
      true,
    );
    assert.equal(ownerAuth.getDemoSessionToken(), "owner-test-session");
    assert.equal(await ownerAuth.validateDemoSession(), true);

    assert.equal(
      await developerAuth.authenticateDeveloper({
        username: "developer-test",
        password: "test-only-password",
      }),
      true,
    );
    assert.equal(
      developerAuth.getDeveloperSessionToken(),
      "developer-test-session",
    );
    assert.equal(await developerAuth.validateDeveloperSession(), expiresAt);
    assert.deepEqual(
      requests.map(({ path }) => path),
      [
        "/api/dev-auth/login",
        "/api/dev-auth/session",
        "/api/dev-admin/login",
        "/api/dev-admin/session",
      ],
    );

    rejectLogin = true;
    assert.equal(
      await ownerAuth.authenticateDemoOwner({
        username: "owner-test",
        password: "wrong-test-password",
      }),
      false,
    );
    assert.equal(ownerAuth.getDemoSessionToken(), null);
    assert.equal(
      await developerAuth.authenticateDeveloper({
        username: "developer-test",
        password: "wrong-test-password",
      }),
      false,
    );
    assert.equal(developerAuth.getDeveloperSessionToken(), null);

    rejectLogin = false;
    await ownerAuth.authenticateDemoOwner({
      username: "owner-test",
      password: "test-only-password",
    });
    await developerAuth.authenticateDeveloper({
      username: "developer-test",
      password: "test-only-password",
    });
    rejectSession = true;
    assert.equal(await ownerAuth.validateDemoSession(), false);
    assert.equal(await developerAuth.validateDeveloperSession(), null);
    assert.equal(ownerAuth.getDemoSessionToken(), null);
    assert.equal(developerAuth.getDeveloperSessionToken(), null);
  } finally {
    globalThis.fetch = originalFetch;
    sessionValues.clear();
  }
});

test("authentication clients expose 502, empty, invalid JSON, 500, and network failures", async () => {
  const originalFetch = globalThis.fetch;
  const ownerFailures = [
    { status: 502, body: "", bodyType: "empty" },
    { status: 502, body: "not-json", bodyType: "invalid" },
    { status: 502, body: JSON.stringify({ error: "Backend unavailable." }), bodyType: "json" },
  ];

  try {
    for (const failure of ownerFailures) {
      globalThis.fetch = async () =>
        new Response(failure.body, {
          status: failure.status,
          headers: {
            "Content-Type":
              failure.bodyType === "json"
                ? "application/json"
                : "text/plain",
          },
        });
      await assert.rejects(
        ownerAuth.authenticateDemoOwner({
          username: "owner-test",
          password: "test-only-password",
        }),
        failure.bodyType === "empty"
          ? /empty response/
          : failure.bodyType === "invalid"
            ? /invalid JSON/
            : /Backend unavailable/,
      );
      await assert.rejects(
        developerAuth.authenticateDeveloper({
          username: "developer-test",
          password: "test-only-password",
        }),
        failure.bodyType === "empty"
          ? /empty response/
          : failure.bodyType === "invalid"
            ? /invalid JSON/
            : /Backend unavailable/,
      );
    }

    globalThis.fetch = async () =>
      new Response(JSON.stringify({ error: "Internal failure." }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      });
    await assert.rejects(
      ownerAuth.authenticateDemoOwner({
        username: "owner-test",
        password: "test-only-password",
      }),
      /Internal failure/,
    );
    await assert.rejects(
      developerAuth.authenticateDeveloper({
        username: "developer-test",
        password: "test-only-password",
      }),
      /Internal failure/,
    );

    globalThis.fetch = async () => {
      throw new TypeError("network unavailable");
    };
    await assert.rejects(
      ownerAuth.authenticateDemoOwner({
        username: "owner-test",
        password: "test-only-password",
      }),
      /service is unavailable/,
    );
    await assert.rejects(
      developerAuth.authenticateDeveloper({
        username: "developer-test",
        password: "test-only-password",
      }),
      /service is unavailable/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});
