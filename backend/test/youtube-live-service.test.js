import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  YouTubeLiveService,
  YouTubeOAuthError,
} from "../src/youtubeLiveService.js";

test("YouTube OAuth and broadcast creation keep secrets out of public status", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "premium-youtube-oauth-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const requests = [];
  const fetchImpl = async (input, init = {}) => {
    const url = String(input);
    requests.push({ url, init });
    if (url === "https://oauth2.googleapis.com/token") {
      return {
        ok: true,
        json: async () => ({
          access_token: "test-access-token",
          refresh_token: "test-refresh-token",
          expires_in: 3600,
          scope: "https://www.googleapis.com/auth/youtube.force-ssl",
        }),
      };
    }
    if (url.includes("/channels?")) {
      return {
        ok: true,
        json: async () => ({
          items: [{
            id: "test-channel-id",
            snippet: {
              title: "Test channel",
            },
          }],
        }),
      };
    }
    if (url.includes("/liveStreams")) {
      return {
        ok: true,
        json: async () => ({
          id: "test-stream-id",
          snippet: { channelId: "test-channel-id" },
          cdn: {
            ingestionInfo: {
              ingestionAddress: "rtmps://a.rtmps.youtube.com/live2",
              rtmpsIngestionAddress: "rtmps://a.rtmps.youtube.com/live2",
              streamName: "test-secret-stream-key",
            },
          },
        }),
      };
    }
    if (url.includes("/liveBroadcasts") && init.method === "POST") {
      return {
        ok: true,
        json: async () => ({
          id: "dQw4w9WgXcQ",
          snippet: { channelId: "test-channel-id" },
          status: { lifeCycleStatus: "created" },
        }),
      };
    }
    return {
      ok: false,
      status: 404,
      json: async () => ({
        error: { status: "NOT_FOUND", errors: [{ reason: "notFound" }] },
      }),
    };
  };
  const service = new YouTubeLiveService({
    env: {
      GOOGLE_OAUTH_CLIENT_ID: "test-client-id",
      GOOGLE_OAUTH_CLIENT_SECRET: "test-client-secret",
      GOOGLE_OAUTH_REDIRECT_URI: "https://example.com/api/youtube/oauth/callback",
      YOUTUBE_OAUTH_ENCRYPTION_KEY: "x".repeat(32),
    },
    filePath: join(directory, "youtube-oauth.enc"),
    fetchImpl,
  });

  const authorizationUrl = service.createAuthorizationUrl("test-state");
  const authorizationParameters = new URL(authorizationUrl).searchParams;
  assert.equal(authorizationParameters.get("response_type"), "code");
  assert.equal(authorizationParameters.get("access_type"), "offline");
  assert.equal(authorizationParameters.get("prompt"), "consent");
  assert.equal(
    authorizationParameters.get("redirect_uri"),
    "https://example.com/api/youtube/oauth/callback",
  );
  assert.equal(
    authorizationParameters.get("scope"),
    "https://www.googleapis.com/auth/youtube.force-ssl",
  );
  assert.equal(authorizationParameters.get("state"), "test-state");

  const authorized = await service.exchangeAuthorizationCode("test-code");
  assert.equal(authorized.authorized, true);
  assert.equal(authorized.channel.id, "test-channel-id");
  const broadcast = await service.createBroadcast({
    title: "Premium Collections Live",
  });
  assert.equal(broadcast.broadcastId, "dQw4w9WgXcQ");
  assert.equal(broadcast.videoId, "dQw4w9WgXcQ");
  assert.equal(broadcast.streamKeyConfigured, true);
  assert.equal(
    JSON.stringify(broadcast).includes("test-secret-stream-key"),
    false,
  );
  const broadcastInsert = requests.find(
    ({ url, init }) =>
      new URL(url).pathname === "/youtube/v3/liveBroadcasts" &&
      init.method === "POST",
  );
  assert.ok(broadcastInsert);
  const broadcastInsertBody = JSON.parse(broadcastInsert.init.body);
  assert.equal(
    broadcastInsertBody.contentDetails.latencyPreference,
    "low",
  );
  assert.equal(broadcastInsertBody.contentDetails.enableDvr, false);
  const bindRequest = requests.find(
    ({ url, init }) =>
      new URL(url).pathname === "/youtube/v3/liveBroadcasts/bind" &&
      init.method === "POST",
  );
  assert.ok(bindRequest);
  const bindParameters = new URL(bindRequest.url).searchParams;
  assert.equal(bindParameters.get("id"), broadcast.broadcastId);
  assert.equal(bindParameters.get("streamId"), "test-stream-id");

  const status = await service.getStatus();
  assert.equal(status.authorized, true);
  assert.equal(status.channel.title, "Test channel");
  assert.equal(status.broadcast?.broadcastId, "dQw4w9WgXcQ");
  assert.equal(
    JSON.stringify(status).includes("test-secret-stream-key"),
    false,
  );
  const publisherConfig = await service.getPublisherConfig(
    "dQw4w9WgXcQ",
  );
  assert.equal(publisherConfig.protocol, "rtmps");
  assert.equal(publisherConfig.ingestionAddress.startsWith("rtmps://"), true);
  assert.equal(
    requests.some(({ init }) =>
      JSON.stringify(init?.body ?? "").includes("test-secret-stream-key"),
    ),
    false,
  );
  assert.equal(
    requests.some(
      ({ url, init }) =>
        url.includes("/liveStreams") &&
        init?.method === "POST" &&
        init?.headers?.Authorization === "Bearer test-access-token",
    ),
    true,
  );
});

