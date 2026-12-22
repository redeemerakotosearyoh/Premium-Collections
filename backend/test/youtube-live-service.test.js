import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import {
  YouTubeLiveService,
  YouTubeOAuthError,
} from "../src/youtubeLiveService.js";

async function createPostgresBackedYouTubeHarness(t, options = {}) {
  const db = new PGlite();
  await db.exec(`
    create table youtube_oauth_broadcast_accounts (
      account_subject text primary key,
      encrypted_access_token text,
      encrypted_refresh_token text,
      token_expires_at timestamptz,
      authorized_at timestamptz,
      youtube_channel_id text,
      youtube_channel_title text,
      broadcast_id text,
      stream_id text,
      attempt_id uuid,
      encrypted_ingestion_address text,
      encrypted_stream_name text,
      broadcast_status text,
      privacy_status text,
      scheduled_start_time timestamptz,
      updated_at timestamptz not null default clock_timestamp()
    );
  `);
  t.after(async () => db.close());

  const broadcasts = new Map();
  const streams = new Map();
  const stats = {
    broadcastCreateCalls: 0,
    broadcastBindCalls: 0,
    streamCreateCalls: 0,
    streamDeleteCalls: 0,
    tokenRefreshCalls: 0,
    revokeCalls: 0,
  };
  const providerResponse = (body, status = 200) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  });
  const postgresFetch = async (url, init) => {
    const body = init.body ? JSON.parse(init.body) : {};
    const urlFilters = [...url.searchParams.entries()].filter(
      ([field]) => !["select", "limit", "on_conflict"].includes(field),
    );
    if (init.method === "GET") {
      const filters = urlFilters
        .filter(([, value]) => value.startsWith("eq."))
        .map(([field, value]) => [field, value.slice(3)]);
      const where = filters.map(([field], index) => `${field} = $${index + 1}`);
      const result = await db.query(
        `select * from youtube_oauth_broadcast_accounts${where.length ? ` where ${where.join(" and ")}` : ""} limit 1`,
        filters.map(([, value]) => value),
      );
      return new Response(JSON.stringify(result.rows), { status: 200 });
    }
    if (init.method === "PATCH") {
      if (options.beforePatch) {
        await options.beforePatch({ db, url, init });
      }
      const values = [];
      const where = [];
      for (const [field, filter] of urlFilters) {
        if (filter === "is.null") {
          where.push(`${field} is null`);
        } else if (filter === "not.is.null") {
          where.push(`${field} is not null`);
        } else if (filter.startsWith("eq.")) {
          values.push(filter.slice(3));
          where.push(
            `${field} = $${values.length}${field === "updated_at" ? "::timestamptz" : ""}`,
          );
        }
      }
      const assignments = Object.entries(body).map(([field, value]) => {
        values.push(value);
        return `${field} = $${values.length}`;
      });
      assignments.push("updated_at = clock_timestamp()");
      const result = await db.query(
        `update youtube_oauth_broadcast_accounts set ${assignments.join(", ")} where ${where.join(" and ")} returning *`,
        values,
      );
      if (result.rows.length === 0 && options.afterEmptyPatch) {
        await options.afterEmptyPatch({ db, url, init });
      }
      return new Response(JSON.stringify(result.rows), { status: 200 });
    }
    if (init.method === "POST") {
      if (options.beforeAccountInsert) {
        await options.beforeAccountInsert({ db, url, init });
      }
      const fields = Object.keys(body);
      const values = fields.map((field) => body[field]);
      const columns = fields.join(", ");
      const placeholders = fields.map((_, index) => `$${index + 1}`).join(", ");
      const updates = fields
        .filter((field) => field !== "account_subject")
        .map((field) => `${field} = excluded.${field}`);
      const ignoreDuplicates = init.headers?.Prefer?.includes(
        "resolution=ignore-duplicates",
      );
      const result = await db.query(
        ignoreDuplicates
          ? `insert into youtube_oauth_broadcast_accounts (${columns}) values (${placeholders}) on conflict (account_subject) do nothing returning *`
          : `insert into youtube_oauth_broadcast_accounts (${columns}) values (${placeholders}) on conflict (account_subject) do update set ${updates.join(", ")}, updated_at = clock_timestamp() returning *`,
        values,
      );
      return new Response(JSON.stringify(result.rows), { status: 200 });
    }
    return new Response("", { status: 405 });
  };
  const legacyMergeUpsert = async (body) => {
    const response = await postgresFetch(
      new URL(
        "https://example.supabase.co/rest/v1/youtube_oauth_broadcast_accounts?on_conflict=account_subject",
      ),
      {
        method: "POST",
        headers: {
          Prefer: "resolution=merge-duplicates,return=minimal",
        },
        body: JSON.stringify(body),
      },
    );
    if (!response.ok) {
      throw new Error("The simulated legacy account upsert failed.");
    }
  };
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(String(input));
    if (url.hostname === "example.supabase.co") {
      return postgresFetch(url, init);
    }
    if (url.href === "https://oauth2.googleapis.com/token") {
      if (
        new URLSearchParams(init.body).get("grant_type") === "refresh_token"
      ) {
        stats.tokenRefreshCalls += 1;
      }
      return providerResponse({
        access_token: "postgres-test-access-token",
        refresh_token: "postgres-test-refresh-token",
        expires_in: 3600,
        scope: "https://www.googleapis.com/auth/youtube.force-ssl",
      });
    }
    if (url.href === "https://oauth2.googleapis.com/revoke") {
      stats.revokeCalls += 1;
      return providerResponse({});
    }
    if (url.pathname.endsWith("/channels")) {
      return providerResponse({
        items: (typeof options.channels === "function"
          ? options.channels()
          : options.channels ?? [{
              id: "postgres-test-channel",
              snippet: { title: "Postgres test channel" },
            }]).map((channel) => ({
              id: channel.id,
              snippet: {
                title: channel.title ?? channel.snippet?.title,
              },
            })),
      });
    }
    if (url.pathname.endsWith("/liveStreams") && init.method === "POST") {
      stats.streamCreateCalls += 1;
      const stream = {
        id: `postgres-test-stream-${stats.streamCreateCalls}`,
        snippet: { channelId: "postgres-test-channel" },
        status: { streamStatus: "active" },
        cdn: {
          ingestionInfo: {
            rtmpsIngestionAddress: "rtmps://a.rtmps.youtube.com/live2",
            streamName: `postgres-test-secret-${stats.streamCreateCalls}`,
          },
        },
      };
      streams.set(stream.id, stream);
      return providerResponse(stream);
    }
    if (url.pathname.endsWith("/liveStreams") && init.method === "GET") {
      const stream = streams.get(url.searchParams.get("id"));
      return providerResponse({ items: stream ? [stream] : [] });
    }
    if (url.pathname.endsWith("/liveStreams") && init.method === "DELETE") {
      stats.streamDeleteCalls += 1;
      streams.delete(url.searchParams.get("id"));
      return providerResponse({});
    }
    if (url.pathname.endsWith("/liveBroadcasts") && init.method === "POST") {
      stats.broadcastCreateCalls += 1;
      const request = JSON.parse(init.body);
      const broadcast = {
        id: `postgres-test-broadcast-${stats.broadcastCreateCalls}`,
        snippet: {
          channelId: "postgres-test-channel",
          title: request.snippet.title,
          scheduledStartTime: request.snippet.scheduledStartTime,
        },
        status: { lifeCycleStatus: "created", privacyStatus: "unlisted" },
        contentDetails: {},
      };
      if (options.beforeBroadcastCreate) {
        await options.beforeBroadcastCreate(broadcast, broadcasts);
      }
      broadcasts.set(broadcast.id, broadcast);
      const postResult = options.broadcastPost
        ? await options.broadcastPost(broadcast)
        : broadcast;
      if (postResult?.httpStatus) {
        if (
          postResult.discardCreatedBroadcast ||
          [400, 401, 403, 404, 405, 409, 410, 412, 413, 415, 422, 429]
            .includes(postResult.httpStatus)
        ) {
          broadcasts.delete(broadcast.id);
        }
        return providerResponse(postResult.body ?? {}, postResult.httpStatus);
      }
      return providerResponse(postResult ?? broadcast);
    }
    if (url.pathname.endsWith("/liveBroadcasts/bind")) {
      stats.broadcastBindCalls += 1;
      const broadcast = broadcasts.get(url.searchParams.get("id"));
      if (options.beforeBroadcastBind) {
        await options.beforeBroadcastBind(broadcast, stats.broadcastBindCalls);
      }
      if (broadcast) {
        broadcast.contentDetails.boundStreamId = url.searchParams.get("streamId");
        broadcast.status.lifeCycleStatus =
          typeof options.lifecycleAfterBind === "function"
            ? options.lifecycleAfterBind(broadcast)
            : options.lifecycleAfterBind ?? "ready";
        if (options.afterBroadcastBind) {
          await options.afterBroadcastBind(broadcast, stats.broadcastBindCalls);
        }
      }
      return providerResponse(broadcast ?? {});
    }
    if (url.pathname.endsWith("/liveBroadcasts/transition")) {
      const broadcast = broadcasts.get(url.searchParams.get("id"));
      const requestedStatus = url.searchParams.get("broadcastStatus");
      if (options.broadcastTransition) {
        const result = await options.broadcastTransition(
          broadcast,
          requestedStatus,
        );
        if (result?.httpStatus) {
          return providerResponse(result.body ?? {}, result.httpStatus);
        }
      }
      if (broadcast) {
        broadcast.status.lifeCycleStatus = requestedStatus;
      }
      return providerResponse(broadcast ?? {});
    }
    if (url.pathname.endsWith("/liveBroadcasts") && init.method === "GET") {
      const id = url.searchParams.get("id");
      if (options.liveBroadcastListStatus) {
        return providerResponse(
          { error: { status: "SERVICE_UNAVAILABLE" } },
          options.liveBroadcastListStatus,
        );
      }
      const items = id
        ? [broadcasts.get(id)].filter(Boolean)
        : [...broadcasts.values()];
      return providerResponse({ items });
    }
    return providerResponse({}, 404);
  };
  const env = {
    NODE_ENV: "production",
    GOOGLE_OAUTH_CLIENT_ID: "postgres-test-client",
    GOOGLE_OAUTH_CLIENT_SECRET: "postgres-test-secret",
    GOOGLE_OAUTH_REDIRECT_URI: "https://example.com/api/youtube/oauth/callback",
    APP_PUBLIC_ORIGIN: "https://example.com",
    YOUTUBE_OAUTH_ENCRYPTION_KEY: "y".repeat(32),
    SUPABASE_URL: "https://example.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "postgres-test-service-role",
  };
  const createService = () =>
    new YouTubeLiveService({ env, fetchImpl });
  return { db, createService, legacyMergeUpsert, broadcasts, streams, stats };
}

