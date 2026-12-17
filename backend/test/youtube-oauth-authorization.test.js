import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import test from "node:test";
import bcrypt from "bcryptjs";
import { createApp } from "../src/server.js";

test("YouTube account management and OAuth callback are developer-only", async (t) => {
  const ownerPassword = randomBytes(24).toString("base64url");
  const developerPassword = randomBytes(24).toString("base64url");
  const exchangedCodes = [];
  let youtubeStatus = {
    configured: true,
    authorized: false,
    connected: false,
    connectionStatus: "not_connected",
    channel: null,
    errorCode: null,
    redirectDiagnostics: {
      publicOriginConfigured: true,
      redirectUriConfigured: true,
      originMatches: true,
      callbackPathMatches: true,
      productionConfigurationValid: true,
      configurationValid: true,
      failedConditions: [],
      productionFailedConditions: [],
    },
    deploymentCommit: "a".repeat(40),
    availableChannels: [{ id: "private-channel-choice", title: "Not for owners" }],
    tokens: { refresh_token: "must-not-be-returned" },
    broadcast: null,
  };
  const youtubeLiveService = {
    async getStatus() {
      return {
        configured: youtubeStatus.configured,
        authorized: youtubeStatus.authorized,
        connected: youtubeStatus.connected,
        connectionStatus: youtubeStatus.connectionStatus,
        channel: youtubeStatus.channel,
        errorCode: youtubeStatus.errorCode,
        redirectDiagnostics: youtubeStatus.redirectDiagnostics,
        deploymentCommit: youtubeStatus.deploymentCommit,
        availableChannels: youtubeStatus.availableChannels,
      };
    },
    async getCurrentBroadcast() {
      return null;
    },
    createAuthorizationUrl(receivedState) {
      assert.equal(receivedState.length > 0, true);
      return `https://accounts.google.com/mock?state=${receivedState}`;
    },
    async exchangeAuthorizationCode(code) {
      exchangedCodes.push(code);
      return {
        connected: true,
        connectionStatus: "connected",
      };
    },
    async selectChannel(channelId) {
      return { channelId };
    },
    async disconnect() {},
  };
  const app = createApp({
    env: {
      NODE_ENV: "test",
      DEV_AUTH_USERNAME: "test-owner",
      DEV_AUTH_PASSWORD_HASH: await bcrypt.hash(ownerPassword, 12),
      DEV_ADMIN_USERNAME: "test-developer",
      DEV_ADMIN_PASSWORD_HASH: await bcrypt.hash(developerPassword, 12),
      DEV_SESSION_SECRET: randomBytes(32).toString("base64url"),
    },
    youtubeLiveService,
    startPushDeliveryWorker: false,
  });
  const server = app.listen(0, "127.0.0.1");
  t.after(() => new Promise((resolve) => server.close(resolve)));
  await once(server, "listening");
  const origin = `http://127.0.0.1:${server.address().port}`;

  async function login(path, username, password) {
    const response = await fetch(`${origin}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username, password }),
    });
    assert.equal(response.status, 200);
    return (await response.json()).token;
  }

  const ownerToken = await login(
    "/api/dev-auth/login",
    "test-owner",
    ownerPassword,
  );
  const developerToken = await login(
    "/api/dev-admin/login",
    "test-developer",
    developerPassword,
  );
  const ownerHeaders = { Authorization: `Bearer ${ownerToken}` };
  const developerHeaders = { Authorization: `Bearer ${developerToken}` };

  const developerStatusResponse = await fetch(
    `${origin}/api/youtube/oauth/status`,
    { headers: developerHeaders },
  );
  assert.equal(developerStatusResponse.status, 200);
  assert.equal(developerStatusResponse.headers.get("cache-control"), "no-store");
  const developerStatus = await developerStatusResponse.json();
  assert.equal(developerStatus.connectionStatus, "not_connected");
  assert.deepEqual(
    developerStatus.redirectDiagnostics,
    youtubeStatus.redirectDiagnostics,
  );
  assert.equal(developerStatus.deploymentCommit, "a".repeat(40));
  assert.equal("tokens" in developerStatus, false);
  assert.equal("broadcast" in developerStatus, false);

  const readinessResponse = await fetch(
    `${origin}/api/youtube/live/publisher-readiness`,
    { headers: ownerHeaders },
  );
  assert.equal(readinessResponse.status, 200);
  assert.equal(readinessResponse.headers.get("cache-control"), "no-store");
  assert.deepEqual(await readinessResponse.json(), {
    ready: false,
    connectionStatus: "not_connected",
    channel: null,
    errorCode: null,
  });

  const anonymousReadinessResponse = await fetch(
    `${origin}/api/youtube/live/publisher-readiness`,
  );
  assert.equal(anonymousReadinessResponse.status, 401);

  for (const [path, method] of [
    ["/api/youtube/oauth/status", "GET"],
    ["/api/youtube/oauth/authorize", "POST"],
    ["/api/youtube/oauth/channel", "POST"],
    ["/api/youtube/oauth/disconnect", "POST"],
  ]) {
    const response = await fetch(`${origin}${path}`, {
      method,
      headers: ownerHeaders,
    });
    assert.equal(response.status, 403, `${method} ${path}`);
  }

  const authorizeResponse = await fetch(
    `${origin}/api/youtube/oauth/authorize`,
    { method: "POST", headers: developerHeaders },
  );
  assert.equal(authorizeResponse.status, 200);
  const stateCookie = authorizeResponse.headers.get("set-cookie");
  assert.match(stateCookie, /HttpOnly/i);
  assert.match(stateCookie, /SameSite=Lax/i);
  assert.match(stateCookie, /Path=\/api\/youtube\/oauth\/callback/i);
  const authorization = await authorizeResponse.json();
  const callbackState = new URL(authorization.authorizationUrl).searchParams.get(
    "state",
  );
  assert.ok(callbackState);

  const ownerCallback = await fetch(
    `${origin}/api/youtube/oauth/callback?state=${encodeURIComponent(ownerToken)}&code=owner-code`,
    {
      redirect: "manual",
      headers: { Cookie: stateCookie.split(";")[0] },
    },
  );
  assert.equal(ownerCallback.status, 303);
  assert.match(ownerCallback.headers.get("location"), /youtube_oauth=invalid_state/);

  const developerCallback = await fetch(
    `${origin}/api/youtube/oauth/callback?state=${encodeURIComponent(callbackState)}&code=developer-code`,
    {
      redirect: "manual",
      headers: { Cookie: stateCookie.split(";")[0] },
    },
  );
  assert.equal(developerCallback.status, 303);
  assert.match(developerCallback.headers.get("set-cookie"), /Max-Age=0/i);
  assert.equal(
    developerCallback.headers.get("location"),
    "/developer/dashboard/app-management?youtube_oauth=connected",
  );
  assert.deepEqual(exchangedCodes, ["developer-code"]);

  youtubeStatus = {
    ...youtubeStatus,
    authorized: true,
    connected: true,
    connectionStatus: "connected",
    channel: {
      id: "UCverifiedDesignatedChannel",
      title: "Verified Designated Channel",
    },
  };
  const connectedStatusResponse = await fetch(
    `${origin}/api/youtube/oauth/status`,
    { headers: developerHeaders },
  );
  assert.equal(connectedStatusResponse.status, 200);
  const connectedStatus = await connectedStatusResponse.json();
  assert.equal(connectedStatus.connected, true);
  assert.deepEqual(connectedStatus.channel, {
    id: "UCverifiedDesignatedChannel",
    title: "Verified Designated Channel",
  });

  const connectedReadinessResponse = await fetch(
    `${origin}/api/youtube/live/publisher-readiness`,
    { headers: ownerHeaders },
  );
  assert.equal(connectedReadinessResponse.status, 200);
  assert.deepEqual(await connectedReadinessResponse.json(), {
    ready: true,
    connectionStatus: "connected",
    channel: { title: "Verified Designated Channel" },
    errorCode: null,
  });

  const replayedCallback = await fetch(
    `${origin}/api/youtube/oauth/callback?state=${encodeURIComponent(callbackState)}&code=replayed-code`,
    { redirect: "manual" },
  );
  assert.equal(replayedCallback.status, 303);
  assert.match(replayedCallback.headers.get("location"), /youtube_oauth=invalid_state/);
  assert.deepEqual(exchangedCodes, ["developer-code"]);

  const cancelledAuthorizeResponse = await fetch(
    `${origin}/api/youtube/oauth/authorize`,
    { method: "POST", headers: developerHeaders },
  );
  const cancelledAuthorization = await cancelledAuthorizeResponse.json();
  const cancelledState = new URL(
    cancelledAuthorization.authorizationUrl,
  ).searchParams.get("state");
  const cancelledStateCookie =
    cancelledAuthorizeResponse.headers.get("set-cookie");
  const cancelledCallback = await fetch(
    `${origin}/api/youtube/oauth/callback?state=${encodeURIComponent(cancelledState)}&error=access_denied`,
    {
      redirect: "manual",
      headers: { Cookie: cancelledStateCookie.split(";")[0] },
    },
  );
  assert.equal(cancelledCallback.status, 303);
  assert.match(cancelledCallback.headers.get("location"), /youtube_oauth=cancelled/);

  const ownerChannelSelection = await fetch(
    `${origin}/api/youtube/oauth/channel`,
    {
      method: "POST",
      headers: {
        ...ownerHeaders,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ channelId: "owner-selected-channel" }),
    },
  );
  assert.equal(ownerChannelSelection.status, 403);
});