test("YouTube live transition waits for an active stream", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "premium-youtube-readiness-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const requests = [];
  const fetchImpl = async (input, init = {}) => {
    const url = String(input);
    requests.push({ url, init });
    if (url === "https://oauth2.googleapis.com/token") {
      return {
        ok: true,
        json: async () => ({
          access_token: "test-access-token",
          refresh_token: "test-refresh-token",
          expires_in: 3600,
        }),
      };
    }
    if (url.includes("/channels?")) {
      return {
        ok: true,
        json: async () => ({
          items: [{
            id: "test-channel-id",
            snippet: { title: "Test channel" },
          }],
        }),
      };
    }
    if (url.includes("/liveStreams")) {
      if (init.method === "POST") {
        return {
          ok: true,
          json: async () => ({
            id: "test-stream-id",
            snippet: { channelId: "test-channel-id" },
            cdn: {
              ingestionInfo: {
                rtmpsIngestionAddress: "rtmps://a.rtmps.youtube.com/live2",
                streamName: "test-stream-key",
              },
            },
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          items: [
            {
              id: "test-stream-id",
              status: { streamStatus: "active" },
            },
          ],
        }),
      };
    }
    if (url.includes("/liveBroadcasts") && url.includes("/bind")) {
      return {
        ok: true,
        json: async () => ({ id: "dQw4w9WgXcQ" }),
      };
    }
    if (url.includes("/liveBroadcasts/transition")) {
      return {
        ok: true,
        json: async () => ({
          id: "dQw4w9WgXcQ",
          status: { lifeCycleStatus: "live" },
        }),
      };
    }
    if (url.includes("/liveBroadcasts")) {
      return {
        ok: true,
        json: async () => ({
          id: "dQw4w9WgXcQ",
          snippet: { channelId: "test-channel-id" },
          status: { lifeCycleStatus: "created" },
        }),
      };
    }
    return {
      ok: false,
      status: 404,
      json: async () => ({ error: { errors: [{ reason: "notFound" }] } }),
    };
  };
  const service = new YouTubeLiveService({
    env: {
      GOOGLE_OAUTH_CLIENT_ID: "test-client-id",
      GOOGLE_OAUTH_CLIENT_SECRET: "test-client-secret",
      GOOGLE_OAUTH_REDIRECT_URI: "https://example.com/api/youtube/oauth/callback",
      YOUTUBE_OAUTH_ENCRYPTION_KEY: "x".repeat(32),
    },
    filePath: join(directory, "youtube-oauth.enc"),
    fetchImpl,
  });
  await service.exchangeAuthorizationCode("test-code");
  await service.createBroadcast({ title: "Premium Collections Live" });
  const result = await service.transitionBroadcast("dQw4w9WgXcQ", "live");
  assert.equal(result.status, "live");
  assert.equal(
    requests.some(({ url }) => url.includes("/liveStreams?part=status")),
    true,
  );
});