async function createPendingPostgresReservation(t, options = {}) {
  const harness = await createPostgresBackedYouTubeHarness(t, {
    broadcastPost: async () => {
      throw new Error("simulated lost create response");
    },
    ...options,
  });
  const service = harness.createService();
  await service.exchangeAuthorizationCode("test-code");
  await assert.rejects(
    service.createBroadcast({ title: "Premium Collections Live" }),
    (error) =>
      error?.code === "broadcast_recovery_ambiguous" ||
      error?.code === "broadcast_recovery_pending",
  );
  return { harness, service };
}

test("Supabase persists broadcast attempt identity and rejects a stale transition", async (t) => {
  const retryAttemptId = "60b2407e-7817-43c0-a780-0a8f3f2a67bd";
  const harness = await createPostgresBackedYouTubeHarness(t);
  const service = harness.createService();
  const attemptId = "7f17a9a0-6541-4ad0-944f-a1751689e1b5";
  await service.exchangeAuthorizationCode("test-code");
  const broadcast = await service.createBroadcast({
    title: "Premium Collections Live",
    attemptId,
  });
  const retried = await service.createBroadcast({
    title: "Premium Collections Live",
    attemptId: retryAttemptId,
  });
  const persisted = await harness.db.query(
    "select attempt_id from youtube_oauth_broadcast_accounts",
  );

  assert.equal(retried.broadcastId, broadcast.broadcastId);
  assert.equal(retried.reused, true);
  assert.equal(retried.attemptId, retryAttemptId);
  assert.equal(persisted.rows[0].attempt_id, retryAttemptId);
  assert.equal(
    (await service.getPublisherConfig(broadcast.broadcastId, retryAttemptId))
      .protocol,
    "rtmps",
  );
  await assert.rejects(
    service.getPublisherConfig(broadcast.broadcastId, attemptId),
    /publisher configuration is unavailable/i,
  );
  await assert.rejects(
    service.transitionBroadcast(
      broadcast.broadcastId,
      "complete",
      attemptId,
    ),
    (error) => error?.reason === "stale_broadcast_attempt",
  );
  assert.equal(
    (
      await service.transitionBroadcast(
        broadcast.broadcastId,
        "live",
        retryAttemptId,
      )
    ).status,
    "live",
  );
});

test("YouTube broadcast end failures persist a fenced retry state", async (t) => {
  let transitionAttempts = 0;
  const harness = await createPostgresBackedYouTubeHarness(t, {
    broadcastTransition: async () => {
      transitionAttempts += 1;
      if (transitionAttempts === 1) {
        return {
          httpStatus: 503,
          body: { error: { status: "SERVICE_UNAVAILABLE" } },
        };
      }
      return null;
    },
  });
  const service = harness.createService();
  const attemptId = "7f17a9a0-6541-4ad0-944f-a1751689e1b5";
  await service.exchangeAuthorizationCode("test-code");
  const broadcast = await service.createBroadcast({
    title: "Premium Collections Live",
    attemptId,
  });

  await assert.rejects(
    service.endBroadcast(broadcast.broadcastId, attemptId),
    (error) => error?.status === 503,
  );
  const pending = await harness.db.query(
    "select broadcast_id, attempt_id, broadcast_status from youtube_oauth_broadcast_accounts",
  );
  assert.equal(pending.rows[0].broadcast_id, broadcast.broadcastId);
  assert.equal(pending.rows[0].attempt_id, attemptId);
  assert.equal(pending.rows[0].broadcast_status, "termination_pending");

  const ended = await service.endBroadcast(broadcast.broadcastId, attemptId);
  assert.equal(ended.status, "complete");
  assert.equal(transitionAttempts, 2);
  const complete = await harness.db.query(
    "select broadcast_status from youtube_oauth_broadcast_accounts",
  );
  assert.equal(complete.rows[0].broadcast_status, "complete");
});

test("YouTube OAuth and broadcast creation keep secrets out of public status", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "premium-youtube-oauth-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const requests = [];
  const broadcasts = new Map();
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
    if (
      new URL(url).pathname === "/youtube/v3/liveBroadcasts" &&
      init.method === "POST"
    ) {
      const body = JSON.parse(init.body);
      const broadcast = {
        id: "dQw4w9WgXcQ",
        snippet: {
          channelId: "test-channel-id",
          title: body.snippet.title,
          scheduledStartTime: body.snippet.scheduledStartTime,
        },
        status: { lifeCycleStatus: "created", privacyStatus: "unlisted" },
        contentDetails: {},
      };
      broadcasts.set(broadcast.id, broadcast);
      return {
        ok: true,
        json: async () => broadcast,
      };
    }
    if (new URL(url).pathname === "/youtube/v3/liveBroadcasts/bind") {
      const broadcast = broadcasts.get(new URL(url).searchParams.get("id"));
      if (broadcast) {
        broadcast.contentDetails.boundStreamId =
          new URL(url).searchParams.get("streamId");
        broadcast.status.lifeCycleStatus = "ready";
      }
      return { ok: true, json: async () => broadcast ?? {} };
    }
    if (
      new URL(url).pathname === "/youtube/v3/liveBroadcasts" &&
      init.method === "GET"
    ) {
      const broadcast = broadcasts.get(new URL(url).searchParams.get("id"));
      return { ok: true, json: async () => ({ items: broadcast ? [broadcast] : [] }) };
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

test("OAuth API rejections retain safe request diagnostics", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "premium-youtube-oauth-error-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const service = new YouTubeLiveService({
    env: {
      GOOGLE_OAUTH_CLIENT_ID: "test-client-id",
      GOOGLE_OAUTH_CLIENT_SECRET: "test-client-secret",
      GOOGLE_OAUTH_REDIRECT_URI: "https://example.com/api/youtube/oauth/callback",
      APP_PUBLIC_ORIGIN: "https://example.com",
      YOUTUBE_OAUTH_ENCRYPTION_KEY: "x".repeat(32),
    },
    filePath: join(directory, "youtube-oauth.enc"),
    fetchImpl: async (input) => {
      assert.equal(String(input), "https://oauth2.googleapis.com/token");
      return {
        ok: false,
        status: 400,
        json: async () => ({
          error: "invalid_grant",
          error_description:
            "Rejected owner@example.com +233 24 123 4567 access_token=ya29.oauth-secret refresh_token=refresh-secret",
        }),
      };
    },
  });

  await assert.rejects(
    service.exchangeAuthorizationCode("test-code"),
    (error) => {
      assert.ok(error instanceof YouTubeOAuthError);
      assert.equal(error.code, "invalid_grant");
      assert.equal(error.status, 400);
      assert.equal(error.operation, "POST /token");
      assert.equal(error.reason, "invalid_grant");
      assert.match(error.providerMessage, /\[REDACTED_EMAIL\]/);
      assert.match(error.providerMessage, /\[REDACTED_PHONE\]/);
      assert.doesNotMatch(
        error.providerMessage,
        /owner@example\.com|233 24 123 4567|ya29\.oauth-secret|refresh-secret/,
      );
      assert.equal(error.payload.error, "invalid_grant");
      return true;
    },
  );
});

test("broadcast creation retains refreshed OAuth tokens", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "premium-youtube-refresh-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "youtube-oauth.enc");
  let refreshRequests = 0;
  const youtubeAuthorizationHeaders = [];
  const broadcasts = new Map();
  const fetchImpl = async (input, init = {}) => {
    const url = String(input);
    if (url === "https://oauth2.googleapis.com/token") {
      const requestBody = new URLSearchParams(init.body);
      if (requestBody.get("grant_type") === "refresh_token") {
        refreshRequests += 1;
        return {
          ok: true,
          json: async () => ({
            access_token: "refreshed-access-token",
            expires_in: 3600,
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          access_token: "initial-access-token",
          refresh_token: "durable-refresh-token",
          expires_in: 3600,
          scope: "https://www.googleapis.com/auth/youtube.force-ssl",
        }),
      };
    }
    youtubeAuthorizationHeaders.push(init.headers?.Authorization);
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
          snippet: { channelId: "test-channel-id" },
          cdn: {
            ingestionInfo: {
              rtmpsIngestionAddress: "rtmps://a.rtmps.youtube.com/live2",
              streamName: "test-secret-stream-key",
            },
          },
        }),
      };
    }
    if (
      new URL(url).pathname === "/youtube/v3/liveBroadcasts" &&
      init.method === "POST"
    ) {
      const body = JSON.parse(init.body);
      const broadcast = {
        id: "dQw4w9WgXcQ",
        snippet: {
          channelId: "test-channel-id",
          title: body.snippet.title,
          scheduledStartTime: body.snippet.scheduledStartTime,
        },
        status: { lifeCycleStatus: "created", privacyStatus: "unlisted" },
        contentDetails: {},
      };
      broadcasts.set(broadcast.id, broadcast);
      return {
        ok: true,
        json: async () => broadcast,
      };
    }
    if (url.includes("/liveBroadcasts/bind")) {
      const broadcast = broadcasts.get(new URL(url).searchParams.get("id"));
      if (broadcast) {
        broadcast.contentDetails.boundStreamId =
          new URL(url).searchParams.get("streamId");
        broadcast.status.lifeCycleStatus = "ready";
      }
      return { ok: true, json: async () => broadcast ?? {} };
    }
    if (
      new URL(url).pathname === "/youtube/v3/liveBroadcasts" &&
      init.method === "GET"
    ) {
      const broadcast = broadcasts.get(new URL(url).searchParams.get("id"));
      return { ok: true, json: async () => ({ items: broadcast ? [broadcast] : [] }) };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const service = new YouTubeLiveService({
    env: {
      GOOGLE_OAUTH_CLIENT_ID: "test-client-id",
      GOOGLE_OAUTH_CLIENT_SECRET: "test-client-secret",
      GOOGLE_OAUTH_REDIRECT_URI: "https://example.com/api/youtube/oauth/callback",
      YOUTUBE_OAUTH_ENCRYPTION_KEY: "x".repeat(32),
    },
    filePath,
    fetchImpl,
  });
  await service.exchangeAuthorizationCode("test-code");
  const storedState = JSON.parse(await readFile(filePath, "utf8"));
  storedState.tokens.expires_at = new Date(0).toISOString();
  await writeFile(filePath, JSON.stringify(storedState));
  youtubeAuthorizationHeaders.length = 0;

  await service.createBroadcast({ title: "Premium Collections Live" });
  const status = await service.getStatus();

  assert.equal(status.connectionStatus, "connected");
  assert.equal(refreshRequests, 1);
  assert.ok(youtubeAuthorizationHeaders.length > 0);
  assert.ok(
    youtubeAuthorizationHeaders.every(
      (header) => header === "Bearer refreshed-access-token",
    ),
  );
});

