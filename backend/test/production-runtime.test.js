import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { once } from "node:events";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import bcrypt from "bcryptjs";
import { createApp, startServer } from "../src/server.js";
import { SharedLiveOperationsStore } from "../src/sharedLiveOperationsStore.js";

const temporaryDirectory = await mkdtemp(
  join(tmpdir(), "daavis-live-production-runtime-"),
);
const frontendDistDirectory = join(temporaryDirectory, "dist");
await mkdir(join(frontendDistDirectory, "assets"), { recursive: true });
await writeFile(
  join(frontendDistDirectory, "index.html"),
  "<!doctype html><title>Premium Collections</title>",
);
await writeFile(join(frontendDistDirectory, "sw.js"), "self.skipWaiting();");
await writeFile(
  join(frontendDistDirectory, "manifest.webmanifest"),
  JSON.stringify({ name: "Premium Collections" }),
);
await writeFile(
  join(frontendDistDirectory, "version.json"),
  JSON.stringify({ buildId: "production-build-1" }),
);
await writeFile(
  join(frontendDistDirectory, "assets", "app.123.js"),
  "window.appLoaded = true;",
);

const ownerPassword = randomBytes(32).toString("base64url");
const developerPassword = randomBytes(32).toString("base64url");
const environment = {
  NODE_ENV: "production",
  DEV_AUTH_USERNAME: "production-owner",
  DEV_AUTH_PASSWORD_HASH: await bcrypt.hash(ownerPassword, 12),
  DEV_SESSION_SECRET: randomBytes(32).toString("base64url"),
  DEV_ADMIN_USERNAME: "production-developer",
  DEV_ADMIN_PASSWORD_HASH: await bcrypt.hash(developerPassword, 12),
  SUPABASE_EXPECTED_PROJECT_REF: "abcdefghijklmnopqrst",
  SUPABASE_URL: "https://abcdefghijklmnopqrst.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: "test-server-only-key",
  APP_PUBLIC_ORIGIN: "https://premium.example",
  CORS_ALLOWED_ORIGINS: "https://pages.example",
};
let databaseOperational = true;
let readinessCheck = () => Promise.resolve(databaseOperational);
let publisherConfigRequests = 0;
const testPublisherConfig = {
  ingestionAddress: "rtmps://ingest.example.test",
  streamName: "native-route-test-key",
};
const sharedLiveOperationsStore = new SharedLiveOperationsStore({
  filePath: join(temporaryDirectory, "shared-live-operations.json"),
});
const app = createApp({
  env: environment,
  frontendDistDirectory,
  sharedLiveOperationsStore,
  youtubeLiveService: {
    async getPublisherConfig() {
      publisherConfigRequests += 1;
      return testPublisherConfig;
    },
  },
  databaseControlCentre: {
    async inspect() {
      return { databaseOperational };
    },
    checkReadiness() {
      return readinessCheck();
    },
  },
  startPushDeliveryWorker: false,
});
const server = startServer({
  env: { ...environment, PORT: "0" },
  app,
});
await once(server, "listening");
const origin = `http://127.0.0.1:${server.address().port}`;

test("hosted backend startup does not load local dotenv values", () => {
  const childEnvironment = {
    ...process.env,
    NODE_ENV: "production",
    RENDER_SERVICE_ID: "render-runtime-test",
  };
  delete childEnvironment.APP_PUBLIC_ORIGIN;
  delete childEnvironment.GOOGLE_OAUTH_REDIRECT_URI;
  const serverModuleUrl = new URL("../src/server.js", import.meta.url).href;
  const repositoryRoot = fileURLToPath(new URL("../..", import.meta.url));
  const script = [
    `await import(${JSON.stringify(serverModuleUrl)});`,
    "console.log(JSON.stringify({",
    "  originLoaded: Boolean(process.env.APP_PUBLIC_ORIGIN),",
    "  redirectLoaded: Boolean(process.env.GOOGLE_OAUTH_REDIRECT_URI),",
    "}));",
  ].join("\n");
  const result = spawnSync(
    process.execPath,
    ["--input-type=module", "-e", script],
    {
      cwd: repositoryRoot,
      env: childEnvironment,
      encoding: "utf8",
    },
  );

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout.trim()), {
    originLoaded: false,
    redirectLoaded: false,
  });
});