test("YouTube broadcast creation rejects a stale active broadcast", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "premium-youtube-stale-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let streamCreateCalls = 0;
  const fetchImpl = async (input, init = {}) => {
    const url = String(input);
    if (url === "https://oauth2.googleapis.com/token") {
      return {
        ok: true,
        json: async () => ({
          access_token: "test-access-token",
          refresh_token: "test-refresh-token",
          expires_in: 3600,
        }),
      };
    }
    if (url.includes("/channels?")) {
      return {
        ok: true,
        json: async () => ({
          items: [{
            id: "test-channel-id",
            snippet: { title: "Test channel" },
          }],
        }),
      };
    }
    if (url.includes("/liveStreams") && init.method === "POST") {
      streamCreateCalls += 1;
      return {
        ok: true,
        json: async () => ({
          id: "test-stream-id",
          snippet: { channelId: "test-channel-id" },
          cdn: {
            ingestionInfo: {
              rtmpsIngestionAddress: "rtmps://a.rtmps.youtube.com/live2",
              streamName: "test-stream-key",
            },
          },
        }),
      };
    }
    if (url.includes("/liveBroadcasts") && init.method === "POST") {
      return {
        ok: true,
        json: async () => ({
          id: "dQw4w9WgXcQ",
          snippet: { channelId: "test-channel-id" },
          status: { lifeCycleStatus: "created" },
        }),
      };
    }
    if (url.includes("/liveBroadcasts/bind")) {
      return {
        ok: true,
        json: async () => ({ id: "dQw4w9WgXcQ" }),
      };
    }
    return {
      ok: false,
      status: 404,
      json: async () => ({ error: { errors: [{ reason: "notFound" }] } }),
    };
  };
  const service = new YouTubeLiveService({
    env: {
      GOOGLE_OAUTH_CLIENT_ID: "test-client-id",
      GOOGLE_OAUTH_CLIENT_SECRET: "test-client-secret",
      GOOGLE_OAUTH_REDIRECT_URI: "https://example.com/api/youtube/oauth/callback",
      YOUTUBE_OAUTH_ENCRYPTION_KEY: "x".repeat(32),
    },
    filePath: join(directory, "youtube-oauth.enc"),
    fetchImpl,
  });
  await service.exchangeAuthorizationCode("test-code");
  await service.createBroadcast({ title: "Premium Collections Live" });
  await assert.rejects(
    service.createBroadcast({ title: "Duplicate Premium Collections Live" }),
    (error) => error.status === 409,
  );
  assert.equal(streamCreateCalls, 1);
  await service.transitionBroadcast("dQw4w9WgXcQ", "complete");
  await service.createBroadcast({ title: "Premium Collections Next Live" });
  assert.equal(streamCreateCalls, 2);
});