test("YouTube live transition waits for an active stream", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "premium-youtube-readiness-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const requests = [];
  const broadcasts = new Map();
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
      const query = new URL(url).searchParams;
      const broadcast = broadcasts.get(query.get("id"));
      if (broadcast) {
        broadcast.contentDetails.boundStreamId = query.get("streamId");
        broadcast.status.lifeCycleStatus = "ready";
      }
      return { ok: true, json: async () => broadcast ?? {} };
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
    if (
      new URL(url).pathname === "/youtube/v3/liveBroadcasts" &&
      init.method === "POST"
    ) {
      const body = JSON.parse(init.body);
      const broadcast = {
        id: "dQw4w9WgXcQ",
        snippet: {
          channelId: "test-channel-id",
          title: body.snippet.title,
          scheduledStartTime: body.snippet.scheduledStartTime,
        },
        status: {
          lifeCycleStatus: "created",
          privacyStatus: "unlisted",
        },
        contentDetails: {},
      };
      broadcasts.set(broadcast.id, broadcast);
      return {
        ok: true,
        json: async () => broadcast,
      };
    }
    if (url.includes("/liveBroadcasts") && init.method === "GET") {
      const query = new URL(url).searchParams;
      const byId = broadcasts.get(query.get("id"));
      return {
        ok: true,
        json: async () => ({ items: byId ? [byId] : [...broadcasts.values()] }),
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

test("YouTube broadcast retries reuse a verified broadcast and replace completed ones", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "premium-youtube-stale-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let streamCreateCalls = 0;
  let broadcastCreateCalls = 0;
  const streams = new Map();
  const broadcasts = new Map();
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
      const id = `test-stream-${streamCreateCalls}`;
      const stream = {
        id,
        snippet: { channelId: "test-channel-id" },
        cdn: {
          ingestionInfo: {
            rtmpsIngestionAddress: "rtmps://a.rtmps.youtube.com/live2",
            streamName: `test-stream-key-${streamCreateCalls}`,
          },
        },
        status: { streamStatus: "inactive" },
      };
      streams.set(id, stream);
      return { ok: true, json: async () => stream };
    }
    if (url.includes("/liveStreams?id=") && init.method === "DELETE") {
      streams.delete(new URL(url).searchParams.get("id"));
      return { ok: true, json: async () => ({}) };
    }
    if (
      new URL(url).pathname === "/youtube/v3/liveStreams" &&
      init.method !== "DELETE"
    ) {
      const stream = streams.get(new URL(url).searchParams.get("id"));
      return {
        ok: true,
        json: async () => ({ items: stream ? [stream] : [] }),
      };
    }
    if (
      new URL(url).pathname === "/youtube/v3/liveBroadcasts" &&
      init.method === "POST"
    ) {
      broadcastCreateCalls += 1;
      const body = JSON.parse(init.body);
      const id = broadcastCreateCalls === 1
        ? "dQw4w9WgXcQ"
        : "eQw4w9WgXcQ";
      const broadcast = {
        id,
        snippet: {
          channelId: "test-channel-id",
          title: body.snippet.title,
          scheduledStartTime: body.snippet.scheduledStartTime,
        },
        status: {
          lifeCycleStatus: "created",
          privacyStatus: "unlisted",
        },
        contentDetails: {},
      };
      broadcasts.set(id, broadcast);
      return { ok: true, json: async () => broadcast };
    }
    if (url.includes("/liveBroadcasts/bind")) {
      const query = new URL(url).searchParams;
      const broadcast = broadcasts.get(query.get("id"));
      if (broadcast) {
        broadcast.contentDetails.boundStreamId = query.get("streamId");
        broadcast.status.lifeCycleStatus = "ready";
      }
      return { ok: true, json: async () => broadcast ?? {} };
    }
    if (url.includes("/liveBroadcasts/transition")) {
      const query = new URL(url).searchParams;
      const broadcast = broadcasts.get(query.get("id"));
      const status = query.get("broadcastStatus");
      if (broadcast) broadcast.status.lifeCycleStatus = status;
      return {
        ok: true,
        json: async () => ({
          id: query.get("id"),
          status: { lifeCycleStatus: status },
        }),
      };
    }
    if (url.includes("/liveBroadcasts?id=")) {
      const broadcast = broadcasts.get(new URL(url).searchParams.get("id"));
      return {
        ok: true,
        json: async () => ({ items: broadcast ? [broadcast] : [] }),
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
  const first = await service.createBroadcast({
    title: "Premium Collections Live",
  });
  assert.equal(first.reused, false);
  const retry = await service.createBroadcast({
    title: "Premium Collections Live",
  });
  assert.equal(retry.broadcastId, first.broadcastId);
  assert.equal(retry.streamId, first.streamId);
  assert.equal(retry.reused, true);
  assert.equal(streamCreateCalls, 1);
  streams.get(first.streamId).status.streamStatus = "active";
  broadcasts.get(first.broadcastId).status.lifeCycleStatus = "live";
  await assert.rejects(
    service.createBroadcast({ title: "Premium Collections Live" }),
    (error) => error?.code === "broadcast_already_active",
  );
  assert.equal(
    broadcasts.get(first.broadcastId).status.lifeCycleStatus,
    "live",
  );
  assert.equal(streamCreateCalls, 1);
  assert.equal(broadcastCreateCalls, 1);
  assert.equal(
    (await service.transitionBroadcast(first.broadcastId, "live")).status,
    "live",
  );
  const boundStreamId = broadcasts.get(first.broadcastId)
    .contentDetails.boundStreamId;
  broadcasts.get(first.broadcastId).contentDetails.boundStreamId =
    "unexpected-stream-id";
  await assert.rejects(
    service.createBroadcast({ title: "Premium Collections Live" }),
    (error) => error.code === "broadcast_binding_mismatch",
  );
  broadcasts.get(first.broadcastId).contentDetails.boundStreamId =
    boundStreamId;
  await service.endBroadcast(first.broadcastId);
  assert.equal(
    broadcasts.get(first.broadcastId).status.lifeCycleStatus,
    "complete",
  );
  await service.createBroadcast({ title: "Premium Collections Next Live" });
  assert.equal(streamCreateCalls, 2);
  assert.equal(broadcastCreateCalls, 2);
});

test("Supabase broadcast reservation prevents simultaneous cross-instance creation", async (t) => {
  let storedRow = null;
  let streamCreateCalls = 0;
  let broadcastCreateCalls = 0;
  let channelBarrierEnabled = false;
  let channelCalls = 0;
  let releaseChannelBarrier;
  const channelBarrier = new Promise((resolve) => {
    releaseChannelBarrier = resolve;
  });
  const response = (status, body) => ({
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: async () => body === null ? "" : JSON.stringify(body),
    json: async () => body,
  });
  const broadcasts = new Map();
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(String(input));
    if (url.hostname === "example.supabase.co") {
      if (init.method === "GET") {
        return response(200, storedRow ? [storedRow] : []);
      }
      if (init.method === "PATCH") {
        const matches = storedRow && [...url.searchParams.entries()].every(
          ([field, filter]) => {
            if (field === "account_subject" && filter.startsWith("eq.")) {
              return storedRow.account_subject === filter.slice(3);
            }
            if (filter === "is.null") return storedRow[field] == null;
            if (filter.startsWith("eq.")) {
              return String(storedRow[field]) === filter.slice(3);
            }
            return true;
          },
        );
        if (matches) {
          Object.assign(storedRow, JSON.parse(init.body), {
            updated_at: new Date().toISOString(),
          });
          return response(200, [storedRow]);
        }
        return response(200, []);
      }
      if (init.method === "POST") {
        const body = JSON.parse(init.body);
        const ignoreDuplicates = init.headers?.Prefer?.includes(
          "resolution=ignore-duplicates",
        );
        if (storedRow && ignoreDuplicates) {
          return response(200, []);
        }
        storedRow = {
          ...storedRow,
          ...body,
          updated_at: new Date().toISOString(),
        };
        return response(200, [storedRow]);
      }
    }

    if (url.href === "https://oauth2.googleapis.com/token") {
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
    if (url.pathname.endsWith("/channels")) {
      if (channelBarrierEnabled) {
        channelCalls += 1;
        if (channelCalls === 2) releaseChannelBarrier();
        await channelBarrier;
      }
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
    if (url.pathname.endsWith("/liveStreams") && init.method === "POST") {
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
    if (url.pathname.endsWith("/liveBroadcasts") && init.method === "POST") {
      broadcastCreateCalls += 1;
      const body = JSON.parse(init.body);
      const broadcast = {
        id: "dQw4w9WgXcQ",
        snippet: {
          channelId: "test-channel-id",
          title: body.snippet.title,
          scheduledStartTime: body.snippet.scheduledStartTime,
        },
        status: { lifeCycleStatus: "created", privacyStatus: "unlisted" },
        contentDetails: {},
      };
      broadcasts.set(broadcast.id, broadcast);
      return {
        ok: true,
        json: async () => broadcast,
      };
    }
    if (url.pathname.endsWith("/liveBroadcasts/bind")) {
      const broadcast = broadcasts.get(url.searchParams.get("id"));
      if (broadcast) {
        broadcast.contentDetails.boundStreamId = url.searchParams.get("streamId");
        broadcast.status.lifeCycleStatus = "ready";
      }
      return { ok: true, json: async () => broadcast ?? {} };
    }
    if (url.pathname.endsWith("/liveBroadcasts") && init.method === "GET") {
      const broadcast = broadcasts.get(url.searchParams.get("id"));
      return {
        ok: true,
        json: async () => ({ items: broadcast ? [broadcast] : [] }),
      };
    }
    return { ok: false, status: 404, json: async () => ({}) };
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
  const firstService = new YouTubeLiveService({ env, fetchImpl });
  await firstService.exchangeAuthorizationCode("test-code");
  const secondService = new YouTubeLiveService({ env, fetchImpl });
  channelBarrierEnabled = true;

  const results = await Promise.allSettled([
    firstService.createBroadcast({ title: "Premium Collections Live" }),
    secondService.createBroadcast({ title: "Premium Collections Live" }),
  ]);
  const fulfilled = results.filter((result) => result.status === "fulfilled");
  const rejected = results.filter((result) => result.status === "rejected");

  assert.equal(
    fulfilled.length,
    1,
    results
      .filter((result) => result.status === "rejected")
      .map((result) => `${result.reason?.code ?? ""}: ${result.reason?.message ?? result.reason}`)
      .join("; "),
  );
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].reason.status, 409);
  assert.equal(rejected[0].reason.reason, "broadcast_creation_in_progress");
  assert.equal(streamCreateCalls, 1);
  assert.equal(broadcastCreateCalls, 1);
  assert.equal(storedRow.broadcast_status, "created");
});

test("a lost YouTube create response with an unbound match fails closed and retains recovery state", async (t) => {
  const harness = await createPostgresBackedYouTubeHarness(t, {
    broadcastPost: async () => {
      throw new Error("simulated lost create response");
    },
  });
  const firstService = harness.createService();
  await firstService.exchangeAuthorizationCode("test-code");

  await assert.rejects(
    firstService.createBroadcast({ title: "Premium Collections Live" }),
    (error) => error?.code === "broadcast_recovery_ambiguous",
  );
  const interrupted = await harness.db.query(
    "select broadcast_id, stream_id, encrypted_stream_name, broadcast_status from youtube_oauth_broadcast_accounts",
  );
  assert.equal(interrupted.rows[0].broadcast_id, null);
  assert.ok(interrupted.rows[0].stream_id);
  assert.ok(interrupted.rows[0].encrypted_stream_name);
  assert.ok(interrupted.rows[0].broadcast_status.startsWith("reservation-v1:"));
  assert.equal(harness.stats.broadcastCreateCalls, 1);
  assert.equal(harness.stats.streamDeleteCalls, 0);

  await harness.db.query(`
    update youtube_oauth_broadcast_accounts
    set updated_at = clock_timestamp() - interval '10 minutes'
  `);
  await assert.rejects(
    harness.createService().createBroadcast({
      title: "A different retry title must not replace the saved request",
    }),
    (error) => error?.code === "broadcast_recovery_ambiguous",
  );
  const preserved = await harness.db.query(
    "select broadcast_id, stream_id, encrypted_stream_name, broadcast_status from youtube_oauth_broadcast_accounts",
  );

  assert.equal(preserved.rows[0].broadcast_id, null);
  assert.equal(preserved.rows[0].stream_id, "postgres-test-stream-1");
  assert.ok(preserved.rows[0].encrypted_stream_name);
  assert.ok(preserved.rows[0].broadcast_status.startsWith("reservation-v1:"));
  assert.equal(harness.stats.broadcastCreateCalls, 1);
  assert.equal(harness.stats.streamDeleteCalls, 0);
});

test("HTTP 408 is ambiguous and cannot delete the stream or release the reservation", async (t) => {
  const harness = await createPostgresBackedYouTubeHarness(t, {
    broadcastPost: async () => ({
      httpStatus: 408,
      body: { error: { status: "REQUEST_TIMEOUT" } },
    }),
  });
  const service = harness.createService();
  await service.exchangeAuthorizationCode("test-code");

  await assert.rejects(
    service.createBroadcast({ title: "Premium Collections Live" }),
    (error) => error?.code === "broadcast_recovery_ambiguous",
  );
  const persisted = await harness.db.query(
    "select broadcast_id, stream_id, encrypted_stream_name, broadcast_status from youtube_oauth_broadcast_accounts",
  );
  assert.equal(persisted.rows[0].broadcast_id, null);
  assert.ok(persisted.rows[0].stream_id);
  assert.ok(persisted.rows[0].encrypted_stream_name);
  assert.ok(persisted.rows[0].broadcast_status.startsWith("reservation-v1:"));
  assert.equal(harness.stats.broadcastCreateCalls, 1);
  assert.equal(harness.stats.streamDeleteCalls, 0);
});

test("HTTP 500 is ambiguous and retains the stream and reservation", async (t) => {
  const harness = await createPostgresBackedYouTubeHarness(t, {
    broadcastPost: async () => ({
      httpStatus: 500,
      body: { error: { status: "INTERNAL" } },
    }),
  });
  const service = harness.createService();
  await service.exchangeAuthorizationCode("test-code");

  await assert.rejects(
    service.createBroadcast({ title: "Premium Collections Live" }),
    (error) => error?.code === "broadcast_recovery_ambiguous",
  );
  const persisted = await harness.db.query(
    "select broadcast_id, stream_id, encrypted_stream_name, broadcast_status from youtube_oauth_broadcast_accounts",
  );
  assert.equal(persisted.rows[0].broadcast_id, null);
  assert.ok(persisted.rows[0].stream_id);
  assert.ok(persisted.rows[0].encrypted_stream_name);
  assert.ok(persisted.rows[0].broadcast_status.startsWith("reservation-v1:"));
  assert.equal(harness.stats.streamDeleteCalls, 0);
});

for (const status of [401, 403]) {
  test(`HTTP ${status} conclusively rejects creation and allows safe cleanup`, async (t) => {
    const harness = await createPostgresBackedYouTubeHarness(t, {
      broadcastPost: async () => ({
        httpStatus: status,
        body: {
          error: {
            status: status === 401 ? "UNAUTHENTICATED" : "FORBIDDEN",
            message:
              "Rejected owner@example.com access_token=ya29.api-secret",
          },
        },
      }),
    });
    const service = harness.createService();
    await service.exchangeAuthorizationCode("test-code");

    await assert.rejects(
      service.createBroadcast({ title: "Premium Collections Live" }),
      (error) => {
        assert.equal(error.status, status);
        assert.equal(error.operation, "POST /liveBroadcasts");
        assert.equal(
          error.reason,
          status === 401 ? "UNAUTHENTICATED" : "FORBIDDEN",
        );
        assert.match(error.providerMessage, /\[REDACTED_EMAIL\]/);
        assert.doesNotMatch(
          error.providerMessage,
          /owner@example\.com|ya29\.api-secret/,
        );
        return true;
      },
    );
    const persisted = await harness.db.query(
      "select stream_id, broadcast_status from youtube_oauth_broadcast_accounts",
    );
    assert.equal(persisted.rows[0].stream_id, null);
    assert.equal(persisted.rows[0].broadcast_status, null);
    assert.equal(harness.stats.streamDeleteCalls, 1);
  });
}

test("HTTP 429 is a conclusive YouTube creation rejection", async (t) => {
  const harness = await createPostgresBackedYouTubeHarness(t, {
    broadcastPost: async () => ({
      httpStatus: 429,
      body: { error: { status: "RATE_LIMIT_EXCEEDED" } },
    }),
  });
  const service = harness.createService();
  await service.exchangeAuthorizationCode("test-code");

  await assert.rejects(
    service.createBroadcast({ title: "Premium Collections Live" }),
    (error) => error?.status === 429,
  );
  const persisted = await harness.db.query(
    "select stream_id, broadcast_status from youtube_oauth_broadcast_accounts",
  );
  assert.equal(persisted.rows[0].stream_id, null);
  assert.equal(persisted.rows[0].broadcast_status, null);
  assert.equal(harness.stats.streamDeleteCalls, 1);
});

test("YouTube creation transport failures preserve their cause and reservation", async (t) => {
  const cause = new TypeError(
    "fetch failed for owner@example.com; Bearer ya29.transport-secret",
  );
  const harness = await createPostgresBackedYouTubeHarness(t, {
    broadcastPost: async () => {
      throw cause;
    },
  });
  const service = harness.createService();
  await service.exchangeAuthorizationCode("test-code");

  await assert.rejects(
    service.createBroadcast({
      title: "Premium Collections Live",
      attemptId: "7f17a9a0-6541-4ad0-944f-a1751689e1b5",
    }),
    (error) => {
      assert.equal(error.code, "broadcast_recovery_ambiguous");
      assert.equal(error.operation, "POST /liveBroadcasts");
      assert.equal(error.status, null);
      assert.equal(error.providerReason, "youtube_network_error");
      assert.equal(error.cause, cause);
      assert.equal(error.causeName, "TypeError");
      assert.match(error.causeMessage, /\[REDACTED_EMAIL\]/);
      assert.doesNotMatch(
        error.causeMessage,
        /owner@example\.com|ya29\.transport-secret/,
      );
      return true;
    },
  );

  const persisted = await harness.db.query(
    "select stream_id, broadcast_status from youtube_oauth_broadcast_accounts",
  );
  assert.ok(persisted.rows[0].stream_id);
  assert.ok(persisted.rows[0].broadcast_status.startsWith("reservation-v1:"));
  assert.equal(harness.stats.streamDeleteCalls, 0);
});

test("a unique unrelated broadcast is not bound to the interrupted stream", async (t) => {
  const harness = await createPostgresBackedYouTubeHarness(t, {
    beforeBroadcastCreate: (attempt, broadcasts) => {
      broadcasts.set("unrelated-broadcast", {
        id: "unrelated-broadcast",
        snippet: {
          channelId: "another-channel",
          title: attempt.snippet.title,
          scheduledStartTime: attempt.snippet.scheduledStartTime,
        },
        status: { lifeCycleStatus: "created", privacyStatus: "unlisted" },
        contentDetails: {},
      });
    },
    broadcastPost: async () => ({
      httpStatus: 408,
      discardCreatedBroadcast: true,
      body: { error: { status: "REQUEST_TIMEOUT" } },
    }),
  });
  const service = harness.createService();
  await service.exchangeAuthorizationCode("test-code");

  await assert.rejects(
    service.createBroadcast({ title: "Premium Collections Live" }),
    (error) => error?.code === "broadcast_recovery_ambiguous",
  );
  const persisted = await harness.db.query(
    "select broadcast_id, stream_id, broadcast_status from youtube_oauth_broadcast_accounts",
  );
  assert.equal(persisted.rows[0].broadcast_id, null);
  assert.equal(persisted.rows[0].stream_id, "postgres-test-stream-1");
  assert.ok(persisted.rows[0].broadcast_status.startsWith("reservation-v1:"));
  assert.equal(harness.stats.broadcastBindCalls, 0);
  assert.equal(harness.stats.streamDeleteCalls, 0);
});

test("a recovered broadcast bound to the wrong stream is preserved for reconciliation", async (t) => {
  const { harness } = await createPendingPostgresReservation(t);
  const [broadcast] = harness.broadcasts.values();
  broadcast.contentDetails.boundStreamId = "unrelated-stream";
  await harness.db.query(`
    update youtube_oauth_broadcast_accounts
    set updated_at = clock_timestamp() - interval '10 minutes'
  `);

  await assert.rejects(
    harness.createService().createBroadcast({
      title: "Premium Collections Live",
    }),
    (error) => error?.code === "broadcast_binding_mismatch",
  );
  const persisted = await harness.db.query(
    "select broadcast_id, stream_id, broadcast_status from youtube_oauth_broadcast_accounts",
  );
  assert.equal(persisted.rows[0].broadcast_id, null);
  assert.equal(persisted.rows[0].stream_id, "postgres-test-stream-1");
  assert.ok(persisted.rows[0].broadcast_status.startsWith("reservation-v1:"));
  assert.equal(harness.stats.broadcastCreateCalls, 1);
  assert.equal(harness.stats.streamDeleteCalls, 0);
});

test("a recovered broadcast from the wrong channel is rejected", async (t) => {
  const harness = await createPostgresBackedYouTubeHarness(t, {
    broadcastPost: async () => {
      throw new Error("simulated lost create response");
    },
  });
  const service = harness.createService();
  await service.exchangeAuthorizationCode("test-code");
  await assert.rejects(
    service.createBroadcast({ title: "Premium Collections Live" }),
  );
  const [broadcast] = harness.broadcasts.values();
  broadcast.snippet.channelId = "different-channel";
  broadcast.contentDetails.boundStreamId = "postgres-test-stream-1";
  await harness.db.query(`
    update youtube_oauth_broadcast_accounts
    set updated_at = clock_timestamp() - interval '10 minutes'
  `);

  await assert.rejects(
    harness.createService().createBroadcast({
      title: "Premium Collections Live",
    }),
    (error) => error?.code === "broadcast_recovery_ambiguous",
  );
  const persisted = await harness.db.query(
    "select broadcast_id, stream_id, broadcast_status from youtube_oauth_broadcast_accounts",
  );
  assert.equal(persisted.rows[0].broadcast_id, null);
  assert.equal(persisted.rows[0].stream_id, "postgres-test-stream-1");
  assert.ok(persisted.rows[0].broadcast_status.startsWith("reservation-v1:"));
  assert.equal(harness.stats.streamDeleteCalls, 0);
});

test("YouTube API failure during recovery preserves state for reconciliation", async (t) => {
  const harness = await createPostgresBackedYouTubeHarness(t, {
    broadcastPost: async () => {
      throw new Error("simulated lost create response");
    },
  });
  const service = harness.createService();
  await service.exchangeAuthorizationCode("test-code");
  await assert.rejects(
    service.createBroadcast({ title: "Premium Collections Live" }),
  );
  await harness.db.query(`
    update youtube_oauth_broadcast_accounts
    set updated_at = clock_timestamp() - interval '10 minutes'
  `);
  const unavailable = await createPostgresBackedYouTubeHarness(t, {
    broadcastPost: async () => {
      throw new Error("simulated lost create response");
    },
    liveBroadcastListStatus: 503,
  });
  await unavailable.createService().exchangeAuthorizationCode("test-code");
  await assert.rejects(
    unavailable.createService().createBroadcast({
      title: "Premium Collections Live",
    }),
  );
  const persisted = await unavailable.db.query(
    "select stream_id, broadcast_status from youtube_oauth_broadcast_accounts",
  );
  assert.ok(persisted.rows[0].stream_id);
  assert.ok(persisted.rows[0].broadcast_status.startsWith("reservation-v1:"));
  assert.equal(unavailable.stats.streamDeleteCalls, 0);
});

test("a persisted broadcast ID is recovered and verified after interrupted binding", async (t) => {
  let loseFirstBindResponse = true;
  const harness = await createPostgresBackedYouTubeHarness(t, {
    beforeBroadcastBind: () => {
      if (loseFirstBindResponse) {
        loseFirstBindResponse = false;
        throw new Error("simulated lost bind response");
      }
    },
  });
  const service = harness.createService();
  await service.exchangeAuthorizationCode("test-code");

  await assert.rejects(
    service.createBroadcast({ title: "Premium Collections Live" }),
    /YouTube API request failed/,
  );
  const interrupted = await harness.db.query(
    "select broadcast_id, stream_id, broadcast_status from youtube_oauth_broadcast_accounts",
  );
  assert.equal(interrupted.rows[0].broadcast_id, "postgres-test-broadcast-1");
  assert.equal(interrupted.rows[0].stream_id, "postgres-test-stream-1");

  await harness.db.query(`
    update youtube_oauth_broadcast_accounts
    set updated_at = clock_timestamp() - interval '10 minutes'
  `);
  const recovered = await harness.createService().createBroadcast({
    title: "Premium Collections Live",
  });
  const completed = await harness.db.query(
    "select broadcast_id, stream_id, broadcast_status from youtube_oauth_broadcast_accounts",
  );

  assert.equal(recovered.reused, true);
  assert.equal(recovered.broadcastId, "postgres-test-broadcast-1");
  assert.equal(recovered.streamId, "postgres-test-stream-1");
  assert.equal(harness.stats.broadcastCreateCalls, 1);
  assert.equal(harness.stats.broadcastBindCalls, 2);
  assert.equal(harness.stats.streamDeleteCalls, 0);
  assert.equal(completed.rows[0].broadcast_status, "created");
});

test("an unsupported lifecycle after recovery binding remains reserved", async (t) => {
  let loseFirstBindResponse = true;
  const harness = await createPostgresBackedYouTubeHarness(t, {
    beforeBroadcastBind: () => {
      if (loseFirstBindResponse) {
        loseFirstBindResponse = false;
        throw new Error("simulated lost bind response");
      }
    },
    lifecycleAfterBind: "archived",
  });
  const service = harness.createService();
  await service.exchangeAuthorizationCode("test-code");
  await assert.rejects(
    service.createBroadcast({ title: "Premium Collections Live" }),
    /YouTube API request failed/,
  );
  await harness.db.query(`
    update youtube_oauth_broadcast_accounts
    set updated_at = clock_timestamp() - interval '10 minutes'
  `);

  await assert.rejects(
    harness.createService().createBroadcast({
      title: "Premium Collections Live",
    }),
    (error) => error?.code === "broadcast_recovery_ambiguous",
  );
  const persisted = await harness.db.query(
    "select broadcast_id, stream_id, broadcast_status from youtube_oauth_broadcast_accounts",
  );
  assert.equal(persisted.rows[0].broadcast_id, "postgres-test-broadcast-1");
  assert.equal(persisted.rows[0].stream_id, "postgres-test-stream-1");
  assert.ok(persisted.rows[0].broadcast_status.startsWith("reservation-v1:"));
  assert.equal(harness.stats.broadcastCreateCalls, 1);
  assert.equal(harness.stats.streamDeleteCalls, 0);
});

test("a stale channel update cannot overwrite a reservation acquired before insert fallback", async (t) => {
  let raceStep = "idle";
  const harness = await createPostgresBackedYouTubeHarness(t, {
    channels: () => [
      { id: "channel-one", title: "Channel One" },
      { id: "channel-two", title: "Channel Two" },
    ],
    beforePatch: async ({ db }) => {
      if (raceStep !== "miss") return;
      raceStep = "failed";
      await db.query(
        `update youtube_oauth_broadcast_accounts
         set youtube_channel_id = 'backend-b-channel',
             updated_at = clock_timestamp()
         where account_subject = 'daavi-youtube'`,
      );
    },
    beforeAccountInsert: async ({ db }) => {
      if (raceStep !== "failed") return;
      raceStep = "complete";
      await db.query(
        `update youtube_oauth_broadcast_accounts
         set stream_id = 'backend-b-stream',
             broadcast_status = 'reservation-v1:backend-b',
             updated_at = clock_timestamp()
         where account_subject = 'daavi-youtube'`,
      );
    },
  });
  const service = harness.createService();
  await service.exchangeAuthorizationCode("test-code");
  raceStep = "miss";

  await assert.rejects(
    service.selectChannel("channel-two"),
    (error) => error?.code === "broadcast_state_changed",
  );
  const persisted = await harness.db.query(
    "select youtube_channel_id, stream_id, broadcast_status from youtube_oauth_broadcast_accounts",
  );
  assert.equal(persisted.rows[0].youtube_channel_id, "backend-b-channel");
  assert.equal(persisted.rows[0].stream_id, "backend-b-stream");
  assert.equal(persisted.rows[0].broadcast_status, "reservation-v1:backend-b");
  assert.equal(raceStep, "complete");
  assert.equal(harness.stats.broadcastCreateCalls, 0);
  assert.equal(harness.stats.streamDeleteCalls, 0);
});

test("OAuth reconnect cannot change the selected channel during a reservation", async (t) => {
  let channels = [{
    id: "postgres-test-channel",
    title: "Postgres test channel",
  }];
  const { harness, service } = await createPendingPostgresReservation(t, {
    channels: () => channels,
  });
  const before = await harness.db.query(
    "select youtube_channel_id, broadcast_status from youtube_oauth_broadcast_accounts",
  );
  channels = [{ id: "replacement-channel", title: "Replacement channel" }];

  await assert.rejects(
    service.exchangeAuthorizationCode("reconnect-code"),
    (error) =>
      error?.reason === "broadcast_creation_in_progress" &&
      error?.status === 409,
  );
  const after = await harness.db.query(
    "select youtube_channel_id, broadcast_status from youtube_oauth_broadcast_accounts",
  );
  assert.equal(after.rows[0].youtube_channel_id, "postgres-test-channel");
  assert.equal(after.rows[0].broadcast_status, before.rows[0].broadcast_status);
});

test("channel selection is rejected while a reservation is active", async (t) => {
  let channels = [{
    id: "postgres-test-channel",
    title: "Postgres test channel",
  }];
  const { harness, service } = await createPendingPostgresReservation(t, {
    channels: () => channels,
  });
  channels = [
    { id: "postgres-test-channel", title: "Postgres test channel" },
    { id: "replacement-channel", title: "Replacement channel" },
  ];

  await assert.rejects(
    service.selectChannel("replacement-channel"),
    (error) =>
      error?.reason === "broadcast_creation_in_progress" &&
      error?.status === 409,
  );
  const persisted = await harness.db.query(
    "select youtube_channel_id, broadcast_status from youtube_oauth_broadcast_accounts",
  );
  assert.equal(persisted.rows[0].youtube_channel_id, "postgres-test-channel");
  assert.ok(persisted.rows[0].broadcast_status.startsWith("reservation-v1:"));
});

test("channel selection's conditional update loses safely to a concurrent reservation", async (t) => {
  let installReservation = false;
  const channels = [
    { id: "channel-one", title: "Channel One" },
    { id: "channel-two", title: "Channel Two" },
  ];
  const harness = await createPostgresBackedYouTubeHarness(t, {
    channels: () => channels,
    beforePatch: async ({ db }) => {
      if (!installReservation) return;
      installReservation = false;
      await db.query(
        `update youtube_oauth_broadcast_accounts
         set broadcast_status = 'reservation-v1:backend-b',
             stream_id = 'backend-b-stream',
             updated_at = clock_timestamp()
         where account_subject = 'daavi-youtube'`,
      );
    },
  });
  const service = harness.createService();
  await service.exchangeAuthorizationCode("test-code");
  installReservation = true;

  await assert.rejects(
    service.selectChannel("channel-two"),
    (error) => error?.code === "broadcast_state_changed",
  );
  const persisted = await harness.db.query(
    "select youtube_channel_id, stream_id, broadcast_status from youtube_oauth_broadcast_accounts",
  );
  assert.equal(persisted.rows[0].youtube_channel_id, null);
  assert.equal(persisted.rows[0].stream_id, "backend-b-stream");
  assert.equal(persisted.rows[0].broadcast_status, "reservation-v1:backend-b");
});

test("disconnect cannot revoke OAuth or clear an active reservation", async (t) => {
  const { harness, service } = await createPendingPostgresReservation(t);
  const before = await harness.db.query(
    "select broadcast_status from youtube_oauth_broadcast_accounts",
  );

  await assert.rejects(
    service.disconnect(),
    (error) =>
      error?.reason === "broadcast_creation_in_progress" &&
      error?.status === 409,
  );
  const after = await harness.db.query(
    "select encrypted_refresh_token, youtube_channel_id, broadcast_status from youtube_oauth_broadcast_accounts",
  );
  assert.ok(after.rows[0].encrypted_refresh_token);
  assert.equal(after.rows[0].youtube_channel_id, "postgres-test-channel");
  assert.equal(after.rows[0].broadcast_status, before.rows[0].broadcast_status);
  assert.equal(harness.stats.revokeCalls, 0);
});

test("disconnect still clears OAuth when no reservation is active", async (t) => {
  const harness = await createPostgresBackedYouTubeHarness(t);
  const service = harness.createService();
  await service.exchangeAuthorizationCode("test-code");

  const result = await service.disconnect();
  const persisted = await harness.db.query(
    "select encrypted_refresh_token, youtube_channel_id, broadcast_status from youtube_oauth_broadcast_accounts",
  );
  assert.equal(result.revocationConfirmed, true);
  assert.equal(persisted.rows[0].encrypted_refresh_token, null);
  assert.equal(persisted.rows[0].youtube_channel_id, null);
  assert.equal(persisted.rows[0].broadcast_status, null);
  assert.equal(harness.stats.revokeCalls, 1);
});

test("token refresh updates tokens without overwriting an active reservation", async (t) => {
  const { harness, service } = await createPendingPostgresReservation(t);
  const before = await harness.db.query(
    "select broadcast_status, stream_id from youtube_oauth_broadcast_accounts",
  );
  await harness.db.query(
    "update youtube_oauth_broadcast_accounts set token_expires_at = to_timestamp(0)",
  );

  await assert.rejects(
    service.createBroadcast({ title: "Premium Collections Live" }),
    (error) =>
      error?.reason === "broadcast_creation_in_progress" &&
      error?.status === 409,
  );
  const after = await harness.db.query(
    "select broadcast_status, stream_id, token_expires_at from youtube_oauth_broadcast_accounts",
  );
  assert.equal(after.rows[0].broadcast_status, before.rows[0].broadcast_status);
  assert.equal(after.rows[0].stream_id, before.rows[0].stream_id);
  assert.ok(Date.parse(after.rows[0].token_expires_at) > Date.now());
  assert.equal(harness.stats.tokenRefreshCalls, 1);
  assert.equal(harness.stats.streamDeleteCalls, 0);
});

test("expired reservations are fenced and fresh renewal prevents premature takeover", async (t) => {
  let signalBindStarted;
  let continueBind;
  const bindStarted = new Promise((resolvePromise) => {
    signalBindStarted = resolvePromise;
  });
  const bindResponse = new Promise((resolvePromise) => {
    continueBind = resolvePromise;
  });
  const harness = await createPostgresBackedYouTubeHarness(t, {
    afterBroadcastBind: async () => {
      signalBindStarted();
      await bindResponse;
    },
  });
  const backendA = harness.createService();
  await backendA.exchangeAuthorizationCode("test-code");
  const pendingA = backendA.createBroadcast({
    title: "Premium Collections Live",
  });
  await bindStarted;
  const backendB = harness.createService();

  await assert.rejects(
    backendB.createBroadcast({ title: "Premium Collections Live" }),
    (error) =>
      error.status === 409 &&
      error.reason === "broadcast_creation_in_progress",
  );
  assert.equal(harness.stats.broadcastCreateCalls, 1);

  await harness.db.query(`
    update youtube_oauth_broadcast_accounts
    set updated_at = clock_timestamp() - interval '10 minutes'
  `);
  const takeoverAttempts = await Promise.allSettled([
    backendB.createBroadcast({ title: "Premium Collections Live" }),
    harness.createService().createBroadcast({
      title: "Premium Collections Live",
    }),
  ]);
  const successfulTakeovers = takeoverAttempts
    .filter((result) => result.status === "fulfilled")
    .map((result) => result.value);
  assert.ok(successfulTakeovers.length >= 1);
  const takeover = successfulTakeovers[0];
  assert.ok(
    successfulTakeovers.every(
      (result) => result.broadcastId === takeover.broadcastId,
    ),
  );
  assert.equal(harness.stats.broadcastCreateCalls, 1);

  continueBind();
  await assert.rejects(
    pendingA,
    (error) => error?.code === "broadcast_reservation_lost",
  );
  const persisted = await harness.db.query(
    "select broadcast_id, broadcast_status from youtube_oauth_broadcast_accounts",
  );
  assert.equal(persisted.rows[0].broadcast_id, takeover.broadcastId);
  assert.equal(persisted.rows[0].broadcast_status, "created");
  assert.equal(harness.stats.streamDeleteCalls, 0);
});

test("legacy merge-upsert overwrites a fenced reservation and the current owner rejects its stale write", async (t) => {
  let signalBindStarted;
  let releaseBind;
  const bindStarted = new Promise((resolve) => {
    signalBindStarted = resolve;
  });
  const bindRelease = new Promise((resolve) => {
    releaseBind = resolve;
  });
  t.after(() => releaseBind());

  const harness = await createPostgresBackedYouTubeHarness(t, {
    afterBroadcastBind: async () => {
      signalBindStarted();
      await bindRelease;
    },
  });
  const service = harness.createService();
  await service.exchangeAuthorizationCode("test-code");

  const pendingCreation = service.createBroadcast({
    title: "Premium Collections Live",
  });
  await bindStarted;

  await harness.db.query(`
    update youtube_oauth_broadcast_accounts
    set updated_at = clock_timestamp() - interval '1 second'
  `);
  const before = await harness.db.query(`
    select * from youtube_oauth_broadcast_accounts
  `);
  const beforeRow = before.rows[0];
  const oldMarker = beforeRow.broadcast_status;
  assert.ok(oldMarker.startsWith("reservation-v1:"));
  const oldReservation = JSON.parse(
    Buffer.from(
      oldMarker.slice("reservation-v1:".length),
      "base64url",
    ).toString("utf8"),
  );
  assert.equal(oldReservation.phase, "binding");
  assert.ok(oldReservation.ownerToken);

  await harness.legacyMergeUpsert({
    account_subject: "daavi-youtube",
    encrypted_access_token: beforeRow.encrypted_access_token,
    encrypted_refresh_token: beforeRow.encrypted_refresh_token,
    token_expires_at: beforeRow.token_expires_at,
    authorized_at: beforeRow.authorized_at,
    youtube_channel_id: beforeRow.youtube_channel_id,
    youtube_channel_title: beforeRow.youtube_channel_title,
    broadcast_id: "legacy-broadcast-id",
    stream_id: "legacy-stream-id",
    encrypted_ingestion_address: "legacy-encrypted-ingestion-address",
    encrypted_stream_name: "legacy-encrypted-stream-name",
    broadcast_status: "created",
    privacy_status: "unlisted",
    scheduled_start_time: beforeRow.scheduled_start_time,
  });

  const overwritten = await harness.db.query(`
    select broadcast_id, stream_id, broadcast_status, updated_at
    from youtube_oauth_broadcast_accounts
  `);
  const overwrittenRow = overwritten.rows[0];
  assert.equal(overwrittenRow.broadcast_id, "legacy-broadcast-id");
  assert.equal(overwrittenRow.stream_id, "legacy-stream-id");
  assert.equal(overwrittenRow.broadcast_status, "created");
  assert.notEqual(overwrittenRow.broadcast_status, oldMarker);
  assert.equal(
    overwrittenRow.broadcast_status.startsWith("reservation-v1:"),
    false,
  );
  assert.equal(
    overwrittenRow.broadcast_status.includes(oldReservation.ownerToken),
    false,
  );
  assert.ok(Date.parse(overwrittenRow.updated_at) > Date.parse(beforeRow.updated_at));

  releaseBind();
  await assert.rejects(
    pendingCreation,
    (error) => error?.code === "broadcast_reservation_lost",
  );

  const finalState = await harness.db.query(`
    select broadcast_id, stream_id, broadcast_status
    from youtube_oauth_broadcast_accounts
  `);
  assert.deepEqual(finalState.rows[0], {
    broadcast_id: "legacy-broadcast-id",
    stream_id: "legacy-stream-id",
    broadcast_status: "created",
  });
  assert.equal(harness.stats.broadcastCreateCalls, 1);
});

test("ambiguous broadcast recovery refuses multiple candidates and preserves its stream", async (t) => {
  const harness = await createPostgresBackedYouTubeHarness(t, {
    broadcastPost: async () => {
      throw new Error("simulated lost create response");
    },
  });
  await harness.createService().exchangeAuthorizationCode("test-code");
  await assert.rejects(
    harness.createService().createBroadcast({
      title: "Premium Collections Live",
    }),
    (error) => error?.code === "broadcast_recovery_ambiguous",
  );

  const original = [...harness.broadcasts.values()][0];
  harness.broadcasts.set("duplicate-broadcast", {
    ...original,
    id: "duplicate-broadcast",
    contentDetails: {},
  });
  await harness.db.query(`
    update youtube_oauth_broadcast_accounts
    set updated_at = clock_timestamp() - interval '10 minutes'
  `);

  await assert.rejects(
    harness.createService().createBroadcast({
      title: "Premium Collections Live",
    }),
    (error) => error?.code === "broadcast_recovery_ambiguous",
  );
  const persisted = await harness.db.query(
    "select broadcast_id, stream_id, broadcast_status from youtube_oauth_broadcast_accounts",
  );
  assert.equal(persisted.rows[0].broadcast_id, null);
  assert.equal(persisted.rows[0].stream_id, "postgres-test-stream-1");
  assert.ok(persisted.rows[0].broadcast_status.startsWith("reservation-v1:"));
  assert.equal(harness.stats.broadcastCreateCalls, 1);
  assert.equal(harness.stats.streamDeleteCalls, 0);
});

test("an already-created YouTube broadcast is reconciled instead of discarded", async (t) => {
  const harness = await createPostgresBackedYouTubeHarness(t, {
    beforeBroadcastCreate: (broadcast, broadcasts) => {
      broadcasts.set("youtube-existing-broadcast", {
        ...broadcast,
        id: "youtube-existing-broadcast",
        contentDetails: {
          boundStreamId: "postgres-test-stream-1",
        },
      });
    },
    broadcastPost: async () => ({
      httpStatus: 409,
      body: {
        error: {
          errors: [{ reason: "broadcast_already_created" }],
        },
      },
    }),
  });
  const service = harness.createService();
  await service.exchangeAuthorizationCode("test-code");

  const recovered = await service.createBroadcast({
    title: "Premium Collections Live",
  });

  assert.equal(recovered.broadcastId, "youtube-existing-broadcast");
  assert.equal(recovered.reused, true);
  assert.equal(harness.stats.broadcastCreateCalls, 1);
  assert.equal(harness.stats.broadcastBindCalls, 0);
  assert.equal(harness.stats.streamDeleteCalls, 0);
  const persisted = await harness.db.query(
    "select broadcast_id, stream_id, broadcast_status from youtube_oauth_broadcast_accounts",
  );
  assert.equal(persisted.rows[0].broadcast_id, "youtube-existing-broadcast");
  assert.equal(persisted.rows[0].stream_id, "postgres-test-stream-1");
  assert.equal(persisted.rows[0].broadcast_status, "created");
});

test("recovered active and transitional broadcasts are never start successes", async (t) => {
  const activeLifecycles = [
    "testing",
    "testStarting",
    "liveStarting",
    "live",
    "liveStopping",
  ];
  const harness = await createPostgresBackedYouTubeHarness(t, {
    beforeBroadcastCreate: (broadcast, broadcasts) => {
      broadcasts.set("youtube-active-broadcast", {
        ...broadcast,
        id: "youtube-active-broadcast",
        status: {
          ...broadcast.status,
          lifeCycleStatus: activeLifecycles[0],
        },
        contentDetails: {
          boundStreamId: "postgres-test-stream-1",
        },
      });
    },
    broadcastPost: async () => ({
      httpStatus: 409,
      body: {
        error: {
          errors: [{ reason: "broadcast_already_created" }],
        },
      },
    }),
  });
  const service = harness.createService();
  await service.exchangeAuthorizationCode("test-code");

  await assert.rejects(
    service.createBroadcast({ title: "Premium Collections Live" }),
    (error) => error?.code === "broadcast_already_active",
  );
  const broadcast = harness.broadcasts.get("youtube-active-broadcast");
  assert.ok(broadcast);
  assert.equal(
    broadcast.status.lifeCycleStatus,
    activeLifecycles[0],
  );
  for (const lifecycle of activeLifecycles.slice(1)) {
    broadcast.status.lifeCycleStatus = lifecycle;
    await assert.rejects(
      service.createBroadcast({ title: "Premium Collections Live" }),
      (error) => error?.code === "broadcast_already_active",
    );
    assert.equal(broadcast.status.lifeCycleStatus, lifecycle);
  }

  const persisted = await harness.db.query(
    "select broadcast_id, broadcast_status from youtube_oauth_broadcast_accounts",
  );
  assert.equal(persisted.rows[0].broadcast_id, "youtube-active-broadcast");
  assert.equal(persisted.rows[0].broadcast_status, "liveStopping");
  assert.equal(harness.stats.broadcastCreateCalls, 1);
  assert.equal(harness.stats.broadcastBindCalls, 0);
  assert.equal(harness.stats.streamDeleteCalls, 0);
});

test("a safely recoverable ready broadcast remains available for a fresh publisher start", async (t) => {
  const harness = await createPostgresBackedYouTubeHarness(t, {
    beforeBroadcastCreate: (broadcast, broadcasts) => {
      broadcasts.set("youtube-ready-broadcast", {
        ...broadcast,
        id: "youtube-ready-broadcast",
        status: { ...broadcast.status, lifeCycleStatus: "ready" },
        contentDetails: {
          boundStreamId: "postgres-test-stream-1",
        },
      });
    },
    broadcastPost: async () => ({
      httpStatus: 409,
      body: {
        error: {
          errors: [{ reason: "broadcast_already_created" }],
        },
      },
    }),
  });
  const service = harness.createService();
  await service.exchangeAuthorizationCode("test-code");

  const recovered = await service.createBroadcast({
    title: "Premium Collections Live",
  });

  assert.equal(recovered.broadcastId, "youtube-ready-broadcast");
  assert.equal(recovered.status, "created");
  assert.equal(recovered.reused, true);
  assert.equal(harness.stats.broadcastCreateCalls, 1);
  assert.equal(harness.stats.broadcastBindCalls, 0);
  assert.equal(harness.stats.streamDeleteCalls, 0);
});

test("a completed broadcast discovered during recovery is not reused", async (t) => {
  const harness = await createPostgresBackedYouTubeHarness(t, {
    beforeBroadcastCreate: (broadcast, broadcasts) => {
      broadcasts.set("youtube-complete-broadcast", {
        ...broadcast,
        id: "youtube-complete-broadcast",
        status: { ...broadcast.status, lifeCycleStatus: "complete" },
        contentDetails: {
          boundStreamId: "postgres-test-stream-1",
        },
      });
    },
    broadcastPost: async () => ({
      httpStatus: 409,
      body: {
        error: {
          errors: [{ reason: "broadcast_already_created" }],
        },
      },
    }),
  });
  const service = harness.createService();
  await service.exchangeAuthorizationCode("test-code");

  await assert.rejects(
    service.createBroadcast({ title: "Premium Collections Live" }),
    (error) => error?.code === "broadcast_recovery_pending",
  );
  const persisted = await harness.db.query(
    "select broadcast_id, stream_id, broadcast_status from youtube_oauth_broadcast_accounts",
  );
  assert.equal(persisted.rows[0].broadcast_id, null);
  assert.equal(persisted.rows[0].stream_id, null);
  assert.equal(persisted.rows[0].broadcast_status, null);
  assert.equal(harness.stats.broadcastCreateCalls, 1);
  assert.equal(harness.stats.broadcastBindCalls, 0);
  assert.equal(harness.stats.streamDeleteCalls, 0);
});

test("an already-created unbound broadcast is bound to the reserved stream and reused on retry", async (t) => {
  const harness = await createPostgresBackedYouTubeHarness(t, {
    beforeBroadcastCreate: (broadcast, broadcasts) => {
      broadcasts.set("youtube-unbound-existing-broadcast", {
        ...broadcast,
        id: "youtube-unbound-existing-broadcast",
        contentDetails: {},
      });
    },
    broadcastPost: async () => ({
      httpStatus: 409,
      body: {
        error: {
          errors: [{ reason: "broadcast_already_created" }],
        },
      },
    }),
  });
  const service = harness.createService();
  await service.exchangeAuthorizationCode("test-code");

  const recovered = await service.createBroadcast({
    title: "Premium Collections Live",
    attemptId: "7f17a9a0-6541-4ad0-944f-a1751689e1b5",
  });

  assert.equal(recovered.broadcastId, "youtube-unbound-existing-broadcast");
  assert.equal(recovered.reused, true);
  assert.equal(harness.stats.broadcastCreateCalls, 1);
  assert.equal(harness.stats.broadcastBindCalls, 1);
  assert.equal(harness.stats.streamDeleteCalls, 0);
  const persisted = await harness.db.query(
    "select broadcast_id, stream_id, broadcast_status from youtube_oauth_broadcast_accounts",
  );
  assert.equal(persisted.rows[0].broadcast_id, "youtube-unbound-existing-broadcast");
  assert.equal(persisted.rows[0].stream_id, "postgres-test-stream-1");
  assert.equal(persisted.rows[0].broadcast_status, "created");

  const retried = await service.createBroadcast({
    title: "Premium Collections Live",
  });
  assert.equal(retried.broadcastId, "youtube-unbound-existing-broadcast");
  assert.equal(retried.reused, true);
  assert.equal(harness.stats.broadcastCreateCalls, 1);
  assert.equal(harness.stats.broadcastBindCalls, 1);
});

test("an already-created response without a verified match retains its reservation", async (t) => {
  const harness = await createPostgresBackedYouTubeHarness(t, {
    broadcastPost: async () => ({
      httpStatus: 409,
      body: {
        error: {
          errors: [{ reason: "broadcast_already_created" }],
        },
      },
    }),
  });
  const service = harness.createService();
  await service.exchangeAuthorizationCode("test-code");

  await assert.rejects(
    service.createBroadcast({ title: "Premium Collections Live" }),
    (error) => error?.code === "broadcast_recovery_pending",
  );
  const persisted = await harness.db.query(
    "select broadcast_id, stream_id, broadcast_status from youtube_oauth_broadcast_accounts",
  );
  assert.equal(persisted.rows[0].broadcast_id, null);
  assert.equal(persisted.rows[0].stream_id, "postgres-test-stream-1");
  assert.ok(persisted.rows[0].broadcast_status.startsWith("reservation-v1:"));
  assert.equal(harness.stats.broadcastCreateCalls, 1);
  assert.equal(harness.stats.broadcastBindCalls, 0);
  assert.equal(harness.stats.streamDeleteCalls, 0);
});

test("an already-created response does not reuse a broadcast bound to another stream", async (t) => {
  const harness = await createPostgresBackedYouTubeHarness(t, {
    beforeBroadcastCreate: (broadcast, broadcasts) => {
      broadcasts.set("youtube-unrelated-broadcast", {
        ...broadcast,
        id: "youtube-unrelated-broadcast",
        contentDetails: {
          boundStreamId: "unrelated-stream",
        },
      });
    },
    broadcastPost: async () => ({
      httpStatus: 409,
      body: {
        error: {
          errors: [{ reason: "broadcast_already_created" }],
        },
      },
    }),
  });
  const service = harness.createService();
  await service.exchangeAuthorizationCode("test-code");

  await assert.rejects(
    service.createBroadcast({ title: "Premium Collections Live" }),
    (error) => error?.code === "broadcast_binding_mismatch",
  );
  const persisted = await harness.db.query(
    "select broadcast_id, stream_id, broadcast_status from youtube_oauth_broadcast_accounts",
  );
  assert.equal(persisted.rows[0].broadcast_id, null);
  assert.equal(persisted.rows[0].stream_id, "postgres-test-stream-1");
  assert.ok(persisted.rows[0].broadcast_status.startsWith("reservation-v1:"));
  assert.equal(harness.stats.broadcastCreateCalls, 1);
  assert.equal(harness.stats.broadcastBindCalls, 0);
  assert.equal(harness.stats.streamDeleteCalls, 0);
});

test("already-created broadcast recovery cannot overwrite a replacement reservation owner", async (t) => {
  const foreignMarker = `reservation-v1:${Buffer.from(JSON.stringify({
    version: 1,
    ownerToken: "11111111-1111-4111-8111-111111111111",
    phase: "binding",
    title: "Other owner's broadcast",
    channelId: "postgres-test-channel",
    scheduledStartTime: "2025-01-01T00:00:00.000Z",
    startedAt: "2025-01-01T00:00:00.000Z",
  })).toString("base64url")}`;
  let replacedOwner = false;
  const harness = await createPostgresBackedYouTubeHarness(t, {
    beforePatch: async ({ db, init }) => {
      if (replacedOwner) return;
      const body = JSON.parse(init.body ?? "{}");
      if (
        body.broadcast_id !== "youtube-existing-broadcast" ||
        !body.broadcast_status?.startsWith("reservation-v1:")
      ) {
        return;
      }
      const marker = JSON.parse(
        Buffer.from(
          body.broadcast_status.slice("reservation-v1:".length),
          "base64url",
        ).toString("utf8"),
      );
      if (marker.phase !== "binding") return;

      replacedOwner = true;
      await db.query(
        `update youtube_oauth_broadcast_accounts
         set broadcast_id = 'foreign-broadcast-id',
             stream_id = 'foreign-stream-id',
             broadcast_status = $1,
             updated_at = clock_timestamp()
         where account_subject = 'daavi-youtube'`,
        [foreignMarker],
      );
    },
    beforeBroadcastCreate: (broadcast, broadcasts) => {
      broadcasts.set("youtube-existing-broadcast", {
        ...broadcast,
        id: "youtube-existing-broadcast",
        contentDetails: {
          boundStreamId: "postgres-test-stream-1",
        },
      });
    },
    broadcastPost: async () => ({
      httpStatus: 409,
      body: {
        error: {
          errors: [{ reason: "broadcast_already_created" }],
        },
      },
    }),
  });
  const service = harness.createService();
  await service.exchangeAuthorizationCode("test-code");

  await assert.rejects(
    service.createBroadcast({ title: "Premium Collections Live" }),
    (error) => error?.code === "broadcast_reservation_lost",
  );
  const persisted = await harness.db.query(
    "select broadcast_id, stream_id, broadcast_status from youtube_oauth_broadcast_accounts",
  );
  assert.equal(replacedOwner, true);
  assert.equal(persisted.rows[0].broadcast_id, "foreign-broadcast-id");
  assert.equal(persisted.rows[0].stream_id, "foreign-stream-id");
  assert.equal(persisted.rows[0].broadcast_status, foreignMarker);
  assert.equal(harness.stats.broadcastCreateCalls, 1);
  assert.equal(harness.stats.broadcastBindCalls, 0);
  assert.equal(harness.stats.streamDeleteCalls, 0);
});

test("a definite YouTube rejection releases the reservation for a later retry", async (t) => {
  let rejectCreate = true;
  const harness = await createPostgresBackedYouTubeHarness(t, {
    broadcastPost: async (broadcast) =>
      rejectCreate
        ? {
            httpStatus: 400,
            body: { error: { status: "INVALID_ARGUMENT" } },
          }
        : broadcast,
  });
  const service = harness.createService();
  await service.exchangeAuthorizationCode("test-code");

  await assert.rejects(service.createBroadcast({
    title: "Premium Collections Live",
  }));
  const cleared = await harness.db.query(
    "select broadcast_id, stream_id, broadcast_status from youtube_oauth_broadcast_accounts",
  );
  assert.equal(cleared.rows[0].broadcast_id, null);
  assert.equal(cleared.rows[0].stream_id, null);
  assert.equal(cleared.rows[0].broadcast_status, null);
  assert.equal(harness.stats.streamDeleteCalls, 1);

  rejectCreate = false;
  const retried = await service.createBroadcast({
    title: "Premium Collections Live",
  });
  assert.equal(retried.reused, false);
  assert.equal(harness.stats.broadcastCreateCalls, 2);
  assert.equal(harness.stats.streamCreateCalls, 2);
});

test("legacy creation state without a persisted stream identity fails closed", async (t) => {
  const directory = await mkdtemp(join(tmpdir(), "premium-youtube-recovery-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const filePath = join(directory, "youtube-oauth.enc");
  const scheduledStartTime = "2024-01-01T10:00:00.000Z";
  let streamCreateCalls = 0;
  let broadcastCreateCalls = 0;
  const streams = new Map();
  const broadcast = {
    id: "dQw4w9WgXcQ",
    snippet: {
      channelId: "test-channel-id",
      title: "Premium Collections Live",
      scheduledStartTime,
    },
    status: {
      lifeCycleStatus: "created",
      privacyStatus: "unlisted",
    },
    contentDetails: {},
  };
  const fetchImpl = async (input, init = {}) => {
    const url = new URL(String(input));
    if (url.href === "https://oauth2.googleapis.com/token") {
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
    if (url.pathname.endsWith("/channels")) {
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
    if (url.pathname.endsWith("/liveBroadcasts") && init.method === "GET") {
      return {
        ok: true,
        json: async () => ({ items: [broadcast] }),
      };
    }
    if (url.pathname.endsWith("/liveBroadcasts/bind")) {
      const streamId = url.searchParams.get("streamId");
      broadcast.contentDetails.boundStreamId = streamId;
      broadcast.status.lifeCycleStatus = "ready";
      return { ok: true, json: async () => broadcast };
    }
    if (url.pathname.endsWith("/liveBroadcasts") && init.method === "POST") {
      broadcastCreateCalls += 1;
      return { ok: true, json: async () => broadcast };
    }
    if (url.pathname.endsWith("/liveStreams") && init.method === "POST") {
      streamCreateCalls += 1;
      const stream = {
        id: "recovered-stream-id",
        snippet: { channelId: "test-channel-id" },
        cdn: {
          ingestionInfo: {
            rtmpsIngestionAddress: "rtmps://a.rtmps.youtube.com/live2",
            streamName: "test-stream-key",
          },
        },
      };
      streams.set(stream.id, stream);
      return { ok: true, json: async () => stream };
    }
    if (url.pathname.endsWith("/liveStreams") && init.method === "GET") {
      const stream = streams.get(url.searchParams.get("id"));
      return {
        ok: true,
        json: async () => ({ items: stream ? [stream] : [] }),
      };
    }
    return { ok: false, status: 404, json: async () => ({}) };
  };
  const service = new YouTubeLiveService({
    env: {
      GOOGLE_OAUTH_CLIENT_ID: "test-client-id",
      GOOGLE_OAUTH_CLIENT_SECRET: "test-client-secret",
      GOOGLE_OAUTH_REDIRECT_URI: "https://example.com/api/youtube/oauth/callback",
      YOUTUBE_OAUTH_ENCRYPTION_KEY: "x".repeat(32),
    },
    filePath,
    fetchImpl,
  });
  await service.exchangeAuthorizationCode("test-code");
  const storedState = JSON.parse(await readFile(filePath, "utf8"));
  storedState.broadcast = {
    status: "creating",
    scheduledStartTime,
    createdAt: "2024-01-01T10:00:00.000Z",
  };
  await writeFile(filePath, JSON.stringify(storedState));

  await assert.rejects(
    service.createBroadcast({
      title: "Premium Collections Live",
    }),
    (error) => error?.code === "broadcast_recovery_incomplete",
  );
  assert.equal(streamCreateCalls, 0);
  assert.equal(broadcastCreateCalls, 0);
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
      if (init.method === "PATCH") {
        const matches = storedRow && [...url.searchParams.entries()].every(
          ([field, filter]) => {
            if (filter === "is.null") return storedRow[field] == null;
            if (filter === "not.is.null") return storedRow[field] != null;
            if (filter.startsWith("eq.")) {
              return String(storedRow[field]) === filter.slice(3);
            }
            return true;
          },
        );
        if (matches) Object.assign(storedRow, JSON.parse(init.body));
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify(matches ? [storedRow] : []),
        };
      }
      if (init.method === "POST") {
        if (
          storedRow &&
          init.headers?.Prefer?.includes("resolution=ignore-duplicates")
        ) {
          return {
            ok: true,
            status: 200,
            text: async () => JSON.stringify([]),
          };
        }
        storedRow = JSON.parse(init.body);
        return {
          ok: true,
          status: 201,
          text: async () => JSON.stringify([storedRow]),
        };
      }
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