test("production server binds externally and serves the built application", async () => {
  assert.equal(server.address().address, "0.0.0.0");

  const shellResponse = await fetch(`${origin}/`);
  assert.equal(shellResponse.status, 200);
  assert.match(shellResponse.headers.get("cache-control"), /no-cache/);
  assert.equal(
    shellResponse.headers.get("x-content-type-options"),
    "nosniff",
  );
  assert.equal(
    shellResponse.headers.get("strict-transport-security"),
    "max-age=31536000; includeSubDomains",
  );
  assert.match(
    shellResponse.headers.get("content-security-policy") ?? "",
    /frame-ancestors 'none'/,
  );
  assert.match(
    shellResponse.headers.get("content-security-policy") ?? "",
    /script-src 'self' https:\/\/www\.youtube\.com/,
  );
  assert.match(
    shellResponse.headers.get("content-security-policy") ?? "",
    /style-src 'self' 'unsafe-inline' https:\/\/fonts\.googleapis\.com/,
  );
  assert.match(
    shellResponse.headers.get("content-security-policy") ?? "",
    /font-src 'self' data: https:\/\/fonts\.gstatic\.com/,
  );
  assert.match(await shellResponse.text(), /Premium Collections/);

  const clientRouteResponse = await fetch(`${origin}/owner/dashboard`);
  assert.equal(clientRouteResponse.status, 200);
  assert.match(await clientRouteResponse.text(), /Premium Collections/);

  const liveInvitationResponse = await fetch(`${origin}/live`);
  assert.equal(liveInvitationResponse.status, 200);
  assert.match(await liveInvitationResponse.text(), /Premium Collections/);

  const assetResponse = await fetch(`${origin}/assets/app.123.js`);
  assert.equal(assetResponse.status, 200);
  assert.match(assetResponse.headers.get("cache-control"), /immutable/);

  const workerResponse = await fetch(`${origin}/sw.js`);
  assert.equal(
    workerResponse.headers.get("service-worker-allowed"),
    "/",
  );

  const versionResponse = await fetch(`${origin}/version.json`);
  assert.equal(versionResponse.status, 200);
  assert.match(versionResponse.headers.get("cache-control"), /no-cache/);
  assert.deepEqual(await versionResponse.json(), {
    buildId: "production-build-1",
  });
});

test("public liveness is independent while readiness reflects database health", async () => {
  const health = await fetch(`${origin}/api/health`);
  assert.equal(health.status, 200);
  assert.deepEqual(await health.json(), { status: "alive" });
  assert.equal(health.headers.get("cache-control"), "no-store");

  const liveness = await fetch(`${origin}/api/health/live`);
  assert.equal(liveness.status, 200);
  assert.deepEqual(await liveness.json(), { status: "alive" });

  const readyResponse = await fetch(`${origin}/api/health/ready`);
  assert.equal(readyResponse.status, 200);
  assert.deepEqual(await readyResponse.json(), { status: "ready" });

  databaseOperational = false;
  const notReadyResponse = await fetch(`${origin}/api/health/ready`);
  assert.equal(notReadyResponse.status, 503);
  assert.deepEqual(await notReadyResponse.json(), {
    status: "not_ready",
    dependency: "database",
  });
});

test("readiness responds within its deadline when the dependency check stalls", async () => {
  const previousReadinessCheck = readinessCheck;
  readinessCheck = () => new Promise(() => {});
  const startedAt = Date.now();
  try {
    const response = await fetch(`${origin}/api/health/ready`);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), {
      status: "not_ready",
      dependency: "database",
    });
    assert.ok(Date.now() - startedAt < 3_500);
  } finally {
    readinessCheck = previousReadinessCheck;
  }
});