test("multiple YouTube channels require explicit selection and survive restart", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "premium-youtube-selection-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "youtube-oauth.enc");
  const requests = [];
  const fetchImpl = async (input, init = {}) => {
    const url = String(input);
    requests.push({ url, init });
    if (url === "https://oauth2.googleapis.com/token") {
      const requestBody = new URLSearchParams(init.body);
      if (requestBody.get("grant_type") === "refresh_token") {
        return {
          ok: true,
          json: async () => ({
            access_token: "restarted-access-token",
            expires_in: 3600,
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          access_token: "original-access-token",
          refresh_token: "durable-refresh-token",
          expires_in: 3600,
          scope: "https://www.googleapis.com/auth/youtube.force-ssl",
        }),
      };
    }
    if (url.includes("/channels?")) {
      return {
        ok: true,
        json: async () => ({
          items: [
            {
              id: "channel-one",
              snippet: {
                title: "Channel One",
              },
            },
            {
              id: "channel-two",
              snippet: {
                title: "Channel Two",
              },
            },
          ],
        }),
      };
    }
    return {
      ok: false,
      status: 404,
      json: async () => ({
        error: { status: "NOT_FOUND", errors: [{ reason: "notFound" }] },
      }),
    };
  };
  const env = {
    NODE_ENV: "test",
    GOOGLE_OAUTH_CLIENT_ID: "test-client-id",
    GOOGLE_OAUTH_CLIENT_SECRET: "test-client-secret",
    GOOGLE_OAUTH_REDIRECT_URI: "https://example.com/api/youtube/oauth/callback",
    YOUTUBE_OAUTH_ENCRYPTION_KEY: "x".repeat(32),
  };
  const service = new YouTubeLiveService({ env, filePath, fetchImpl });
  const pending = await service.exchangeAuthorizationCode("test-code");
  assert.equal(pending.connectionStatus, "channel_selection_required");
  assert.equal(pending.connected, false);
  assert.deepEqual(
    pending.availableChannels.map(({ id }) => id),
    ["channel-one", "channel-two"],
  );

  const selected = await service.selectChannel("channel-two");
  assert.equal(selected.connectionStatus, "connected");
  assert.equal(selected.channel.id, "channel-two");

  const storedText = await readFile(filePath, "utf8");
  assert.equal(storedText.includes("original-access-token"), false);
  assert.equal(storedText.includes("durable-refresh-token"), false);
  const persisted = JSON.parse(storedText);
  persisted.tokens.expires_at = new Date(0).toISOString();
  await writeFile(filePath, JSON.stringify(persisted));

  const restartedService = new YouTubeLiveService({
    env,
    filePath,
    fetchImpl,
  });
  const afterRestart = await restartedService.getStatus();
  assert.equal(afterRestart.connectionStatus, "connected");
  assert.equal(afterRestart.channel.id, "channel-two");
  assert.equal(
    requests.some(({ url, init }) => {
      if (url !== "https://oauth2.googleapis.com/token") {
        return false;
      }
      return new URLSearchParams(init.body).get("refresh_token") ===
        "durable-refresh-token";
    }),
    true,
  );
});

test("YouTube OAuth status reports Supabase persistence failures without connecting", async () => {
  const service = new YouTubeLiveService({
    env: {
      NODE_ENV: "production",
      GOOGLE_OAUTH_CLIENT_ID: "test-client-id",
      GOOGLE_OAUTH_CLIENT_SECRET: "test-client-secret",
      GOOGLE_OAUTH_REDIRECT_URI: "https://example.com/api/youtube/oauth/callback",
      APP_PUBLIC_ORIGIN: "https://example.com",
      YOUTUBE_OAUTH_ENCRYPTION_KEY: "x".repeat(32),
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
    },
    fetchImpl: async () => ({
      ok: false,
      status: 404,
      headers: { get: () => null },
      text: async () =>
        JSON.stringify({
          code: "PGRST205",
          message: "Could not find the table in the schema cache",
        }),
    }),
  });

  const status = await service.getStatus();
  assert.equal(status.connected, false);
  assert.equal(status.connectionStatus, "error");
  assert.equal(status.errorCode, "supabase_persistence_failed");
  assert.equal(status.storageMode, "supabase");
});

test("Supabase stores encrypted tokens and verified YouTube channel metadata", async () => {
  let storedRow = null;
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(String(input));
    if (url.hostname === "example.supabase.co") {
      if (init.method === "GET") {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify(storedRow ? [storedRow] : []),
        };
      }
      storedRow = JSON.parse(init.body);
      return { ok: true, status: 204, text: async () => "" };
    }
    if (url.href === "https://oauth2.googleapis.com/token") {
      return {
        ok: true,
        json: async () => ({
          access_token: "supabase-access-token",
          refresh_token: "supabase-refresh-token",
          expires_in: 3600,
          scope: "https://www.googleapis.com/auth/youtube.force-ssl",
        }),
      };
    }
    if (url.pathname.endsWith("/channels")) {
      return {
        ok: true,
        json: async () => ({
          items: [{
            id: "supabase-channel-id",
            snippet: {
              title: "Persisted channel",
            },
          }],
        }),
      };
    }
    throw new Error(`Unexpected mocked request: ${url.origin}${url.pathname}`);
  };
  const env = {
    NODE_ENV: "production",
    GOOGLE_OAUTH_CLIENT_ID: "test-client-id",
    GOOGLE_OAUTH_CLIENT_SECRET: "test-client-secret",
    GOOGLE_OAUTH_REDIRECT_URI: "https://example.com/api/youtube/oauth/callback",
    APP_PUBLIC_ORIGIN: "https://example.com",
    YOUTUBE_OAUTH_ENCRYPTION_KEY: "x".repeat(32),
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
  };
  const service = new YouTubeLiveService({ env, fetchImpl });
  const authorized = await service.exchangeAuthorizationCode("test-code");

  assert.equal(authorized.connected, true);
  assert.equal(authorized.channel.id, "supabase-channel-id");
  assert.equal(storedRow.youtube_channel_title, "Persisted channel");
  assert.equal(storedRow.youtube_channel_id, "supabase-channel-id");
  assert.notEqual(storedRow.encrypted_access_token, "supabase-access-token");
  assert.notEqual(storedRow.encrypted_refresh_token, "supabase-refresh-token");
  assert.equal(JSON.stringify(storedRow).includes("supabase-refresh-token"), false);

  const restartedService = new YouTubeLiveService({ env, fetchImpl });
  const restartedStatus = await restartedService.getStatus();
  assert.equal(restartedStatus.connected, true);
  assert.equal(restartedStatus.channel.id, "supabase-channel-id");
  assert.equal(restartedStatus.authorizedAt, storedRow.authorized_at);
});