test("unknown API routes stay JSON 404s instead of returning the SPA shell", async () => {
  const response = await fetch(`${origin}/api/not-a-route`);
  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "API route not found." });
});

test("separate frontend origins receive explicit CORS authorization", async () => {
  const preflight = await fetch(`${origin}/api/dev-admin/login`, {
    method: "OPTIONS",
    headers: {
      Origin: "https://pages.example",
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "content-type",
    },
  });
  assert.equal(preflight.status, 204);
  assert.equal(
    preflight.headers.get("access-control-allow-origin"),
    "https://pages.example",
  );
  assert.equal(
    preflight.headers.get("access-control-allow-credentials"),
    "true",
  );

  const rejected = await fetch(`${origin}/api/dev-admin/login`, {
    method: "OPTIONS",
    headers: {
      Origin: "https://unapproved.example",
      "Access-Control-Request-Method": "POST",
    },
  });
  assert.equal(rejected.status, 404);
  assert.equal(rejected.headers.get("access-control-allow-origin"), null);
});

test("browser requests cannot read the native YouTube publisher configuration", async () => {
  let developerToken;
  for (const [loginPath, username, password] of [
    ["/api/dev-auth/login", environment.DEV_AUTH_USERNAME, ownerPassword],
    ["/api/dev-admin/login", environment.DEV_ADMIN_USERNAME, developerPassword],
  ]) {
    const login = await fetch(`${origin}${loginPath}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    assert.equal(login.status, 200);
    const { token } = await login.json();
    if (loginPath === "/api/dev-admin/login") developerToken = token;
    const response = await fetch(
      `${origin}/api/youtube/live/publisher-config?broadcastId=test-broadcast`,
      {
        headers: {
          Authorization: `Bearer ${token}`,
          Origin: "https://premium.example",
          "Sec-Fetch-Site": "same-origin",
          "Sec-Fetch-Mode": "cors",
          "Sec-Fetch-Dest": "empty",
          "X-Premium-Collections-Publisher": "android-native",
        },
      },
    );
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), {
      error: "The native publisher configuration is unavailable.",
    });
  }
  assert.equal(publisherConfigRequests, 0);

  assert.equal(typeof developerToken, "string");
  const nativeStyleResponse = await new Promise((resolve, reject) => {
    const request = httpRequest(
      `${origin}/api/youtube/live/publisher-config?broadcastId=test-broadcast`,
      {
        headers: {
          Authorization: `Bearer ${developerToken}`,
          "X-Premium-Collections-Publisher": "android-native",
        },
      },
      (response) => {
        const chunks = [];
        response.on("data", (chunk) => chunks.push(chunk));
        response.on("end", () =>
          resolve({
            status: response.statusCode,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    request.on("error", reject);
    request.end();
  });
  assert.equal(nativeStyleResponse.status, 200);
  assert.deepEqual(JSON.parse(nativeStyleResponse.body), testPublisherConfig);
  assert.equal(publisherConfigRequests, 1);
});

test("application shutdown closes active SSE streams", async () => {
  const response = await fetch(`${origin}/api/live-room/operations/events`);
  assert.equal(response.status, 200);
  const reader = response.body.getReader();
  const initialEvent = await reader.read();
  assert.equal(initialEvent.done, false);

  const shutdown = app.locals.shutdown();
  const streamEnd = await reader.read();
  await shutdown;
  assert.equal(streamEnd.done, true);
});

test.after(async () => {
  await app.locals.shutdown();
  await new Promise((resolvePromise, rejectPromise) => {
    server.close((error) => {
      if (error) {
        rejectPromise(error);
      } else {
        resolvePromise();
      }
    });
  });
  await rm(temporaryDirectory, { recursive: true, force: true });
});