test("OAuth rejects missing refresh tokens and verifies a selected channel before broadcast creation", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "premium-youtube-guard-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let returnMissingRefreshToken = true;
  let broadcastInsertCalls = 0;
  let streamDeleteCalls = 0;
  const fetchImpl = async (input, init = {}) => {
    const url = String(input);
    if (url === "https://oauth2.googleapis.com/token") {
      if (returnMissingRefreshToken) {
        return {
          ok: true,
          json: async () => ({
            access_token: "access-without-refresh",
            expires_in: 3600,
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          access_token: "test-access-token",
          refresh_token: "test-refresh-token",
          expires_in: 3600,
          scope: "https://www.googleapis.com/auth/youtube.force-ssl",
        }),
      };
    }
    if (url.includes("/channels?")) {
      return {
        ok: true,
        json: async () => ({
          items: [{
            id: "test-channel-id",
            snippet: { title: "Test channel" },
          }],
        }),
      };
    }
    if (url.includes("/liveStreams") && init.method === "POST") {
      return {
        ok: true,
        json: async () => ({
          id: "test-stream-id",
          snippet: { channelId: "different-channel-id" },
          cdn: {
            ingestionInfo: {
              rtmpsIngestionAddress: "rtmps://a.rtmps.youtube.com/live2",
              streamName: "test-stream-key",
            },
          },
        }),
      };
    }
    if (url.includes("/liveStreams") && init.method === "DELETE") {
      streamDeleteCalls += 1;
      return { ok: true, json: async () => ({}) };
    }
    if (url.includes("/liveBroadcasts") && init.method === "POST") {
      broadcastInsertCalls += 1;
    }
    return {
      ok: false,
      status: 404,
      json: async () => ({ error: { errors: [{ reason: "notFound" }] } }),
    };
  };
  const service = new YouTubeLiveService({
    env: {
      NODE_ENV: "test",
      GOOGLE_OAUTH_CLIENT_ID: "test-client-id",
      GOOGLE_OAUTH_CLIENT_SECRET: "test-client-secret",
      GOOGLE_OAUTH_REDIRECT_URI: "https://example.com/api/youtube/oauth/callback",
      YOUTUBE_OAUTH_ENCRYPTION_KEY: "x".repeat(32),
    },
    filePath: join(directory, "youtube-oauth.enc"),
    fetchImpl,
  });

  await assert.rejects(
    service.exchangeAuthorizationCode("test-code"),
    (error) =>
      error instanceof YouTubeOAuthError &&
      error.code === "missing_refresh_token",
  );
  returnMissingRefreshToken = false;
  await service.exchangeAuthorizationCode("test-code");
  await assert.rejects(
    service.createBroadcast({ title: "Premium Collections Live" }),
    (error) =>
      error instanceof YouTubeOAuthError &&
      error.code === "selected_channel_mismatch",
  );
  assert.equal(broadcastInsertCalls, 0);
  assert.equal(streamDeleteCalls, 1);
});

test("YouTube status reports disabled Data API and invalid production redirects", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "premium-youtube-errors-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let apiEnabled = true;
  const fetchImpl = async (input) => {
    const url = String(input);
    if (url === "https://oauth2.googleapis.com/token") {
      return {
        ok: true,
        json: async () => ({
          access_token: "test-access-token",
          refresh_token: "test-refresh-token",
          expires_in: 3600,
          scope: "https://www.googleapis.com/auth/youtube.force-ssl",
        }),
      };
    }
    if (url.includes("/channels?")) {
      return apiEnabled
        ? {
            ok: true,
            json: async () => ({
              items: [{
                id: "test-channel-id",
                snippet: { title: "Test channel" },
              }],
            }),
          }
        : {
            ok: false,
            status: 403,
            json: async () => ({
              error: {
                status: "PERMISSION_DENIED",
                errors: [{ reason: "accessNotConfigured" }],
              },
            }),
          };
    }
    throw new Error(`Unexpected mocked request: ${url}`);
  };
  const env = {
    NODE_ENV: "production",
    GOOGLE_OAUTH_CLIENT_ID: "test-client-id",
    GOOGLE_OAUTH_CLIENT_SECRET: "test-client-secret",
    GOOGLE_OAUTH_REDIRECT_URI: "https://example.com/api/youtube/oauth/callback",
    APP_PUBLIC_ORIGIN: "https://example.com",
    YOUTUBE_OAUTH_ENCRYPTION_KEY: "x".repeat(32),
  };
  const service = new YouTubeLiveService({
    env: { ...env, NODE_ENV: "test" },
    filePath: join(directory, "youtube-oauth.enc"),
    fetchImpl,
  });
  await service.exchangeAuthorizationCode("test-code");
  apiEnabled = false;
  const apiStatus = await service.getStatus();
  assert.equal(apiStatus.connected, false);
  assert.equal(apiStatus.errorCode, "youtube_data_api_disabled");

  const invalidRedirectService = new YouTubeLiveService({
    env: {
      ...env,
      GOOGLE_OAUTH_REDIRECT_URI:
        "https://other.example.com/api/youtube/oauth/callback",
    },
    filePath: join(directory, "unused.enc"),
    fetchImpl,
  });
  assert.equal(invalidRedirectService.status.configured, false);
  assert.equal(
    invalidRedirectService.status.configurationError,
    "invalid_google_oauth_redirect_uri",
  );
  assert.throws(
    () => invalidRedirectService.createAuthorizationUrl("state"),
    (error) => error.code === "invalid_google_oauth_redirect_uri",
  );

  const missingOAuthService = new YouTubeLiveService({
    env: {
      ...env,
      GOOGLE_OAUTH_CLIENT_ID: "",
      GOOGLE_OAUTH_CLIENT_SECRET: "",
      GOOGLE_OAUTH_REDIRECT_URI: "",
    },
    filePath: join(directory, "missing-oauth.enc"),
    fetchImpl,
  });
  assert.equal(missingOAuthService.status.configured, false);
  assert.equal(
    missingOAuthService.status.configurationError,
    "missing_google_oauth_configuration",
  );
  assert.throws(
    () => missingOAuthService.createAuthorizationUrl("state"),
    (error) =>
      error.code === "missing_google_oauth_configuration" &&
      error.message.includes("redirect URI"),
  );

  const missingEncryptionService = new YouTubeLiveService({
    env: { ...env, YOUTUBE_OAUTH_ENCRYPTION_KEY: "" },
    filePath: join(directory, "missing-encryption.enc"),
    fetchImpl,
  });
  assert.equal(missingEncryptionService.status.configured, false);
  assert.equal(
    missingEncryptionService.status.configurationError,
    "missing_encryption_key",
  );
});

test("revoked YouTube refresh tokens require Developer reconnection", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "premium-youtube-revoked-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const fetchImpl = async (input, init = {}) => {
    const url = String(input);
    if (url === "https://oauth2.googleapis.com/token") {
      const grantType = new URLSearchParams(init.body).get("grant_type");
      if (grantType === "authorization_code") {
        return {
          ok: true,
          json: async () => ({
            access_token: "test-access-token",
            refresh_token: "revoked-refresh-token",
            expires_in: 0,
            scope: "https://www.googleapis.com/auth/youtube.force-ssl",
          }),
        };
      }
      assert.equal(grantType, "refresh_token");
      return {
        ok: false,
        status: 400,
        json: async () => ({ error: "invalid_grant" }),
      };
    }
    if (url.includes("/channels?")) {
      return {
        ok: true,
        json: async () => ({
          items: [{
            id: "verified-channel-id",
            snippet: { title: "Verified channel" },
          }],
        }),
      };
    }
    throw new Error(`Unexpected mocked request: ${url}`);
  };
  const service = new YouTubeLiveService({
    env: {
      NODE_ENV: "test",
      GOOGLE_OAUTH_CLIENT_ID: "test-client-id",
      GOOGLE_OAUTH_CLIENT_SECRET: "test-client-secret",
      GOOGLE_OAUTH_REDIRECT_URI:
        "https://example.com/api/youtube/oauth/callback",
      YOUTUBE_OAUTH_ENCRYPTION_KEY: "x".repeat(32),
    },
    filePath: join(directory, "youtube-oauth.enc"),
    fetchImpl,
  });

  const status = await service.exchangeAuthorizationCode("test-code");

  assert.equal(status.connected, false);
  assert.equal(status.connectionStatus, "reauthorization_required");
  assert.equal(status.errorCode, "authorization_expired_or_revoked");
  assert.equal(JSON.stringify(status).includes("revoked-refresh-token"), false);
});

test("production OAuth diagnostics accept the exact configured Render callback", () => {
  const env = {
    NODE_ENV: "production",
    APP_PUBLIC_ORIGIN: "https://premium-collections.onrender.com",
    GOOGLE_OAUTH_REDIRECT_URI:
      "https://premium-collections.onrender.com/api/youtube/oauth/callback",
    GOOGLE_OAUTH_CLIENT_ID: "test-client-id",
    GOOGLE_OAUTH_CLIENT_SECRET: "test-client-secret",
    YOUTUBE_OAUTH_ENCRYPTION_KEY: "x".repeat(32),
    SUPABASE_URL: "https://project.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
    RENDER_GIT_COMMIT: "a".repeat(40),
  };
  const service = new YouTubeLiveService({
    env,
    filePath: "unused.enc",
  });

  assert.equal(service.status.configured, true);
  assert.deepEqual(service.status.redirectDiagnostics, {
    publicOriginConfigured: true,
    redirectUriConfigured: true,
    originMatches: true,
    callbackPathMatches: true,
    productionConfigurationValid: true,
    configurationValid: true,
    failedConditions: [],
    productionFailedConditions: [],
  });
  assert.equal(service.status.deploymentCommit, "a".repeat(40));
  assert.equal(
    JSON.stringify(service.status.redirectDiagnostics).includes(
      "premium-collections.onrender.com",
    ),
    false,
  );
});

test("production OAuth diagnostics identify redirect mismatch conditions", () => {
  const baseEnvironment = {
    NODE_ENV: "production",
    APP_PUBLIC_ORIGIN: "https://premium-collections.onrender.com",
    GOOGLE_OAUTH_REDIRECT_URI:
      "https://premium-collections.onrender.com/api/youtube/oauth/callback",
    GOOGLE_OAUTH_CLIENT_ID: "test-client-id",
    GOOGLE_OAUTH_CLIENT_SECRET: "test-client-secret",
    YOUTUBE_OAUTH_ENCRYPTION_KEY: "x".repeat(32),
    SUPABASE_URL: "https://project.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "test-service-role-key",
  };
  const failures = [
    {
      redirectUri:
        "https://other.onrender.com/api/youtube/oauth/callback",
      condition: "origin_mismatch",
    },
    {
      redirectUri:
        "https://premium-collections.onrender.com/api/youtube/callback",
      condition: "callback_path_mismatch",
    },
    {
      redirectUri:
        " https://premium-collections.onrender.com/api/youtube/oauth/callback ",
      condition: "google_oauth_redirect_uri_has_whitespace",
    },
    {
      redirectUri:
        "https://premium-collections.onrender.com:443/api/youtube/oauth/callback",
      condition: "redirect_uri_is_not_canonical",
    },
  ];

  for (const { redirectUri, condition } of failures) {
    const service = new YouTubeLiveService({
      env: {
        ...baseEnvironment,
        GOOGLE_OAUTH_REDIRECT_URI: redirectUri,
      },
      filePath: "unused.enc",
    });
    assert.equal(service.status.configured, false);
    assert.equal(
      service.status.redirectDiagnostics.productionConfigurationValid,
      false,
    );
    assert.ok(
      service.status.redirectDiagnostics.failedConditions.includes(condition),
      condition,
    );
  }
});

test("local OAuth diagnostics continue to allow the configured localhost callback", () => {
  const service = new YouTubeLiveService({
    env: {
      NODE_ENV: "development",
      APP_PUBLIC_ORIGIN: "http://localhost:4173",
      GOOGLE_OAUTH_REDIRECT_URI:
        "http://localhost:4173/api/youtube/oauth/callback",
      GOOGLE_OAUTH_CLIENT_ID: "test-client-id",
      GOOGLE_OAUTH_CLIENT_SECRET: "test-client-secret",
      YOUTUBE_OAUTH_ENCRYPTION_KEY: "x".repeat(32),
    },
    filePath: "unused.enc",
  });

  assert.equal(service.status.redirectDiagnostics.configurationValid, true);
  assert.equal(
    service.status.redirectDiagnostics.productionConfigurationValid,
    false,
  );
  assert.ok(
    service.status.redirectDiagnostics.productionFailedConditions.includes(
      "redirect_uri_must_use_https_in_production",
    ),
  );
});
