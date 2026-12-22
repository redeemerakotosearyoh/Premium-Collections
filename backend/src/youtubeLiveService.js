import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  randomUUID,
  scryptSync,
} from "node:crypto";
import {
  mkdir,
  readFile,
  rename,
  writeFile,
} from "node:fs/promises";
import { dirname, resolve } from "node:path";
import {
  SupabaseRestClient,
  SupabaseRestError,
} from "./supabaseRestClient.js";

const oauthScope = "https://www.googleapis.com/auth/youtube.force-ssl";
const googleAuthorizeEndpoint = "https://accounts.google.com/o/oauth2/v2/auth";
const googleTokenEndpoint = "https://oauth2.googleapis.com/token";
const youtubeBaseEndpoint = "https://youtube.googleapis.com/youtube/v3";
const broadcastCreationLeaseMs = 5 * 60_000;
const broadcastReservationPrefix = "reservation-v1:";
const broadcastReservationPhases = new Set([
  "reserved",
  "stream_pending",
  "stream_created",
  "broadcast_pending",
  "broadcast_exists",
  "broadcast_unknown",
  "binding",
]);
const definitelyRejectedBroadcastStatuses = new Set([
  400,
  401,
  403,
  404,
  405,
  409,
  410,
  412,
  413,
  415,
  422,
  429,
]);
const recoverableBroadcastLifecycles = new Set([
  "created",
  "ready",
  "testing",
  "testStarting",
  "live",
  "liveStarting",
  "liveStopping",
]);
const activeBroadcastLifecycles = new Set([
  "testing",
  "testStarting",
  "live",
  "liveStarting",
  "liveStopping",
]);
const localStateWriteQueues = new Map();

function isDefinitelyRejectedBroadcastCreation(error) {
  return (
    error instanceof YouTubeLiveApiError &&
    error.reason !== "broadcast_already_created" &&
    definitelyRejectedBroadcastStatuses.has(error.status)
  );
}

function sanitizeDiagnosticText(value, maxLength = 300) {
  return typeof value === "string"
    ? value
        .replace(/[\r\n\t]/g, " ")
        .replace(/[^\x20-\x7e]/g, "")
        .replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer [REDACTED]")
        .replace(/\bya29\.[A-Za-z0-9._-]+/gi, "[REDACTED_TOKEN]")
        .replace(/\bAIza[0-9A-Za-z_-]{20,}\b/g, "[REDACTED_API_KEY]")
        .replace(
          /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g,
          "[REDACTED_TOKEN]",
        )
        .replace(
          /\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b/g,
          "[REDACTED_EMAIL]",
        )
        .replace(/\b\+?\d[\d ().-]{6,}\d\b/g, "[REDACTED_PHONE]")
        .replace(
          /\b(access[_ -]?token|refresh[_ -]?token|client[_ -]?secret|stream[_ -]?(?:name|key)|authorization)\b\s*[:=]\s*["']?[^"'\s,}]+/gi,
          "$1=[REDACTED]",
        )
        .slice(0, maxLength)
    : null;
}

function attachErrorCause(error, cause) {
  if (cause !== undefined && cause !== null) {
    Object.defineProperty(error, "cause", {
      configurable: true,
      enumerable: false,
      value: cause,
      writable: true,
    });
  }
}

function preserveYouTubeErrorCause(error, cause) {
  if (!error || !cause) return;
  const originalCause = cause.cause ?? cause;
  if (!error.cause) attachErrorCause(error, originalCause);
  if (!error.operation && cause.operation) {
    error.operation = cause.operation;
  }
  if (error.status == null && cause.status != null) {
    error.status = cause.status;
  }
  if (!error.reason && cause.reason) error.reason = cause.reason;
  if (!error.providerReason) {
    error.providerReason = cause.providerReason ?? cause.reason ?? null;
  }
  if (!error.providerMessage && cause.providerMessage) {
    error.providerMessage = cause.providerMessage;
  }
  if (!error.diagnosticMessage && cause.diagnosticMessage) {
    error.diagnosticMessage = cause.diagnosticMessage;
  }
  error.causeName =
    cause.causeName ??
    (originalCause instanceof Error
      ? sanitizeDiagnosticText(originalCause.name, 80)
      : null);
  error.causeMessage =
    cause.causeMessage ??
    sanitizeDiagnosticText(originalCause?.message);
}

function logBroadcastAttempt(attemptId, event, details = {}) {
  console.info(JSON.stringify({
    event,
    attemptId,
    ...details,
  }));
}

function hasActiveBroadcastReservation(broadcast) {
  return Boolean(
    broadcast?.reservation ||
      broadcast?.status === "creating" ||
      (typeof broadcast?.status === "string" &&
        broadcast.status.startsWith(broadcastReservationPrefix)),
  );
}

function encodeBroadcastReservation(reservation) {
  const payload = {
    version: 1,
    ownerToken: reservation.ownerToken,
    attemptId: reservation.attemptId ?? null,
    phase: reservation.phase,
    title: reservation.title,
    channelId: reservation.channelId,
    scheduledStartTime: reservation.scheduledStartTime,
    startedAt: reservation.startedAt,
  };
  return `${broadcastReservationPrefix}${Buffer.from(
    JSON.stringify(payload),
  ).toString("base64url")}`;
}

function decodeBroadcastReservation(status) {
  if (typeof status !== "string" || !status.startsWith(broadcastReservationPrefix)) {
    return null;
  }
  try {
    const payload = JSON.parse(
      Buffer.from(status.slice(broadcastReservationPrefix.length), "base64url")
        .toString("utf8"),
    );
    if (
      payload?.version !== 1 ||
      typeof payload.ownerToken !== "string" ||
      !/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i
        .test(payload.ownerToken) ||
      !broadcastReservationPhases.has(payload.phase) ||
      typeof payload.title !== "string" ||
      !payload.title ||
      typeof payload.channelId !== "string" ||
      !payload.channelId ||
      typeof payload.scheduledStartTime !== "string" ||
      !Number.isFinite(Date.parse(payload.scheduledStartTime))
    ) {
      return null;
    }
    return { ...payload, marker: status };
  } catch {
    return null;
  }
}

async function serializeLocalStateWrite(filePath, action) {
  const previous = localStateWriteQueues.get(filePath) ?? Promise.resolve();
  let release;
  const current = new Promise((resolvePromise) => {
    release = resolvePromise;
  });
  localStateWriteQueues.set(filePath, current);
  await previous;
  try {
    return await action();
  } finally {
    release();
    if (localStateWriteQueues.get(filePath) === current) {
      localStateWriteQueues.delete(filePath);
    }
  }
}

export class YouTubeLiveService {
  constructor({
    env,
    filePath,
    fetchImpl = fetch,
  }) {
    this.env = env;
    this.filePath = resolve(
      filePath ??
        resolve(process.cwd(), "backend/data/youtube-oauth.enc"),
    );
    this.fetchImpl = fetchImpl;
    this.client = new SupabaseRestClient({
      supabaseUrl: env.SUPABASE_URL,
      serviceRoleKey: env.SUPABASE_SERVICE_ROLE_KEY,
      fetchImpl,
    });
  }

  get status() {
    const hosted = ["production", "staging"].includes(this.env.NODE_ENV);
    const redirectDiagnostics = diagnoseOAuthRedirectConfiguration(
      this.env.GOOGLE_OAUTH_REDIRECT_URI,
      this.env.APP_PUBLIC_ORIGIN,
      hosted,
    );
    const redirectUriValid = redirectDiagnostics.configurationValid;
    const oauthConfigured = Boolean(
      this.env.GOOGLE_OAUTH_CLIENT_ID &&
      this.env.GOOGLE_OAUTH_CLIENT_SECRET &&
      redirectUriValid,
    );
    const encryptionConfigured =
      typeof this.env.YOUTUBE_OAUTH_ENCRYPTION_KEY === "string" &&
      this.env.YOUTUBE_OAUTH_ENCRYPTION_KEY.length >= 32;
    const storageMode = this.client.isConfigured
      ? "supabase"
      : hosted
        ? "unavailable"
        : "local-file";
    const configurationError =
      !oauthConfigured
        ? this.env.GOOGLE_OAUTH_CLIENT_ID &&
          this.env.GOOGLE_OAUTH_CLIENT_SECRET &&
          this.env.GOOGLE_OAUTH_REDIRECT_URI
          ? "invalid_google_oauth_redirect_uri"
          : "missing_google_oauth_configuration"
        : !encryptionConfigured
          ? "missing_encryption_key"
          : storageMode === "unavailable"
            ? "persistent_storage_unavailable"
            : null;
    return {
      configured: configurationError === null,
      oauthConfigured,
      encryptionConfigured,
      storageMode,
      configurationError,
      redirectDiagnostics,
      deploymentCommit:
        typeof this.env.RENDER_GIT_COMMIT === "string" &&
        /^[0-9a-f]{40}$/i.test(this.env.RENDER_GIT_COMMIT)
          ? this.env.RENDER_GIT_COMMIT.toLowerCase()
          : null,
    };
  }

  createAuthorizationUrl(state) {
    if (!this.status.configured) {
      throw new YouTubeOAuthError(
        this.status.configurationError,
        configurationMessage(this.status.configurationError),
      );
    }
    const url = new URL(googleAuthorizeEndpoint);
    url.searchParams.set("client_id", this.env.GOOGLE_OAUTH_CLIENT_ID);
    url.searchParams.set("redirect_uri", this.env.GOOGLE_OAUTH_REDIRECT_URI);
    url.searchParams.set("response_type", "code");
    url.searchParams.set("scope", oauthScope);
    url.searchParams.set("access_type", "offline");
    url.searchParams.set("include_granted_scopes", "true");
    url.searchParams.set("prompt", "consent");
    url.searchParams.set("state", state);
    return url.toString();
  }

  async exchangeAuthorizationCode(code) {
    if (!this.status.configured) {
      throw new YouTubeOAuthError(
        this.status.configurationError,
        configurationMessage(this.status.configurationError),
      );
    }
    const body = new URLSearchParams({
      code,
      client_id: this.env.GOOGLE_OAUTH_CLIENT_ID,
      client_secret: this.env.GOOGLE_OAUTH_CLIENT_SECRET,
      redirect_uri: this.env.GOOGLE_OAUTH_REDIRECT_URI,
      grant_type: "authorization_code",
    });
    const payload = await this.#oauthRequest(body);
    if (typeof payload.refresh_token !== "string" || !payload.refresh_token) {
      throw new YouTubeOAuthError(
        "missing_refresh_token",
        "Google did not issue a refresh token. Reconnect and approve the requested access so the connection can survive access-token expiry.",
      );
    }
    if (
      typeof payload.scope === "string" &&
      !payload.scope.split(/\s+/).includes(oauthScope)
    ) {
      throw new YouTubeOAuthError(
        "insufficient_youtube_permissions",
        "Google did not grant the YouTube permissions required to manage live broadcasts.",
      );
    }
    const channels = await this.#getConnectedChannels(payload.access_token);
    if (channels.length === 0) {
      throw new YouTubeOAuthError(
        "no_eligible_channel",
        "Google authorization succeeded, but YouTube returned no eligible channel for this account.",
      );
    }
    await this.#saveTokens(payload, channels);
    return this.getStatus();
  }

  async disconnect() {
    const state = await this.#readState();
    if (hasActiveBroadcastReservation(state.broadcast)) {
      throw new YouTubeLiveApiError(
        "broadcast_creation_in_progress",
        409,
        {},
      );
    }
    const token = state.tokens?.refresh_token ?? state.tokens?.access_token;
    if (!token && !state.account && !state.broadcast) {
      return { revocationConfirmed: true };
    }
    await this.#writeState(
      { account: null, tokens: null, broadcast: null },
      {
        includeBroadcast: true,
        expectedBroadcast: state.broadcast ?? null,
        expectedChannelId: state.account?.channelId ?? null,
      },
    );
    let revocationConfirmed = true;
    if (token) {
      try {
        const response = await this.fetchImpl(
          "https://oauth2.googleapis.com/revoke",
          {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({ token }),
            signal: AbortSignal.timeout(10_000),
          },
        );
        revocationConfirmed = response.ok;
      } catch {
        revocationConfirmed = false;
      }
    }
    return { revocationConfirmed };
  }

  async getStatus() {
    const configuration = this.status;
    let state;
    try {
      state = await this.#readState();
      if (!configuration.configured) {
        return this.#publicStatus(state, null, {
          connectionStatus: "configuration_error",
          errorCode: configuration.configurationError,
        });
      }
      if (!state.tokens?.refresh_token && !state.tokens?.access_token) {
        return this.#publicStatus(state, null, {
          connectionStatus: "not_connected",
        });
      }
      if (!state.tokens.refresh_token) {
        return this.#publicStatus(state, null, {
          connectionStatus: "reauthorization_required",
          errorCode: "missing_refresh_token",
        });
      }
      const accessToken = await this.#getAccessToken(state);
      const currentState = await this.#readState();
      const channels = await this.#getConnectedChannels(accessToken);
      if (channels.length === 0) {
        return this.#publicStatus(currentState, null, {
          connectionStatus: "reauthorization_required",
          errorCode: "no_eligible_channel",
        });
      }
      const selectedChannel = channels.find(
        (channel) => channel.id === currentState.account?.channelId,
      );
      if (selectedChannel) {
        if (!sameChannelMetadata(currentState.account, selectedChannel)) {
          await this.#saveSelectedChannel(
            currentState,
            selectedChannel,
            { allowSameChannelDuringReservation: true },
          );
        }
        return this.#publicStatus(
          await this.#readState(),
          selectedChannel,
          { connectionStatus: "connected" },
        );
      }
      if (currentState.account?.channelId) {
        return this.#publicStatus(currentState, null, {
          connectionStatus: "reauthorization_required",
          errorCode: "selected_channel_unavailable",
          availableChannels: channels,
        });
      }
      if (channels.length === 1) {
        await this.#saveSelectedChannel(
          currentState,
          channels[0],
          { allowSameChannelDuringReservation: true },
        );
        return this.#publicStatus(
          await this.#readState(),
          channels[0],
          { connectionStatus: "connected" },
        );
      }
      return this.#publicStatus(currentState, null, {
        connectionStatus: "channel_selection_required",
        errorCode: "multiple_channels",
        availableChannels: channels,
      });
    } catch (error) {
      const mapped = classifyConnectionError(error);
      return this.#publicStatus(state ?? {
        account: null,
        tokens: null,
        broadcast: null,
      }, null, {
        connectionStatus: mapped.connectionStatus,
        errorCode: mapped.errorCode,
      });
    }
  }

  async selectChannel(channelId) {
    if (typeof channelId !== "string" || !channelId.trim()) {
      throw new YouTubeOAuthError(
        "invalid_channel_selection",
        "Choose a YouTube channel from the available channel list.",
      );
    }
    if (!this.status.configured) {
      throw new YouTubeOAuthError(
        this.status.configurationError,
        configurationMessage(this.status.configurationError),
      );
    }
    const state = await this.#readState();
    if (hasActiveBroadcastReservation(state.broadcast)) {
      throw new YouTubeLiveApiError(
        "broadcast_creation_in_progress",
        409,
        {},
      );
    }
    if (["testing", "live"].includes(state.broadcast?.status)) {
      throw new YouTubeOAuthError(
        "active_broadcast",
        "The designated YouTube channel cannot be changed during an active broadcast.",
      );
    }
    const accessToken = await this.#getAccessToken(state);
    const channels = await this.#getConnectedChannels(accessToken);
    const selectedChannel = channels.find(
      (channel) => channel.id === channelId.trim(),
    );
    if (!selectedChannel) {
      throw new YouTubeOAuthError(
        "selected_channel_unavailable",
        "That channel is no longer available to the authorized Google account. Refresh the list or reconnect.",
      );
    }
    await this.#saveSelectedChannel(await this.#readState(), selectedChannel);
    return this.getStatus();
  }

  async getCurrentBroadcast() {
    const state = await this.#readState();
    if (!state.broadcast?.broadcastId) {
      return null;
    }
    return {
      broadcastId: state.broadcast.broadcastId,
      status: state.broadcast.status,
      attemptId: state.broadcast.attemptId ?? null,
    };
  }

  async createBroadcast({
    title,
    scheduledStartTime,
    attemptId,
  }) {
    const currentAttemptId =
      typeof attemptId === "string" &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(attemptId)
        ? attemptId
        : randomUUID();
    if (!this.status.configured) {
      throw new YouTubeOAuthError(
        this.status.configurationError,
        configurationMessage(this.status.configurationError),
      );
    }
    let state = await this.#readState();
    const accessToken = await this.#getAccessToken(state);
    state = await this.#readState();
    const channels = await this.#getConnectedChannels(accessToken);
    const channel = channels.find(
      (candidate) => candidate.id === state.account?.channelId,
    );
    if (!channel) {
      throw new YouTubeOAuthError(
        channels.length > 1 ? "channel_selection_required" : "no_eligible_channel",
        channels.length > 1
          ? "Select the designated YouTube channel in Developer App Management before publishing."
          : "The developer-connected YouTube channel is unavailable. Reconnect it from Developer App Management.",
      );
    }
    if (
      state.broadcast?.reservation &&
      state.broadcast.reservation.channelId !== channel.id
    ) {
      throw new YouTubeOAuthError(
        "broadcast_channel_changed",
        "The selected YouTube channel no longer matches the active broadcast reservation. Reconcile the reservation before retrying.",
      );
    }

    const requestedStartTime = scheduledStartTime ?? new Date().toISOString();
    let reservation = state.broadcast?.reservation ?? null;
    logBroadcastAttempt(currentAttemptId, "youtube_broadcast_attempt", {
      channelId: channel.id,
      sessionId: null,
      reservationPhase: reservation?.phase ?? null,
      broadcastId: state.broadcast?.broadcastId ?? null,
      streamId: state.broadcast?.streamId ?? null,
    });

    if (
      state.broadcast &&
      !reservation &&
      (state.broadcast.status === "creating" ||
        (typeof state.broadcast.status === "string" &&
          state.broadcast.status.startsWith(broadcastReservationPrefix)))
    ) {
      reservation = await this.#claimExpiredReservation(
        state,
        title,
        channel,
      );
      if (!reservation) {
        throw new YouTubeLiveApiError(
          "broadcast_creation_in_progress",
          409,
          {},
        );
      }
      state = await this.#readState();
    } else if (reservation) {
      reservation = await this.#claimExpiredReservation(state, title, channel);
      if (!reservation) {
        throw new YouTubeLiveApiError(
          "broadcast_creation_in_progress",
          409,
          {},
        );
      }
      state = await this.#readState();
    }

    if (reservation) {
      if (
        reservation.phase === "broadcast_pending" ||
        reservation.phase === "broadcast_exists" ||
        reservation.phase === "broadcast_unknown" ||
        state.broadcast?.broadcastId
      ) {
        const recovery = await this.#recoverPendingBroadcast(
          accessToken,
          channel,
          state,
          {
            attemptId: currentAttemptId,
            allowUnboundMatch: reservation.phase === "broadcast_exists",
          },
        );
        if (recovery.kind === "recovered") {
          const response = this.#broadcastResponse(recovery.broadcast, true);
          logBroadcastAttempt(currentAttemptId, "youtube_broadcast_recovered", {
            broadcastId: recovery.broadcast.broadcastId,
            streamId: recovery.broadcast.streamId,
            status: recovery.broadcast.status,
          });
          return response;
        }
        state = await this.#readState();
        if (recovery.kind === "terminal") {
          reservation = null;
        } else {
          throw new YouTubeOAuthError(
            "broadcast_recovery_pending",
            "YouTube may have created the interrupted broadcast, but it is not currently visible for safe verification. No replacement broadcast was created. Retry later or reconcile the attempt in YouTube Studio.",
          );
        }
      }
      if (reservation) {
        return this.#runReservedBroadcastCreation(
          accessToken,
          channel,
          title,
          state,
          reservation,
          currentAttemptId,
        );
      }
    }

    if (state.broadcast?.broadcastId) {
      const reconciliation = await this.#reconcileBroadcast(
        accessToken,
        channel,
        state,
        title,
        state.broadcast.scheduledStartTime ?? requestedStartTime,
      );
      if (
        reconciliation.kind === "reusable"
      ) {
        const changed = await this.#claimReusableBroadcastAttempt(
          state.broadcast,
          currentAttemptId,
        );
        if (!changed) {
          throw new YouTubeOAuthError(
            "broadcast_state_changed",
            "The reusable YouTube broadcast changed before this start attempt could claim it.",
          );
        }
        state = await this.#readState();
        return this.#broadcastResponse(state.broadcast, true);
      }
      if (reconciliation.kind === "active") {
        return this.#broadcastResponse(state.broadcast, true);
      }
      await this.#writeBroadcastState(
        { broadcast: null },
        { expectedBroadcast: state.broadcast },
      );
      state = await this.#readState();
    }

    reservation = {
      ownerToken: randomUUID(),
      attemptId: currentAttemptId,
      phase: "reserved",
      title,
      channelId: channel.id,
      scheduledStartTime: requestedStartTime,
      startedAt: new Date().toISOString(),
    };
    if (!(await this.#reserveBroadcastCreation(state, reservation))) {
      throw new YouTubeLiveApiError(
        "broadcast_creation_in_progress",
        409,
        {},
      );
    }
    state = await this.#readState();
    return this.#runReservedBroadcastCreation(
      accessToken,
      channel,
      title,
      state,
      state.broadcast.reservation,
      currentAttemptId,
    );
  }

  async #runReservedBroadcastCreation(
    accessToken,
    channel,
    title,
    state,
    initialReservation,
    attemptId,
  ) {
    let reservation = initialReservation;
    let broadcast = {
      ...state.broadcast,
      attemptId,
      broadcastId: state.broadcast?.broadcastId ?? null,
      streamId: state.broadcast?.streamId ?? null,
      ingestionAddress: state.broadcast?.ingestionAddress ?? null,
      streamName: state.broadcast?.streamName ?? null,
      scheduledStartTime: reservation.scheduledStartTime,
      privacyStatus: "unlisted",
    };

    try {
      if (!broadcast.streamId || !broadcast.ingestionAddress || !broadcast.streamName) {
        ({ reservation, state } = await this.#updateReservation(
          state,
          reservation,
          { phase: "stream_pending" },
        ));
        const stream = await this.#createStream(
          accessToken,
          reservation.title || title,
        );
        broadcast = { ...broadcast, streamId: stream.id };
        if (stream.snippet?.channelId !== channel.id) {
          throw new YouTubeOAuthError(
            "selected_channel_mismatch",
            "YouTube did not create the live stream on the selected channel. No broadcast was started.",
          );
        }
        const ingestion = stream.cdn?.ingestionInfo;
        const ingestionAddress =
          typeof ingestion?.rtmpsIngestionAddress === "string"
            ? ingestion.rtmpsIngestionAddress
            : ingestion?.ingestionAddress;
        const streamName = ingestion?.streamName;
        if (
          !stream.id ||
          typeof ingestionAddress !== "string" ||
          typeof streamName !== "string" ||
          !streamName
        ) {
          throw new Error("YouTube returned incomplete live-stream publishing details.");
        }
        broadcast = {
          ...broadcast,
          streamId: stream.id,
          ingestionAddress,
          streamName,
        };
        ({ reservation, state } = await this.#updateReservation(
          state,
          reservation,
          {
            phase: "stream_created",
            broadcast,
          },
        ));
      }

      ({ reservation, state } = await this.#updateReservation(
        state,
        reservation,
        { phase: "broadcast_pending", broadcast },
      ));
      logBroadcastAttempt(attemptId, "youtube_broadcast_create_started", {
        channelId: channel.id,
        streamId: broadcast.streamId,
        reservationPhase: reservation.phase,
      });

      const broadcastPayload = await this.#youtubeRequest(
        accessToken,
        "/liveBroadcasts",
        "POST",
        {
          snippet: {
            title: reservation.title || title,
            scheduledStartTime: reservation.scheduledStartTime,
          },
          status: {
            privacyStatus: "unlisted",
            selfDeclaredMadeForKids: false,
          },
          contentDetails: {
            enableEmbed: true,
            enableDvr: false,
            recordFromStart: true,
            latencyPreference: "low",
          },
        },
        "id,snippet,status,contentDetails",
      );

      const broadcastId = broadcastPayload?.id;
      logBroadcastAttempt(attemptId, "youtube_broadcast_create_response", {
        broadcastId:
          typeof broadcastId === "string" &&
          /^[A-Za-z0-9_-]{11}$/.test(broadcastId)
            ? broadcastId
            : null,
        lifecycle: broadcastPayload?.status?.lifeCycleStatus ?? null,
      });
      if (broadcastId) {
        broadcast = { ...broadcast, broadcastId };
        ({ reservation, state } = await this.#updateReservation(
          state,
          reservation,
          {
            phase: "binding",
            broadcast,
          },
        ));
      }
      if (!broadcastId) {
        throw new YouTubeOAuthError(
          "broadcast_recovery_pending",
          "YouTube accepted the broadcast request without returning a verifiable broadcast ID. No cleanup or replacement was attempted; retry to reconcile it.",
        );
      }
      if (broadcastPayload?.snippet?.channelId !== channel.id) {
        throw new YouTubeOAuthError(
          "selected_channel_mismatch",
          "YouTube returned a broadcast for a different channel. It will not be bound or published.",
        );
      }

      await this.#renewReservation(state, reservation);
      await this.#youtubeRequest(
        accessToken,
        `/liveBroadcasts/bind?id=${encodeURIComponent(broadcastId)}&streamId=${encodeURIComponent(broadcast.streamId)}&part=id,status,contentDetails,snippet`,
        "POST",
        null,
      );
      logBroadcastAttempt(attemptId, "youtube_broadcast_bind_succeeded", {
        broadcastId,
        streamId: broadcast.streamId,
      });

      const verified = await this.#getBroadcast(accessToken, broadcastId);
      if (
        !verified ||
        verified.snippet?.channelId !== channel.id ||
        verified.snippet?.title !== reservation.title ||
        Date.parse(verified.snippet?.scheduledStartTime ?? "") !==
          Date.parse(reservation.scheduledStartTime) ||
        verified.contentDetails?.boundStreamId !== broadcast.streamId
      ) {
        throw new YouTubeOAuthError(
          "broadcast_binding_mismatch",
          "YouTube did not confirm the expected channel, schedule, and stream binding. The reservation was retained for safe recovery.",
        );
      }

      const lifecycle = verified.status?.lifeCycleStatus;
      if (!recoverableBroadcastLifecycles.has(lifecycle)) {
        throw new YouTubeOAuthError(
          "broadcast_lifecycle_unverified",
          "YouTube did not confirm a supported lifecycle state after binding. The reservation was retained for safe recovery.",
        );
      }
      broadcast = {
        ...broadcast,
        status: ["created", "ready"].includes(lifecycle)
          ? "created"
          : lifecycle,
        privacyStatus: verified.status?.privacyStatus ?? "unlisted",
      };
      logBroadcastAttempt(attemptId, "youtube_broadcast_verified", {
        broadcastId,
        streamId: broadcast.streamId,
        lifecycle,
        status: broadcast.status,
      });
      await this.#finishReservation(state, reservation, broadcast);
      return this.#broadcastResponse(broadcast);
    } catch (error) {
      if (error?.code === "broadcast_reservation_lost") {
        throw error;
      }
      const definitelyRejected =
        isDefinitelyRejectedBroadcastCreation(error);
      if (error instanceof YouTubeLiveApiError) {
        logBroadcastAttempt(attemptId, "youtube_api_operation_failed", {
          operation: error.operation ?? "unknown",
          httpStatus: error.status,
          reason: sanitizeDiagnosticText(error.reason, 100),
          providerMessage: error.providerMessage,
          diagnosticMessage: error.diagnosticMessage,
          causeName: error.causeName,
          causeMessage: error.causeMessage,
          broadcastId: error.broadcastId,
          reservationPhase: reservation.phase,
        });
      }
      if (
        reservation.phase === "broadcast_pending" &&
        error instanceof YouTubeLiveApiError &&
        error.reason === "broadcast_already_created" &&
        error.operation === "POST /liveBroadcasts"
      ) {
        ({ reservation, state } = await this.#updateReservation(
          state,
          reservation,
          { phase: "broadcast_exists", broadcast },
        ));
      }
      if (
        (reservation.phase === "broadcast_pending" ||
          reservation.phase === "broadcast_exists") &&
        !definitelyRejected
      ) {
        let recovery;
        try {
          recovery = await this.#recoverPendingBroadcast(
            accessToken,
            channel,
            state,
            {
              attemptId,
              allowUnboundMatch: reservation.phase === "broadcast_exists",
            },
          );
        } catch (recoveryError) {
          if (recoveryError?.code === "broadcast_reservation_lost") {
            throw recoveryError;
          }
          if (
            [
              "broadcast_recovery_ambiguous",
              "broadcast_recovery_incomplete",
              "broadcast_binding_mismatch",
              "broadcast_stream_unavailable",
            ].includes(recoveryError?.code)
          ) {
            preserveYouTubeErrorCause(recoveryError, error);
            throw recoveryError;
          }
          const pendingError = new YouTubeOAuthError(
            "broadcast_recovery_pending",
            "YouTube may have created the interrupted broadcast, but it could not be verified safely. The stream and reservation were retained. Reconcile this attempt in YouTube Studio before retrying.",
          );
          preserveYouTubeErrorCause(recoveryError, error);
          preserveYouTubeErrorCause(pendingError, recoveryError);
          throw pendingError;
        }
        if (recovery.kind === "recovered") {
          const response = this.#broadcastResponse(recovery.broadcast, true);
          logBroadcastAttempt(attemptId, "youtube_broadcast_recovered", {
            broadcastId: recovery.broadcast.broadcastId,
            streamId: recovery.broadcast.streamId,
            status: recovery.broadcast.status,
          });
          return response;
        }
        const pendingError = new YouTubeOAuthError(
          "broadcast_recovery_pending",
          recovery.kind === "terminal"
            ? "The interrupted broadcast is terminal. The reservation was cleared without deleting its stream; retry only after reviewing the broadcast in YouTube Studio."
            : "YouTube may have created the interrupted broadcast, but it is not uniquely verified. The stream and reservation were retained. Reconcile this attempt in YouTube Studio before retrying.",
        );
        preserveYouTubeErrorCause(pendingError, error);
        throw pendingError;
      }
      if (
        reservation.phase === "broadcast_pending" &&
        definitelyRejected
      ) {
        ({ reservation, state } = await this.#updateReservation(
          state,
          reservation,
          { phase: "stream_created", broadcast },
        ));
        try {
          await this.#deleteOwnedStream(accessToken, state, reservation, broadcast);
          await this.#releaseBroadcastReservation(state, reservation);
        } catch (cleanupFailure) {
          if (cleanupFailure?.code === "broadcast_reservation_lost") {
            throw cleanupFailure;
          }
          throw new YouTubeOAuthError(
            "broadcast_cleanup_failed",
            "YouTube rejected the broadcast request, but stream cleanup could not be confirmed. The verified reservation was retained for a safe retry.",
          );
        }
      } else if (
        reservation.phase !== "broadcast_pending" &&
        reservation.phase !== "broadcast_exists" &&
        reservation.phase !== "binding"
      ) {
        try {
          await this.#deleteOwnedStream(accessToken, state, reservation, broadcast);
          await this.#releaseBroadcastReservation(state, reservation);
        } catch (cleanupFailure) {
          if (cleanupFailure?.code === "broadcast_reservation_lost") {
            throw cleanupFailure;
          }
          throw new YouTubeOAuthError(
            "broadcast_cleanup_failed",
            "Broadcast setup failed and stream cleanup could not be confirmed. The reservation was retained for a safe retry.",
          );
        }
      }
      throw error;
    }
  }

  async #claimExpiredReservation(state, requestedTitle, channel) {
    const current = state.broadcast;
    if (!current) return null;

    let reservation = current.reservation;
    let oldMarker = reservation?.marker ?? current.status;
    if (!reservation && current.status === "creating") {
      reservation = {
        phase: "broadcast_pending",
        title: requestedTitle,
        channelId: channel.id,
        scheduledStartTime: current.scheduledStartTime,
        startedAt: current.createdAt ?? current.updatedAt,
      };
    } else if (!reservation) {
      throw new YouTubeOAuthError(
        "broadcast_recovery_incomplete",
        "The saved broadcast reservation is malformed. Reconcile it in YouTube Studio before starting another broadcast.",
      );
    }

    const updatedAt = current.updatedAt ?? current.createdAt;
    const timestamp = Date.parse(updatedAt ?? "");
    if (!Number.isFinite(timestamp)) {
      throw new YouTubeOAuthError(
        "broadcast_recovery_incomplete",
        "The saved broadcast reservation has no verifiable lease timestamp. Reconcile it in YouTube Studio before retrying.",
      );
    }
    if (
      typeof reservation.title !== "string" ||
      typeof reservation.scheduledStartTime !== "string"
    ) {
      throw new YouTubeOAuthError(
        "broadcast_recovery_incomplete",
        "The saved broadcast reservation is missing its title or schedule. Reconcile it in YouTube Studio before retrying.",
      );
    }
    if (Date.now() - timestamp < broadcastCreationLeaseMs) {
      return null;
    }

    const takeover = {
      ...reservation,
      ownerToken: randomUUID(),
      phase: reservation.phase,
      channelId: reservation.channelId ?? channel.id,
      title: reservation.title ?? requestedTitle,
      scheduledStartTime:
        reservation.scheduledStartTime ?? current.scheduledStartTime,
      startedAt: reservation.startedAt ?? updatedAt,
    };
    const marker = encodeBroadcastReservation(takeover);
    const body = {
      broadcast_status: marker,
      scheduled_start_time: takeover.scheduledStartTime,
    };
    if (this.client.isConfigured) {
      const rows = await this.client.request(
        "PATCH",
        "youtube_oauth_broadcast_accounts",
        {
          query: {
            account_subject: "eq.daavi-youtube",
            broadcast_status: `eq.${oldMarker}`,
            updated_at: `eq.${updatedAt}`,
          },
          prefer: "return=representation",
          body,
        },
      );
      if (!Array.isArray(rows) || rows.length !== 1) return null;
    } else {
      const nextBroadcast = {
        ...current,
        status: takeover.phase,
        scheduledStartTime: takeover.scheduledStartTime,
        reservation: { ...takeover, marker },
      };
      const changed = await this.#writeBroadcastState(
        { broadcast: nextBroadcast },
        { expectedBroadcast: current },
      );
      if (!changed) return null;
    }
    return { ...takeover, marker };
  }

  async #updateReservation(state, reservation, updates) {
    const nextReservation = {
      ...reservation,
      ...updates,
      phase: updates.phase ?? reservation.phase,
      ownerToken: reservation.ownerToken,
    };
    const marker = encodeBroadcastReservation(nextReservation);
    const previousBroadcast = state.broadcast ?? {};
    const nextBroadcast = {
      ...previousBroadcast,
      ...(updates.broadcast ?? {}),
      status: nextReservation.phase,
      reservation: { ...nextReservation, marker },
      scheduledStartTime: nextReservation.scheduledStartTime,
    };
    await this.#patchOwnedBroadcastState(reservation.marker, nextBroadcast);
    const persistedReservation = { ...nextReservation, marker };
    return {
      reservation: persistedReservation,
      state: {
        ...state,
        broadcast: {
          ...nextBroadcast,
          updatedAt: new Date().toISOString(),
        },
      },
    };
  }

  async #renewReservation(state, reservation) {
    const broadcast = {
      ...state.broadcast,
      status: reservation.phase,
      reservation,
      scheduledStartTime: reservation.scheduledStartTime,
    };
    await this.#patchOwnedBroadcastState(reservation.marker, broadcast);
    return {
      ...state,
      broadcast: {
        ...broadcast,
        updatedAt: new Date().toISOString(),
      },
    };
  }

  async #finishReservation(state, reservation, broadcast) {
    const finalBroadcast = {
      ...broadcast,
      status: broadcast.status ?? "created",
      reservation: null,
      createdAt: new Date().toISOString(),
    };
    const changed = await this.#patchOwnedBroadcastState(
      reservation.marker,
      finalBroadcast,
    );
    if (!changed) {
      throw new YouTubeOAuthError(
        "broadcast_reservation_lost",
        "This backend no longer owns the broadcast reservation.",
      );
    }
    return this.#readState();
  }

  async #releaseBroadcastReservation(state, reservation) {
    return this.#patchOwnedBroadcastState(reservation.marker, {
      broadcastId: null,
      streamId: null,
      ingestionAddress: null,
      streamName: null,
      status: null,
      privacyStatus: null,
      scheduledStartTime: null,
      reservation: null,
    });
  }

  async #deleteOwnedStream(accessToken, state, reservation, broadcast) {
    if (!broadcast.streamId) return;
    await this.#renewReservation(state, reservation);
    await this.#youtubeRequest(
      accessToken,
      `/liveStreams?id=${encodeURIComponent(broadcast.streamId)}`,
      "DELETE",
      null,
    );
  }

  async transitionBroadcast(broadcastId, status, attemptId = null) {
    if (!["testing", "live", "complete"].includes(status)) {
      throw new Error("The YouTube broadcast transition is invalid.");
    }
    let state = await this.#readState();
    if (state.broadcast?.broadcastId !== broadcastId) {
      throw new Error("The YouTube broadcast is no longer the current broadcast.");
    }
    if (attemptId && state.broadcast.attemptId !== attemptId) {
      throw new YouTubeLiveApiError(
        "stale_broadcast_attempt",
        409,
        { broadcastId, attemptId },
      );
    }
    const accessToken = await this.#getAccessToken(state);
    state = await this.#readState();
    if (state.broadcast?.broadcastId !== broadcastId) {
      throw new Error("The YouTube broadcast is no longer the current broadcast.");
    }
    if (attemptId && state.broadcast.attemptId !== attemptId) {
      throw new YouTubeLiveApiError(
        "stale_broadcast_attempt",
        409,
        { broadcastId, attemptId },
      );
    }

    if (status === "testing" || status === "live") {
      await this.waitForStreamActive(
        state.broadcast.streamId,
        {
          timeoutMs: 60_000,
          pollIntervalMs: 2_000,
        },
      );
    }

    const currentBroadcast = await this.#getBroadcast(
      accessToken,
      broadcastId,
    );
    if (!currentBroadcast) {
      throw new YouTubeOAuthError(
        "broadcast_reconciliation_failed",
        "YouTube no longer has the current broadcast. Refresh the live session before trying again.",
      );
    }
    if (currentBroadcast.snippet?.channelId !== state.account?.channelId) {
      throw new YouTubeOAuthError(
        "selected_channel_mismatch",
        "The current YouTube broadcast belongs to a different channel.",
      );
    }
    const lifecycle = currentBroadcast.status?.lifeCycleStatus;
    if (lifecycle === "revoked" || lifecycle === "unknown" ||
        (typeof lifecycle !== "string" && !lifecycle)) {
      throw new YouTubeOAuthError(
        "broadcast_lifecycle_unverified",
        "YouTube returned an unsupported or revoked lifecycle for the current broadcast. The broadcast was preserved.",
      );
    }
    if (status === "complete" && ["complete", "revoked"].includes(lifecycle)) {
      const responseStatus = lifecycle === "revoked" ? "revoked" : "complete";
      await this.#writeBroadcastState(
        {
          broadcast: {
            ...state.broadcast,
            status: responseStatus,
            updatedAt: new Date().toISOString(),
          },
        },
        { expectedBroadcast: state.broadcast },
      );
      return {
        broadcastId,
        status: responseStatus,
        videoId: broadcastId,
      };
    }
    if (status === "complete" &&
        !["created", "ready", "testing", "testStarting", "liveStarting", "live", "liveStopping"].includes(lifecycle)) {
      throw new YouTubeOAuthError(
        "broadcast_lifecycle_unverified",
        "YouTube could not confirm that the broadcast is safe to end. The broadcast was preserved.",
      );
    }
    if (status === "live" &&
        !["created", "ready", "testing", "testStarting", "liveStarting", "live"].includes(lifecycle)) {
      throw new YouTubeLiveApiError(
        "broadcast_transition_pending",
        409,
        { lifecycle },
        {
          operation: "POST /liveBroadcasts/transition",
          broadcastId,
        },
      );
    }
    if (status === "testing" &&
        !["created", "ready", "testing", "testStarting"].includes(lifecycle)) {
      throw new YouTubeLiveApiError(
        "broadcast_transition_pending",
        409,
        { lifecycle },
        {
          operation: "POST /liveBroadcasts/transition",
          broadcastId,
        },
      );
    }
    if (lifecycle === status) {
      await this.#writeBroadcastState(
        {
          broadcast: {
            ...state.broadcast,
            status,
            updatedAt: new Date().toISOString(),
          },
        },
        { expectedBroadcast: state.broadcast },
      );
      return { broadcastId, status, videoId: broadcastId };
    }

    const payload = await this.#youtubeRequest(
      accessToken,
      `/liveBroadcasts/transition?broadcastStatus=${encodeURIComponent(status)}&id=${encodeURIComponent(broadcastId)}&part=id,status,contentDetails,snippet`,
      "POST",
      null,
    );
    const actualLifecycle = payload?.status?.lifeCycleStatus;
    if (status === "live" && actualLifecycle !== "live") {
      throw new YouTubeLiveApiError(
        "broadcast_transition_pending",
        409,
        { lifecycle: actualLifecycle },
        {
          operation: "POST /liveBroadcasts/transition",
          broadcastId,
        },
      );
    }
    if (status === "testing" && actualLifecycle !== "testing") {
      throw new YouTubeLiveApiError(
        "broadcast_transition_pending",
        409,
        { lifecycle: actualLifecycle },
        {
          operation: "POST /liveBroadcasts/transition",
          broadcastId,
        },
      );
    }
    if (status === "complete" && actualLifecycle !== "complete") {
      throw new YouTubeLiveApiError(
        "broadcast_transition_pending",
        409,
        { lifecycle: actualLifecycle },
        {
          operation: "POST /liveBroadcasts/transition",
          broadcastId,
        },
      );
    }
    if (
      typeof actualLifecycle !== "string" ||
      !["testing", "live", "complete"].includes(actualLifecycle)
    ) {
      throw new YouTubeOAuthError(
        "broadcast_lifecycle_unverified",
        "YouTube returned an unverified lifecycle after the transition. The broadcast was preserved.",
      );
    }
    await this.#writeBroadcastState(
      {
        broadcast: {
          ...state.broadcast,
          status,
          updatedAt: new Date().toISOString(),
        },
      },
      { expectedBroadcast: state.broadcast },
    );
    return {
      broadcastId,
      status: payload?.status?.lifeCycleStatus ?? status,
      videoId: broadcastId,
    };
  }

  async #reserveBroadcastCreation(state, reservation) {
    const marker = encodeBroadcastReservation(reservation);
    const broadcast = {
      broadcastId: null,
      streamId: null,
      ingestionAddress: null,
      streamName: null,
      status: reservation.phase,
      scheduledStartTime: reservation.scheduledStartTime,
      reservation: { ...reservation, marker },
    };
    if (!this.client.isConfigured) {
      return this.#writeBroadcastState(
        { broadcast },
        { expectedBroadcast: null },
      );
    }
    const rows = await this.client.request(
      "PATCH",
      "youtube_oauth_broadcast_accounts",
      {
        query: {
          account_subject: "eq.daavi-youtube",
          broadcast_id: "is.null",
          broadcast_status: "is.null",
          attempt_id: "is.null",
          youtube_channel_id: `eq.${reservation.channelId}`,
          encrypted_refresh_token: "not.is.null",
        },
        prefer: "return=representation",
        body: {
          broadcast_id: null,
          stream_id: null,
          attempt_id: reservation.attemptId,
          encrypted_ingestion_address: null,
          encrypted_stream_name: null,
          broadcast_status: marker,
          privacy_status: null,
          scheduled_start_time: reservation.scheduledStartTime,
        },
      },
    );
    return Array.isArray(rows) && rows.length === 1;
  }

  async #reconcileBroadcast(
    accessToken,
    channel,
    state,
    expectedTitle = null,
    expectedScheduledStartTime = null,
  ) {
    const broadcast = await this.#getBroadcast(
      accessToken,
      state.broadcast.broadcastId,
    );
    if (!broadcast) {
      return { kind: "terminal" };
    }
    if (broadcast.snippet?.channelId !== channel.id) {
      throw new YouTubeOAuthError(
        "selected_channel_mismatch",
        "The saved YouTube broadcast belongs to a different channel. It will not be reused.",
      );
    }
    const lifecycle = broadcast.status?.lifeCycleStatus;
    if (lifecycle === "complete" || lifecycle === "revoked") {
      return { kind: "terminal" };
    }
    if (
      typeof expectedTitle === "string" &&
      broadcast.snippet?.title !== expectedTitle
    ) {
      throw new YouTubeOAuthError(
        "broadcast_identity_mismatch",
        "The saved YouTube broadcast has a different title than the current live-start request. It was preserved and will not be reused.",
      );
    }
    if (
      typeof expectedScheduledStartTime === "string" &&
      Number.isFinite(Date.parse(expectedScheduledStartTime)) &&
      Date.parse(broadcast.snippet?.scheduledStartTime ?? "") !==
        Date.parse(expectedScheduledStartTime)
    ) {
      throw new YouTubeOAuthError(
        "broadcast_identity_mismatch",
        "The saved YouTube broadcast has a different schedule than the current live-start request. It was preserved and will not be reused.",
      );
    }

    const activeLifecycle = activeBroadcastLifecycles.has(lifecycle);
    if (!activeLifecycle && lifecycle !== "created" && lifecycle !== "ready") {
      throw new YouTubeOAuthError(
        "broadcast_reconciliation_failed",
        "YouTube returned an unsupported lifecycle state for the saved broadcast. It will not be replaced automatically.",
      );
    }

    let boundStreamId = broadcast.contentDetails?.boundStreamId;
    let stream = null;
    if (
      !boundStreamId &&
      state.broadcast.status === "binding" &&
      state.broadcast.streamId
    ) {
      stream = await this.#getStream(
        accessToken,
        state.broadcast.streamId,
      );
      if (
        !stream ||
        stream.id !== state.broadcast.streamId ||
        stream.snippet?.channelId !== channel.id
      ) {
        throw new YouTubeOAuthError(
          "broadcast_stream_unavailable",
          "The saved YouTube stream is unavailable or belongs to a different channel. It will not be bound.",
        );
      }
      await this.#youtubeRequest(
        accessToken,
        `/liveBroadcasts/bind?id=${encodeURIComponent(state.broadcast.broadcastId)}&streamId=${encodeURIComponent(state.broadcast.streamId)}&part=id,status,contentDetails,snippet`,
        "POST",
        null,
      );
      const rebound = await this.#getBroadcast(
        accessToken,
        state.broadcast.broadcastId,
      );
      boundStreamId = rebound?.contentDetails?.boundStreamId;
    }
    if (
      typeof boundStreamId !== "string" ||
      boundStreamId !== state.broadcast.streamId
    ) {
      throw new YouTubeOAuthError(
        "broadcast_binding_mismatch",
        "The saved YouTube broadcast is not bound to its expected live stream. It will not be reused.",
      );
    }
    if (!stream) {
      stream = await this.#getStream(accessToken, boundStreamId);
    }
    if (
      !stream ||
      stream.snippet?.channelId !== channel.id ||
      stream.id !== boundStreamId
    ) {
      throw new YouTubeOAuthError(
        "broadcast_stream_unavailable",
        "The saved YouTube live stream is unavailable or belongs to a different channel. It will not be reused.",
      );
    }
    const ingestion = stream.cdn?.ingestionInfo;
    const ingestionAddress =
      typeof ingestion?.rtmpsIngestionAddress === "string"
        ? ingestion.rtmpsIngestionAddress
        : ingestion?.ingestionAddress;
    if (
      typeof ingestionAddress !== "string" ||
      typeof ingestion?.streamName !== "string" ||
      !ingestion.streamName
    ) {
      throw new YouTubeOAuthError(
        "broadcast_stream_unavailable",
        "YouTube did not return valid publishing details for the saved stream.",
      );
    }
    const previousBroadcast = state.broadcast;
    state.broadcast = {
      ...state.broadcast,
      ingestionAddress,
      streamName: ingestion.streamName,
      privacyStatus: broadcast.status?.privacyStatus ??
        state.broadcast.privacyStatus ??
        "unlisted",
      status: activeLifecycle ? lifecycle : "created",
    };
    await this.#writeBroadcastState(
      { broadcast: state.broadcast },
      { expectedBroadcast: previousBroadcast },
    );
    return { kind: activeLifecycle ? "active" : "reusable" };
  }

  async #recoverPendingBroadcast(
    accessToken,
    channel,
    state,
    { attemptId, allowUnboundMatch = false } = {},
  ) {
    let reservation = state.broadcast?.reservation;
    const scheduledStartTime =
      reservation?.scheduledStartTime ?? state.broadcast?.scheduledStartTime;
    const title = reservation?.title;
    if (!scheduledStartTime || !title) {
      throw new YouTubeOAuthError(
        "broadcast_recovery_incomplete",
        "The interrupted broadcast is missing its saved title or schedule. Reconcile it in YouTube Studio before retrying.",
      );
    }
    if (reservation.channelId !== channel.id) {
      throw new YouTubeOAuthError(
        "broadcast_recovery_ambiguous",
        "The selected YouTube channel differs from the interrupted creation attempt. Reconcile it in YouTube Studio before retrying.",
      );
    }

    const hasPersistedBroadcastId = Boolean(state.broadcast?.broadcastId);
    let broadcast = hasPersistedBroadcastId
      ? await this.#getBroadcast(accessToken, state.broadcast.broadcastId)
      : null;
    if (hasPersistedBroadcastId && !broadcast) {
      throw new YouTubeOAuthError(
        "broadcast_recovery_pending",
        "The saved YouTube broadcast ID is not currently verifiable. The stream and reservation were retained for manual reconciliation.",
      );
    }
    if (!hasPersistedBroadcastId) {
      const matches = await this.#findBroadcastsBySchedule(
        accessToken,
        title,
        scheduledStartTime,
      );
      if (matches.length > 1) {
        throw new YouTubeOAuthError(
          "broadcast_recovery_ambiguous",
          "More than one YouTube broadcast matches the interrupted start request. Resolve it in YouTube Studio before trying again.",
        );
      }
      broadcast = matches[0] ?? null;
    }
    if (!broadcast) {
      if (reservation.phase === "stream_pending" ||
          reservation.phase === "stream_created" ||
          reservation.phase === "reserved") {
        await this.#releaseBroadcastReservation(state, reservation);
        return { kind: "terminal" };
      }
      return { kind: "pending" };
    }
    logBroadcastAttempt(attemptId, "youtube_broadcast_recovery_candidate", {
      broadcastId: broadcast.id,
      streamId: state.broadcast?.streamId ?? null,
      boundStreamId: broadcast.contentDetails?.boundStreamId ?? null,
      lifecycle: broadcast.status?.lifeCycleStatus ?? null,
    });
    if (
      broadcast.snippet?.channelId !== channel.id ||
      broadcast.snippet?.title !== title ||
      Date.parse(broadcast.snippet?.scheduledStartTime ?? "") !==
        Date.parse(scheduledStartTime)
    ) {
      throw new YouTubeOAuthError(
        "broadcast_recovery_ambiguous",
        "The interrupted YouTube broadcast does not match the saved channel, title, and schedule. Reconcile it in YouTube Studio before retrying.",
      );
    }
    let lifecycle = broadcast.status?.lifeCycleStatus;
    const terminalLifecycle =
      lifecycle === "complete" || lifecycle === "revoked";
    if (
      !terminalLifecycle &&
      !recoverableBroadcastLifecycles.has(lifecycle)
    ) {
      throw new YouTubeOAuthError(
        "broadcast_recovery_ambiguous",
        "YouTube returned an unsupported lifecycle state for the interrupted broadcast. Reconcile it in YouTube Studio before retrying.",
      );
    }

    const expectedStreamId = state.broadcast?.streamId;
    const boundStreamId = broadcast.contentDetails?.boundStreamId ?? null;
    if (
      boundStreamId &&
      expectedStreamId &&
      boundStreamId !== expectedStreamId
    ) {
      throw new YouTubeOAuthError(
        "broadcast_binding_mismatch",
        "The recovered broadcast is bound to a different stream than the saved reservation. It will not be reused.",
      );
    }
    if (!expectedStreamId) {
      throw new YouTubeOAuthError(
        "broadcast_recovery_incomplete",
        "The interrupted creation has no saved stream identity. It will not be bound to a new stream.",
      );
    }
    if (
      !hasPersistedBroadcastId &&
      boundStreamId !== expectedStreamId &&
      !(allowUnboundMatch && boundStreamId === null)
    ) {
      throw new YouTubeOAuthError(
        "broadcast_recovery_ambiguous",
        "The matching YouTube broadcast is not already bound to the stream from the interrupted attempt. Its identity cannot be verified safely; reconcile it in YouTube Studio.",
      );
    }
    if (terminalLifecycle) {
      await this.#releaseBroadcastReservation(state, reservation);
      return { kind: "terminal" };
    }
    const streamId = expectedStreamId;
    const stream = await this.#getStream(accessToken, streamId);
    if (!stream || stream.id !== streamId || stream.snippet?.channelId !== channel.id) {
      throw new YouTubeOAuthError(
        "broadcast_stream_unavailable",
        "The recovered broadcast stream is unavailable or belongs to a different channel. It will not be replaced.",
      );
    }
    if (!hasPersistedBroadcastId) {
      ({ reservation, state } = await this.#updateReservation(
        state,
        reservation,
        {
          phase: "binding",
          broadcast: {
            ...state.broadcast,
            broadcastId: broadcast.id,
            streamId,
          },
        },
      ));
    }
    if (!boundStreamId) {
      await this.#renewReservation(state, reservation);
      await this.#youtubeRequest(
        accessToken,
        `/liveBroadcasts/bind?id=${encodeURIComponent(broadcast.id)}&streamId=${encodeURIComponent(streamId)}&part=id,status,contentDetails,snippet`,
        "POST",
        null,
      );
      logBroadcastAttempt(attemptId, "youtube_broadcast_bind_succeeded", {
        broadcastId: broadcast.id,
        streamId,
        recovered: true,
      });
      broadcast = await this.#getBroadcast(accessToken, broadcast.id);
      if (broadcast?.contentDetails?.boundStreamId !== streamId) {
        throw new YouTubeOAuthError(
          "broadcast_binding_mismatch",
          "YouTube did not confirm the recovered broadcast's expected stream binding.",
        );
      }
      if (
        broadcast.snippet?.channelId !== channel.id ||
        broadcast.snippet?.title !== title ||
        Date.parse(broadcast.snippet?.scheduledStartTime ?? "") !==
          Date.parse(scheduledStartTime)
      ) {
        throw new YouTubeOAuthError(
          "broadcast_recovery_ambiguous",
          "The broadcast metadata changed during recovery. The reservation was retained for manual reconciliation.",
        );
      }
      lifecycle = broadcast.status?.lifeCycleStatus;
      if (lifecycle === "complete" || lifecycle === "revoked") {
        await this.#releaseBroadcastReservation(state, reservation);
        return { kind: "terminal" };
      }
      if (!recoverableBroadcastLifecycles.has(lifecycle)) {
        throw new YouTubeOAuthError(
          "broadcast_recovery_ambiguous",
          "YouTube returned an unsupported lifecycle after binding. The reservation was retained for manual reconciliation.",
        );
      }
    }
    const ingestion = stream.cdn?.ingestionInfo;
    const ingestionAddress =
      typeof ingestion?.rtmpsIngestionAddress === "string"
        ? ingestion.rtmpsIngestionAddress
        : ingestion?.ingestionAddress;
    if (
      typeof ingestionAddress !== "string" ||
      typeof ingestion?.streamName !== "string" ||
      !ingestion.streamName
    ) {
      throw new YouTubeOAuthError(
        "broadcast_stream_unavailable",
        "YouTube did not return valid publishing details for the recovered stream.",
      );
    }
    const { reservation: currentReservation, state: currentState } =
      await this.#updateReservation(state, reservation, {
        phase: "binding",
        broadcast: {
          ...state.broadcast,
          broadcastId: broadcast.id,
          streamId,
          ingestionAddress,
          streamName: ingestion.streamName,
          attemptId,
          privacyStatus: broadcast.status?.privacyStatus ?? "unlisted",
        },
      });
    const recovered = {
      ...currentState.broadcast,
      broadcastId: broadcast.id,
      streamId,
      ingestionAddress,
      streamName: ingestion.streamName,
      attemptId,
      privacyStatus: broadcast.status?.privacyStatus ?? "unlisted",
      status: ["created", "ready"].includes(lifecycle)
        ? "created"
        : lifecycle,
    };
    await this.#finishReservation(currentState, currentReservation, recovered);
    return { kind: "recovered", broadcast: recovered };
  }

  async #findBroadcastsBySchedule(accessToken, title, scheduledStartTime) {
    const matches = [];
    const targetTime = Date.parse(scheduledStartTime);
    const seenPageTokens = new Set();
    let pageToken = null;
    let pageCount = 0;
    do {
      const query = new URLSearchParams({
        mine: "true",
        maxResults: "50",
        broadcastType: "all",
      });
      if (pageToken) query.set("pageToken", pageToken);
      const payload = await this.#youtubeRequest(
        accessToken,
        `/liveBroadcasts?${query.toString()}`,
        "GET",
        null,
        "id,snippet,status,contentDetails",
      );
      for (const item of Array.isArray(payload?.items) ? payload.items : []) {
        if (
          item?.snippet?.title === title &&
          Date.parse(item?.snippet?.scheduledStartTime ?? "") === targetTime
        ) {
          matches.push(item);
        }
      }
      pageToken = typeof payload?.nextPageToken === "string"
        ? payload.nextPageToken
        : null;
      pageCount += 1;
      if (pageToken && (seenPageTokens.has(pageToken) || pageCount >= 20)) {
        throw new YouTubeOAuthError(
          "broadcast_recovery_incomplete",
          "YouTube returned an incomplete list while recovering the interrupted broadcast. Try again before creating another broadcast.",
        );
      }
      if (pageToken) seenPageTokens.add(pageToken);
    } while (pageToken);
    return matches;
  }

  async #getBroadcast(accessToken, broadcastId) {
    const payload = await this.#youtubeRequest(
      accessToken,
      `/liveBroadcasts?id=${encodeURIComponent(broadcastId)}`,
      "GET",
      null,
      "id,snippet,status,contentDetails",
    );
    return Array.isArray(payload?.items) ? payload.items[0] ?? null : null;
  }

  async #getStream(accessToken, streamId) {
    const payload = await this.#youtubeRequest(
      accessToken,
      `/liveStreams?id=${encodeURIComponent(streamId)}`,
      "GET",
      null,
      "id,snippet,status,cdn",
    );
    return Array.isArray(payload?.items) ? payload.items[0] ?? null : null;
  }

  async #createStream(accessToken, title) {
    const payload = await this.#youtubeRequest(
      accessToken,
      "/liveStreams",
      "POST",
      {
        snippet: { title: `${title} - ingest` },
        cdn: {
          frameRate: "30fps",
          ingestionType: "rtmp",
          resolution: "720p",
        },
        contentDetails: { isReusable: false },
      },
      "cdn,contentDetails,snippet,status",
    );
    if (!payload?.id) {
      throw new YouTubeOAuthError(
        "broadcast_stream_unavailable",
        "YouTube did not return a live-stream ID.",
      );
    }
    return payload;
  }

  #broadcastResponse(broadcast, reused = false) {
    if (activeBroadcastLifecycles.has(broadcast.status)) {
      throw new YouTubeOAuthError(
        "broadcast_already_active",
        "This YouTube broadcast is already active or transitioning. It was not started again; end it through the owner controls before starting another broadcast.",
      );
    }
    return {
      broadcastId: broadcast.broadcastId,
      attemptId: broadcast.attemptId ?? null,
      streamId: broadcast.streamId,
      videoId: broadcast.broadcastId,
      reused,
      privacyStatus: broadcast.privacyStatus ?? "unlisted",
      status: broadcast.status,
      scheduledStartTime: broadcast.scheduledStartTime,
      ingestionAddressConfigured: Boolean(broadcast.ingestionAddress),
      streamKeyConfigured: Boolean(broadcast.streamName),
    };
  }

  async getStreamStatus(streamId) {
    const state = await this.#readState();
    const accessToken = await this.#getAccessToken(state);
    const payload = await this.#youtubeRequest(
      accessToken,
      `/liveStreams?part=status&id=${encodeURIComponent(streamId)}`,
      "GET",
      null,
    );
    const stream = Array.isArray(payload?.items) ? payload.items[0] : null;
    const streamStatus =
      typeof stream?.status?.streamStatus === "string"
        ? stream.status.streamStatus
        : "unknown";
    return {
      streamId,
      streamStatus,
    };
  }

  async waitForStreamActive(
    streamId,
    {
      timeoutMs = 60_000,
      pollIntervalMs = 2_000,
    } = {},
  ) {
    if (
      !Number.isFinite(timeoutMs) ||
      timeoutMs < 1 ||
      !Number.isFinite(pollIntervalMs) ||
      pollIntervalMs < 100
    ) {
      throw new Error("The YouTube stream readiness timeout is invalid.");
    }

    const deadline = Date.now() + timeoutMs;
    let latestStatus = "unknown";
    while (Date.now() <= deadline) {
      try {
        const result = await this.getStreamStatus(streamId);
        latestStatus = result.streamStatus;
        if (latestStatus === "active") {
          return result;
        }
      } catch (error) {
        if (!(error instanceof YouTubeLiveApiError)) {
          throw error;
        }
      }
      await new Promise((resolve) =>
        setTimeout(resolve, Math.min(pollIntervalMs, 1_000)),
      );
    }
    throw new YouTubeLiveApiError(
      "stream_not_active",
      409,
      {
        streamId,
        streamStatus: latestStatus,
      },
    );
  }

  async endBroadcast(broadcastId, attemptId = null) {
    try {
      return await this.transitionBroadcast(broadcastId, "complete", attemptId);
    } catch (error) {
      const state = await this.#readState();
      if (
        state.broadcast?.broadcastId === broadcastId &&
        (!attemptId || state.broadcast.attemptId === attemptId) &&
        state.broadcast.status !== "complete"
      ) {
        await this.#writeBroadcastState(
          {
            broadcast: {
              ...state.broadcast,
              status: "termination_pending",
              terminationAttemptId: attemptId ?? null,
              updatedAt: new Date().toISOString(),
            },
          },
          { expectedBroadcast: state.broadcast },
        );
      }
      throw error;
    }
  }

  async getPublisherConfig(broadcastId, attemptId = null) {
    const state = await this.#readState();
    if (
      state.broadcast?.broadcastId !== broadcastId ||
      (attemptId && state.broadcast.attemptId !== attemptId) ||
      !state.broadcast.ingestionAddress ||
      !state.broadcast.streamName
    ) {
      throw new Error(
        "The YouTube publisher configuration is unavailable for this broadcast.",
      );
    }
    return {
      broadcastId,
      streamId: state.broadcast.streamId,
      ingestionAddress: state.broadcast.ingestionAddress,
      streamName: state.broadcast.streamName,
      protocol: state.broadcast.ingestionAddress.startsWith("rtmps://")
        ? "rtmps"
        : "rtmp",
    };
  }

  async #oauthRequest(body) {
    let response;
    try {
      response = await this.fetchImpl(googleTokenEndpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
        signal: AbortSignal.timeout(10_000),
      });
    } catch (error) {
      throw new YouTubeOAuthError(
        "network",
        "Google could not be reached. Check the backend's network connection and try again.",
        {
          operation: "POST /token",
          providerMessage:
            error instanceof Error ? error.message : "Network request failed.",
          cause: error,
        },
      );
    }
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      const code = payload?.error ?? "oauth_failed";
      throw new YouTubeOAuthError(
        code,
        oauthErrorMessage(code),
        {
          operation: "POST /token",
          status: response.status,
          reason: code,
          providerMessage:
            payload?.error_description ?? payload?.error ?? null,
          payload,
        },
      );
    }
    if (
      typeof payload?.access_token !== "string" ||
      typeof payload?.expires_in !== "number"
    ) {
      throw new YouTubeOAuthError(
        "invalid_response",
        "Google returned an invalid token response.",
        {
          operation: "POST /token",
          status: response.status,
          reason: "invalid_response",
          payload,
        },
      );
    }
    return payload;
  }

  async #getAccessToken(state) {
    const tokens = state.tokens;
    if (!tokens?.access_token) {
      throw new YouTubeOAuthError("invalid_token", "YouTube is not authorized.");
    }
    const expiresAt = Date.parse(tokens.expires_at ?? "");
    if (Number.isFinite(expiresAt) && expiresAt > Date.now() + 60_000) {
      return tokens.access_token;
    }
    if (!tokens.refresh_token) {
      throw new YouTubeOAuthError(
        "missing_refresh_token",
        "YouTube reauthorization is required because no refresh token is stored.",
      );
    }
    const body = new URLSearchParams({
      client_id: this.env.GOOGLE_OAUTH_CLIENT_ID,
      client_secret: this.env.GOOGLE_OAUTH_CLIENT_SECRET,
      refresh_token: tokens.refresh_token,
      grant_type: "refresh_token",
    });
    const payload = await this.#oauthRequest(body);
    const nextTokens = {
      ...tokens,
      access_token: payload.access_token,
      expires_at: new Date(
        Date.now() + payload.expires_in * 1000,
      ).toISOString(),
      refresh_token: payload.refresh_token ?? tokens.refresh_token,
    };
    await this.#writeState(
      { ...state, tokens: nextTokens },
      {
        expectedBroadcast: state.broadcast ?? null,
        expectedChannelId: state.account?.channelId ?? null,
      },
    );
    return nextTokens.access_token;
  }

  async #youtubeRequest(accessToken, path, method, body, part) {
    const url = new URL(`${youtubeBaseEndpoint}${path}`);
    const operation =
      `${method} ${url.pathname.replace(/^\/youtube\/v3/, "")}`;
    if (part) {
      url.searchParams.set("part", part);
    }
    let response;
    try {
      response = await this.fetchImpl(url, {
        method,
        headers: {
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/json",
          ...(body ? { "Content-Type": "application/json" } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      throw new YouTubeLiveApiError(
        "youtube_network_error",
        null,
        null,
        {
          operation,
          providerMessage:
            error instanceof Error ? error.message : "Network request failed.",
          cause: error,
        },
      );
    }
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      const reason =
        payload?.error?.errors?.[0]?.reason ??
        payload?.error?.status ??
        "youtube_api_error";
      const broadcastId = url.searchParams.get("id");
      throw new YouTubeLiveApiError(reason, response.status, payload, {
        operation,
        broadcastId: /^[A-Za-z0-9_-]{11}$/.test(broadcastId ?? "")
          ? broadcastId
          : null,
        providerMessage: payload?.error?.message,
      });
    }
    return payload;
  }

  async #getConnectedChannels(accessToken) {
    const channels = [];
    const seenPageTokens = new Set();
    let pageToken = null;
    let pageCount = 0;
    do {
      const path = new URLSearchParams({
        mine: "true",
        maxResults: "50",
      });
      if (pageToken) {
        path.set("pageToken", pageToken);
      }
      const payload = await this.#youtubeRequest(
        accessToken,
        `/channels?${path.toString()}`,
        "GET",
        null,
        "id,snippet",
      );
      for (const item of Array.isArray(payload?.items) ? payload.items : []) {
        const channel = normalizeChannel(item);
        if (channel) {
          channels.push(channel);
        }
      }
      pageToken =
        typeof payload?.nextPageToken === "string"
          ? payload.nextPageToken
          : null;
      pageCount += 1;
      if (pageToken && (seenPageTokens.has(pageToken) || pageCount >= 20)) {
        throw new YouTubeOAuthError(
          "channel_list_incomplete",
          "YouTube returned an incomplete channel list. Try again before selecting a channel.",
        );
      }
      if (pageToken) {
        seenPageTokens.add(pageToken);
      }
    } while (pageToken);
    return channels;
  }

  async #saveTokens(payload, channels) {
    const previous = await this.#readState();
    const priorChannel = channels.find(
      (channel) => channel.id === previous.account?.channelId,
    );
    const channel =
      priorChannel ?? (channels.length === 1 ? channels[0] : null);
    if (
      hasActiveBroadcastReservation(previous.broadcast) &&
      channel?.id !== previous.account?.channelId
    ) {
      throw new YouTubeLiveApiError(
        "broadcast_creation_in_progress",
        409,
        {},
      );
    }
    await this.#writeState({
      ...previous,
      tokens: {
        access_token: payload.access_token,
        refresh_token: payload.refresh_token,
        expires_at: new Date(
          Date.now() + payload.expires_in * 1000,
        ).toISOString(),
        scope: payload.scope ?? oauthScope,
      },
      account: channel
        ? {
            authorizedAt: new Date().toISOString(),
            channelId: channel.id,
            channelTitle: channel.title,
            customUrl: channel.customUrl,
          }
        : {
            authorizedAt: null,
            channelId: null,
            channelTitle: null,
            customUrl: null,
          },
    }, {
      expectedBroadcast: previous.broadcast ?? null,
      expectedChannelId: previous.account?.channelId ?? null,
    });
  }

  async #saveSelectedChannel(
    state,
    channel,
    { allowSameChannelDuringReservation = false } = {},
  ) {
    if (
      hasActiveBroadcastReservation(state.broadcast) &&
      (!allowSameChannelDuringReservation ||
        channel.id !== state.account?.channelId)
    ) {
      throw new YouTubeLiveApiError(
        "broadcast_creation_in_progress",
        409,
        {},
      );
    }
    await this.#writeState({
      ...state,
      account: {
        authorizedAt: new Date().toISOString(),
        channelId: channel.id,
        channelTitle: channel.title,
        customUrl: channel.customUrl,
      },
    }, {
      expectedBroadcast: state.broadcast ?? null,
      expectedChannelId: state.account?.channelId ?? null,
    });
  }

  #publicStatus(
    state,
    channel = null,
    {
      connectionStatus = "not_connected",
      errorCode = null,
      availableChannels = [],
    } = {},
  ) {
    const configuration = this.status;
    const authorizationPresent = Boolean(
      state?.tokens?.refresh_token || state?.tokens?.access_token,
    );
    const connected = connectionStatus === "connected" && Boolean(channel);
    return {
      configured: configuration.configured,
      oauthConfigured: configuration.oauthConfigured,
      encryptionConfigured: configuration.encryptionConfigured,
      storageMode: configuration.storageMode,
      redirectDiagnostics: configuration.redirectDiagnostics,
      deploymentCommit: configuration.deploymentCommit,
      authorizationPresent,
      authorized: connected,
      connected,
      connectionStatus,
      errorCode,
      authorizedAt: connected ? state?.account?.authorizedAt ?? null : null,
      connectedAt: connected ? state?.account?.authorizedAt ?? null : null,
      channel: connected ? channel : null,
      availableChannels,
      broadcast:
        state?.broadcast?.broadcastId
          ? {
              broadcastId: state.broadcast.broadcastId,
              streamId: state.broadcast.streamId,
              status: state.broadcast.status,
              privacyStatus: state.broadcast.privacyStatus,
            }
          : null,
    };
  }

  async #readState() {
    this.#assertStorage();
    if (this.client.isConfigured) {
      const rows = await this.client.request(
        "GET",
        "youtube_oauth_broadcast_accounts",
        {
          query: {
            account_subject: "eq.daavi-youtube",
            select:
              "account_subject,encrypted_access_token,encrypted_refresh_token,token_expires_at,authorized_at,youtube_channel_id,youtube_channel_title,broadcast_id,stream_id,attempt_id,encrypted_ingestion_address,encrypted_stream_name,broadcast_status,privacy_status,scheduled_start_time,updated_at",
            limit: "1",
          },
        },
      );
      if (!Array.isArray(rows) || rows.length === 0) {
        return { account: null, tokens: null, broadcast: null };
      }
      const row = rows[0];
      const tokens =
        row.encrypted_access_token || row.encrypted_refresh_token
          ? {
              access_token: row.encrypted_access_token
                ? this.#decrypt(row.encrypted_access_token)
                : null,
              refresh_token: row.encrypted_refresh_token
                ? this.#decrypt(row.encrypted_refresh_token)
                : null,
              expires_at: row.token_expires_at,
            }
          : null;
      const reservation = decodeBroadcastReservation(row.broadcast_status);
      return {
        account: row.authorized_at
          || row.youtube_channel_id
          || row.youtube_channel_title
          ? {
              authorizedAt: row.authorized_at,
              channelId: row.youtube_channel_id,
              channelTitle: row.youtube_channel_title,
            }
          : null,
        tokens,
        broadcast: row.broadcast_id || row.broadcast_status
          ? {
              broadcastId: row.broadcast_id,
              streamId: row.stream_id,
              attemptId: row.attempt_id ?? null,
              ingestionAddress: row.encrypted_ingestion_address
                ? this.#decrypt(row.encrypted_ingestion_address)
                : null,
              streamName: row.encrypted_stream_name
                ? this.#decrypt(row.encrypted_stream_name)
                : null,
              status: reservation?.phase ?? row.broadcast_status,
              reservation,
              privacyStatus: row.privacy_status,
              scheduledStartTime: row.scheduled_start_time,
              updatedAt: row.updated_at,
            }
          : null,
      };
    }
    try {
      const encrypted = await readFile(this.filePath, "utf8");
      const payload = JSON.parse(encrypted);
      return {
        account: payload.account ?? null,
        tokens: payload.tokens
          ? {
              ...payload.tokens,
              access_token: this.#decrypt(payload.tokens.access_token),
              refresh_token: payload.tokens.refresh_token
                ? this.#decrypt(payload.tokens.refresh_token)
                : null,
            }
          : null,
        broadcast: payload.broadcast
          ? {
              ...payload.broadcast,
              reservation: payload.broadcast.reservation ??
                decodeBroadcastReservation(payload.broadcast.status),
              ingestionAddress: payload.broadcast.ingestionAddress
                ? this.#decrypt(payload.broadcast.ingestionAddress)
                : null,
              streamName: payload.broadcast.streamName
                ? this.#decrypt(payload.broadcast.streamName)
                : null,
            }
          : null,
      };
    } catch (error) {
      if (error?.code === "ENOENT") {
        return { account: null, tokens: null, broadcast: null };
      }
      throw error;
    }
  }

  async #writeState(state, options = {}) {
    this.#assertStorage();
    const includeBroadcast = options.includeBroadcast === true;
    const hasExpectedBroadcast =
      Object.hasOwn(options, "expectedBroadcast") ||
      Object.hasOwn(state, "broadcast");
    const expectedBroadcast = Object.hasOwn(options, "expectedBroadcast")
      ? options.expectedBroadcast
      : state.broadcast;
    const hasExpectedChannel = Object.hasOwn(options, "expectedChannelId");
    const expectedChannelId = options.expectedChannelId ?? null;
    if (this.client.isConfigured) {
      const accountSubject = "daavi-youtube";
      const body = {
        encrypted_access_token: state.tokens?.access_token
          ? this.#encrypt(state.tokens.access_token)
          : null,
        encrypted_refresh_token: state.tokens?.refresh_token
          ? this.#encrypt(state.tokens.refresh_token)
          : null,
        token_expires_at: state.tokens?.expires_at ?? null,
        authorized_at: state.account?.authorizedAt ?? null,
        youtube_channel_id: state.account?.channelId ?? null,
        youtube_channel_title: state.account?.channelTitle ?? null,
      };
      if (includeBroadcast) {
        Object.assign(body, this.#broadcastDatabaseFields(state.broadcast));
      }
      const query = { account_subject: `eq.${accountSubject}` };
      if (hasExpectedChannel) {
        query.youtube_channel_id = expectedChannelId
          ? `eq.${expectedChannelId}`
          : "is.null";
      }
      if (hasExpectedBroadcast) {
        if (!expectedBroadcast) {
          query.broadcast_id = "is.null";
          query.broadcast_status = "is.null";
        } else {
          query.broadcast_id = expectedBroadcast.broadcastId
            ? `eq.${expectedBroadcast.broadcastId}`
            : "is.null";
          const expectedStatus =
            expectedBroadcast.reservation?.marker ?? expectedBroadcast.status;
          query.broadcast_status = expectedStatus
            ? `eq.${expectedStatus}`
            : "is.null";
          if (expectedBroadcast.updatedAt) {
            query.updated_at = `eq.${expectedBroadcast.updatedAt}`;
          }
        }
      }
      const rows = await this.client.request(
        "PATCH",
        "youtube_oauth_broadcast_accounts",
        {
          query,
          prefer: "return=representation",
          body,
        },
      );
      if (!Array.isArray(rows)) {
        throw new YouTubeOAuthError(
          "broadcast_state_write_failed",
          "The saved YouTube account state could not be verified after writing.",
        );
      }
      if (rows.length === 0) {
        const mayInsertInitialAccount =
          hasExpectedBroadcast &&
          expectedBroadcast === null &&
          hasExpectedChannel &&
          expectedChannelId === null &&
          Boolean(state.tokens?.access_token || state.tokens?.refresh_token);
        if (mayInsertInitialAccount) {
          const inserted = await this.client.request(
            "POST",
            "youtube_oauth_broadcast_accounts",
            {
              query: { on_conflict: "account_subject" },
              prefer: "resolution=ignore-duplicates,return=representation",
              body: {
                account_subject: accountSubject,
                ...body,
              },
            },
          );
          if (Array.isArray(inserted) && inserted.length === 1) {
            return;
          }
        }
        throw new YouTubeOAuthError(
          "broadcast_state_changed",
          "The saved YouTube account or broadcast state changed while settings were being updated. Refresh and retry.",
        );
      }
      if (rows.length !== 1) {
        throw new YouTubeOAuthError(
          "broadcast_state_write_failed",
          "The saved YouTube account state could not be verified after writing.",
        );
      }
      return;
    }
    await serializeLocalStateWrite(this.filePath, async () => {
      const current = await this.#readState();
      if (
        hasExpectedBroadcast &&
        !this.#sameStoredBroadcast(
          current.broadcast,
          expectedBroadcast,
        )
      ) {
        throw new YouTubeOAuthError(
          "broadcast_state_changed",
          "The saved broadcast changed while YouTube settings were being updated. Refresh and retry.",
        );
      }
      if (
        hasExpectedChannel &&
        (current.account?.channelId ?? null) !== expectedChannelId
      ) {
        throw new YouTubeOAuthError(
          "broadcast_state_changed",
          "The selected YouTube channel changed while settings were being updated. Refresh and retry.",
        );
      }
      const nextState = {
        ...current,
        ...state,
        broadcast: includeBroadcast
          ? state.broadcast ?? null
          : current.broadcast
            ? {
                ...current.broadcast,
                updatedAt: new Date().toISOString(),
              }
            : null,
      };
      await this.#persistLocalState(nextState);
    });
  }

  async #writeBroadcastState(
    state,
    { expectedBroadcast = undefined, expectedReservationMarker = null } = {},
  ) {
    this.#assertStorage();
    const broadcast = state.broadcast ?? null;
    if (this.client.isConfigured) {
      const query = { account_subject: "eq.daavi-youtube" };
      if (expectedReservationMarker) {
        query.broadcast_status = `eq.${expectedReservationMarker}`;
      } else if (expectedBroadcast === null) {
        query.broadcast_id = "is.null";
        query.broadcast_status = "is.null";
      } else if (expectedBroadcast) {
        query.broadcast_id = expectedBroadcast.broadcastId
          ? `eq.${expectedBroadcast.broadcastId}`
          : "is.null";
        const expectedStatus =
          expectedBroadcast.reservation?.marker ?? expectedBroadcast.status;
        query.broadcast_status = expectedStatus
          ? `eq.${expectedStatus}`
          : "is.null";
        if (expectedBroadcast.updatedAt) {
          query.updated_at = `eq.${expectedBroadcast.updatedAt}`;
        }
      }
      const rows = await this.client.request(
        "PATCH",
        "youtube_oauth_broadcast_accounts",
        {
          query,
          prefer: "return=representation",
          body: this.#broadcastDatabaseFields(broadcast),
        },
      );
      return Array.isArray(rows) && rows.length === 1;
    }

    return serializeLocalStateWrite(this.filePath, async () => {
      const current = await this.#readState();
      if (expectedReservationMarker) {
        if (
          current.broadcast?.reservation?.marker !==
          expectedReservationMarker
        ) {
          return false;
        }
      } else if (expectedBroadcast === null) {
        if (current.broadcast) return false;
      } else if (
        expectedBroadcast &&
        !this.#sameStoredBroadcast(current.broadcast, expectedBroadcast)
      ) {
        return false;
      }
      await this.#persistLocalState({
        ...current,
        broadcast: broadcast
          ? { ...broadcast, updatedAt: new Date().toISOString() }
          : null,
      });
      return true;
    });
  }

  async #claimReusableBroadcastAttempt(broadcast, attemptId) {
    if (this.client.isConfigured) {
      const query = {
        account_subject: "eq.daavi-youtube",
        broadcast_id: `eq.${broadcast.broadcastId}`,
        broadcast_status: `eq.${broadcast.status}`,
        attempt_id: broadcast.attemptId
          ? `eq.${broadcast.attemptId}`
          : "is.null",
      };
      const rows = await this.client.request(
        "PATCH",
        "youtube_oauth_broadcast_accounts",
        {
          query,
          prefer: "return=representation",
          body: { attempt_id: attemptId },
        },
      );
      return Array.isArray(rows) && rows.length === 1;
    }

    return serializeLocalStateWrite(this.filePath, async () => {
      const current = await this.#readState();
      if (
        current.broadcast?.broadcastId !== broadcast.broadcastId ||
        current.broadcast?.status !== broadcast.status ||
        (current.broadcast?.attemptId ?? null) !==
          (broadcast.attemptId ?? null)
      ) {
        return false;
      }
      await this.#persistLocalState({
        ...current,
        broadcast: { ...current.broadcast, attemptId },
      });
      return true;
    });
  }

  async #patchOwnedBroadcastState(expectedReservationMarker, broadcast) {
    const changed = await this.#writeBroadcastState(
      { broadcast },
      { expectedReservationMarker },
    );
    if (!changed) {
      throw new YouTubeOAuthError(
        "broadcast_reservation_lost",
        "This backend no longer owns the broadcast reservation.",
      );
    }
    return true;
  }

  #broadcastDatabaseFields(broadcast) {
    const reservation = broadcast?.reservation;
    return {
      broadcast_id: broadcast?.broadcastId ?? null,
      stream_id: broadcast?.streamId ?? null,
      attempt_id:
        broadcast?.attemptId ?? broadcast?.reservation?.attemptId ?? null,
      encrypted_ingestion_address: broadcast?.ingestionAddress
        ? this.#encrypt(broadcast.ingestionAddress)
        : null,
      encrypted_stream_name: broadcast?.streamName
        ? this.#encrypt(broadcast.streamName)
        : null,
      broadcast_status: reservation
        ? reservation.marker ?? encodeBroadcastReservation(reservation)
        : broadcast?.status ?? null,
      privacy_status: broadcast?.privacyStatus ?? null,
      scheduled_start_time: broadcast?.scheduledStartTime ?? null,
    };
  }

  #sameStoredBroadcast(current, expected) {
    if (!expected) return !current;
    if (!current) return false;
    const currentMarker =
      current.reservation?.marker ?? current.status ?? null;
    const expectedMarker =
      expected.reservation?.marker ?? expected.status ?? null;
    return (current.broadcastId ?? null) === (expected.broadcastId ?? null) &&
      currentMarker === expectedMarker &&
      (!expected.updatedAt || current.updatedAt === expected.updatedAt);
  }

  async #persistLocalState(state) {
    await mkdir(dirname(this.filePath), { recursive: true });
    const safeState = {
      account: state.account ?? null,
      broadcast: state.broadcast
        ? {
            ...state.broadcast,
            ingestionAddress: state.broadcast.ingestionAddress
              ? this.#encrypt(state.broadcast.ingestionAddress)
              : null,
            streamName: state.broadcast.streamName
              ? this.#encrypt(state.broadcast.streamName)
              : null,
          }
        : null,
      tokens: state.tokens
        ? {
            ...state.tokens,
            access_token: this.#encrypt(state.tokens.access_token),
            refresh_token: state.tokens.refresh_token
              ? this.#encrypt(state.tokens.refresh_token)
              : null,
          }
        : null,
    };
    const temporaryPath = `${this.filePath}.${process.pid}.tmp`;
    await writeFile(temporaryPath, JSON.stringify(safeState, null, 2), {
      mode: 0o600,
    });
    await rename(temporaryPath, this.filePath).catch(async () => {
      await writeFile(this.filePath, JSON.stringify(safeState, null, 2), {
        mode: 0o600,
      });
    });
  }

  #assertStorage() {
    if (
      ["production", "staging"].includes(this.env.NODE_ENV) &&
      !this.client.isConfigured
    ) {
      throw new YouTubeOAuthError(
        "persistent_storage_unavailable",
        "Persistent YouTube token storage is unavailable. Configure Supabase before connecting YouTube.",
      );
    }
  }

  #getEncryptionKey() {
    const secret = this.env.YOUTUBE_OAUTH_ENCRYPTION_KEY;
    if (typeof secret !== "string" || secret.length < 32) {
      throw new YouTubeOAuthError(
        "missing_encryption_key",
        "YOUTUBE_OAUTH_ENCRYPTION_KEY must be configured with at least 32 characters.",
      );
    }
    return scryptSync(secret, "premium-collections-youtube-oauth", 32);
  }

  #encrypt(value) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.#getEncryptionKey(), iv);
    const encrypted = Buffer.concat([
      cipher.update(String(value), "utf8"),
      cipher.final(),
    ]);
    const authTag = cipher.getAuthTag();
    return [
      "gcm",
      iv.toString("base64url"),
      authTag.toString("base64url"),
      encrypted.toString("base64url"),
    ].join(".");
  }

  #decrypt(value) {
    const parts = String(value).split(".");
    if (parts.length !== 4 || parts[0] !== "gcm") {
      throw new Error("Stored YouTube OAuth data is invalid.");
    }
    const decipher = createDecipheriv(
      "aes-256-gcm",
      this.#getEncryptionKey(),
      Buffer.from(parts[1], "base64url"),
    );
    decipher.setAuthTag(Buffer.from(parts[2], "base64url"));
    return Buffer.concat([
      decipher.update(Buffer.from(parts[3], "base64url")),
      decipher.final(),
    ]).toString("utf8");
  }
}

export class YouTubeOAuthError extends Error {
  constructor(code, message, diagnostics = {}) {
    super(message);
    this.name = "YouTubeOAuthError";
    this.code = sanitizeDiagnosticText(code, 100) ?? "youtube_oauth_error";
    this.operation = sanitizeDiagnosticText(diagnostics.operation, 100);
    this.status = Number.isInteger(diagnostics.status)
      ? diagnostics.status
      : null;
    this.reason = sanitizeDiagnosticText(diagnostics.reason ?? code, 100);
    this.providerReason = sanitizeDiagnosticText(
      diagnostics.providerReason ?? diagnostics.reason,
      100,
    );
    this.providerMessage = sanitizeDiagnosticText(
      diagnostics.providerMessage,
    );
    this.diagnosticMessage =
      this.providerMessage ?? sanitizeDiagnosticText(message);
    Object.defineProperty(this, "payload", {
      configurable: true,
      enumerable: false,
      value: diagnostics.payload ?? null,
    });
    attachErrorCause(this, diagnostics.cause);
    this.causeName =
      diagnostics.cause instanceof Error
        ? sanitizeDiagnosticText(diagnostics.cause.name, 80)
        : null;
    this.causeMessage = sanitizeDiagnosticText(
      diagnostics.cause?.message,
    );
  }
}

export class YouTubeLiveApiError extends Error {
  constructor(reason, status, payload, diagnostics = {}) {
    const safeReason =
      sanitizeDiagnosticText(reason, 100) ?? "youtube_api_error";
    super(
      safeReason === "youtube_network_error"
        ? "YouTube API request failed."
        : `YouTube Live API returned ${safeReason}.`,
    );
    this.name = "YouTubeLiveApiError";
    this.reason = safeReason;
    this.status = Number.isInteger(status) ? status : null;
    Object.defineProperty(this, "payload", {
      configurable: true,
      enumerable: false,
      value: payload,
    });
    this.operation = sanitizeDiagnosticText(diagnostics.operation, 100);
    this.broadcastId = diagnostics.broadcastId ?? null;
    this.providerMessage = sanitizeDiagnosticText(
      diagnostics.providerMessage,
    );
    this.diagnosticMessage =
      this.providerMessage ?? sanitizeDiagnosticText(this.message);
    attachErrorCause(this, diagnostics.cause);
    this.causeName =
      diagnostics.cause instanceof Error
        ? sanitizeDiagnosticText(diagnostics.cause.name, 80)
        : null;
    this.causeMessage = sanitizeDiagnosticText(
      diagnostics.cause?.message,
    );
  }
}

function diagnoseOAuthRedirectConfiguration(redirectUri, appPublicOrigin, hosted) {
  const callbackPath = "/api/youtube/oauth/callback";
  const publicOriginConfigured =
    typeof appPublicOrigin === "string" && appPublicOrigin.trim().length > 0;
  const redirectUriConfigured =
    typeof redirectUri === "string" && redirectUri.trim().length > 0;
  const failedConditions = new Set();
  let publicOriginUrl = null;
  let redirectUrl = null;

  if (!publicOriginConfigured) {
    failedConditions.add("missing_app_public_origin");
  } else {
    if (appPublicOrigin !== appPublicOrigin.trim()) {
      failedConditions.add("app_public_origin_has_whitespace");
    }
    try {
      publicOriginUrl = new URL(appPublicOrigin.trim());
    } catch {
      failedConditions.add("app_public_origin_is_not_a_url");
    }
  }

  if (!redirectUriConfigured) {
    failedConditions.add("missing_google_oauth_redirect_uri");
  } else {
    if (redirectUri !== redirectUri.trim()) {
      failedConditions.add("google_oauth_redirect_uri_has_whitespace");
    }
    try {
      redirectUrl = new URL(redirectUri.trim());
    } catch {
      failedConditions.add("google_oauth_redirect_uri_is_not_a_url");
    }
  }

  const originMatches = Boolean(
    publicOriginUrl &&
      redirectUrl &&
      publicOriginUrl.origin === redirectUrl.origin,
  );
  const callbackPathMatches = Boolean(
    redirectUrl && redirectUrl.pathname === callbackPath,
  );
  if (
    publicOriginUrl &&
    (
      publicOriginUrl.username ||
      publicOriginUrl.password ||
      publicOriginUrl.pathname !== "/" ||
      publicOriginUrl.search ||
      publicOriginUrl.hash ||
      (hosted && (publicOriginUrl.protocol !== "https:" || publicOriginUrl.port)) ||
      (!hosted &&
        publicOriginUrl.protocol !== "https:" &&
        !(
          publicOriginUrl.protocol === "http:" &&
          ["localhost", "127.0.0.1"].includes(publicOriginUrl.hostname)
        ))
    )
  ) {
    failedConditions.add("app_public_origin_is_invalid");
  }

  if (redirectUrl) {
    const redirectHasExtraComponents = Boolean(
      redirectUrl.search ||
        redirectUrl.hash ||
        redirectUrl.username ||
        redirectUrl.password,
    );
    const redirectProtocolAllowed =
      redirectUrl.protocol === "https:" ||
      (!hosted &&
        redirectUrl.protocol === "http:" &&
        ["localhost", "127.0.0.1"].includes(redirectUrl.hostname));
    if (!callbackPathMatches) {
      failedConditions.add("callback_path_mismatch");
    }
    if (redirectHasExtraComponents) {
      failedConditions.add("redirect_uri_has_extra_components");
    }
    if (!redirectProtocolAllowed) {
      failedConditions.add("redirect_uri_scheme_is_invalid");
    }
    if (redirectUrl.href !== redirectUri) {
      failedConditions.add("redirect_uri_is_not_canonical");
    }
  }

  if (publicOriginUrl && redirectUrl && !originMatches) {
    failedConditions.add("origin_mismatch");
  }

  const publicOriginIsCanonical = Boolean(
    publicOriginUrl &&
      (appPublicOrigin === publicOriginUrl.origin ||
        appPublicOrigin === `${publicOriginUrl.origin}/`),
  );
  if (publicOriginUrl && !publicOriginIsCanonical) {
    failedConditions.add("app_public_origin_is_not_canonical");
  }

  const productionConfigurationValid = Boolean(
    publicOriginConfigured &&
      redirectUriConfigured &&
      publicOriginUrl &&
      redirectUrl &&
      publicOriginUrl.protocol === "https:" &&
      publicOriginUrl.port === "" &&
      publicOriginUrl.pathname === "/" &&
      !publicOriginUrl.search &&
      !publicOriginUrl.hash &&
      !publicOriginUrl.username &&
      !publicOriginUrl.password &&
      redirectUrl.protocol === "https:" &&
      redirectUrl.pathname === callbackPath &&
      !redirectUrl.search &&
      !redirectUrl.hash &&
      !redirectUrl.username &&
      !redirectUrl.password &&
      redirectUrl.href === redirectUri &&
      publicOriginIsCanonical &&
      originMatches &&
      appPublicOrigin === appPublicOrigin.trim() &&
      redirectUri === redirectUri.trim(),
  );
  const productionFailedConditions = new Set(failedConditions);
  if (
    publicOriginUrl &&
    (publicOriginUrl.protocol !== "https:" ||
      publicOriginUrl.port !== "" ||
      publicOriginUrl.pathname !== "/" ||
      publicOriginUrl.search ||
      publicOriginUrl.hash ||
      publicOriginUrl.username ||
      publicOriginUrl.password)
  ) {
    productionFailedConditions.add("app_public_origin_is_invalid_for_production");
  }
  if (redirectUrl && redirectUrl.protocol !== "https:") {
    productionFailedConditions.add("redirect_uri_must_use_https_in_production");
  }
  const configurationValid = hosted
    ? productionConfigurationValid
    : Boolean(
        redirectUriConfigured &&
          redirectUrl &&
          callbackPathMatches &&
          !redirectUrl.search &&
          !redirectUrl.hash &&
          !redirectUrl.username &&
          !redirectUrl.password &&
          (redirectUrl.protocol === "https:" ||
            (redirectUrl.protocol === "http:" &&
              ["localhost", "127.0.0.1"].includes(redirectUrl.hostname))) &&
          (!publicOriginConfigured ||
            (publicOriginUrl &&
              publicOriginIsCanonical &&
              originMatches &&
              !publicOriginUrl.username &&
              !publicOriginUrl.password &&
              publicOriginUrl.pathname === "/" &&
              !publicOriginUrl.search &&
              !publicOriginUrl.hash &&
              (publicOriginUrl.protocol === "https:" ||
                (publicOriginUrl.protocol === "http:" &&
                  ["localhost", "127.0.0.1"].includes(
                    publicOriginUrl.hostname,
                  ))))) &&
          redirectUrl.href === redirectUri &&
          (!publicOriginConfigured ||
            appPublicOrigin === appPublicOrigin.trim()) &&
          redirectUri === redirectUri.trim(),
      );

  if (publicOriginConfigured && publicOriginUrl === null) {
    failedConditions.add("app_public_origin_is_invalid");
  }
  if (redirectUriConfigured && redirectUrl === null) {
    failedConditions.add("google_oauth_redirect_uri_is_invalid");
  }

  return {
    publicOriginConfigured,
    redirectUriConfigured,
    originMatches,
    callbackPathMatches,
    productionConfigurationValid,
    configurationValid,
    failedConditions: configurationValid ? [] : [...failedConditions],
    productionFailedConditions: productionConfigurationValid
      ? []
      : [...productionFailedConditions],
  };
}

function configurationMessage(code) {
  switch (code) {
    case "missing_google_oauth_configuration":
      return "Google OAuth client ID, client secret, or redirect URI is not configured on the backend.";
    case "invalid_google_oauth_redirect_uri":
      return "The OAuth redirect URI must be the exact backend callback URL on the configured public application origin.";
    case "missing_encryption_key":
      return "YOUTUBE_OAUTH_ENCRYPTION_KEY must be configured with at least 32 characters.";
    case "persistent_storage_unavailable":
      return "Persistent Supabase storage is required for YouTube credentials in hosted environments.";
    default:
      return "YouTube authorization is not configured.";
  }
}

function oauthErrorMessage(code) {
  switch (code) {
    case "access_denied":
      return "Google authorization was denied or cancelled.";
    case "invalid_grant":
      return "Google rejected the authorization code. Start again and verify the configured redirect URI.";
    case "invalid_client":
      return "Google rejected the OAuth client configuration. Check the client ID and secret in the backend environment.";
    case "redirect_uri_mismatch":
      return "Google rejected the redirect URI. It must exactly match the URI registered in Google Cloud Console.";
    default:
      return "Google could not complete authorization. Review the OAuth client and consent-screen configuration, then try again.";
  }
}

function normalizeChannel(channel) {
  if (
    typeof channel?.id !== "string" ||
    typeof channel?.snippet?.title !== "string"
  ) {
    return null;
  }
  return {
    id: channel.id,
    title: channel.snippet.title,
    customUrl:
      typeof channel.snippet.customUrl === "string"
        ? channel.snippet.customUrl
        : null,
  };
}

function sameChannelMetadata(account, channel) {
  return (
    account?.channelId === channel.id &&
    account?.channelTitle === channel.title
  );
}

function classifyConnectionError(error) {
  if (error instanceof SupabaseRestError) {
    return {
      connectionStatus: "error",
      errorCode: "supabase_persistence_failed",
    };
  }
  if (error instanceof YouTubeOAuthError) {
    if (
      ["invalid_grant", "invalid_token", "missing_refresh_token"].includes(
        error.code,
      )
    ) {
      return {
        connectionStatus: "reauthorization_required",
        errorCode:
          error.code === "missing_refresh_token"
            ? "missing_refresh_token"
            : "authorization_expired_or_revoked",
      };
    }
    return {
      connectionStatus:
        [
          "persistent_storage_unavailable",
          "missing_encryption_key",
          "missing_google_oauth_configuration",
          "invalid_google_oauth_redirect_uri",
        ].includes(error.code)
          ? "configuration_error"
          : "error",
      errorCode: error.code,
    };
  }
  if (error instanceof YouTubeLiveApiError) {
    const reason = String(error.reason).toLowerCase();
    if (
      ["accessnotconfigured", "service_disabled", "servicedisabled"].includes(
        reason,
      )
    ) {
      return {
        connectionStatus: "error",
        errorCode: "youtube_data_api_disabled",
      };
    }
    if (
      ["insufficientpermissions", "forbidden", "insufficient_scope"].includes(
        reason,
      )
    ) {
      return {
        connectionStatus: "reauthorization_required",
        errorCode: "insufficient_youtube_permissions",
      };
    }
    if (
      error.status === 401 ||
      ["autherror", "invalidcredentials"].includes(reason)
    ) {
      return {
        connectionStatus: "reauthorization_required",
        errorCode: "authorization_expired_or_revoked",
      };
    }
    if (
      error.status === 429 ||
      [
        "quotaexceeded",
        "dailylimitexceeded",
        "userratelimitexceeded",
        "ratelimitexceeded",
      ].includes(reason)
    ) {
      return {
        connectionStatus: "error",
        errorCode: "youtube_quota_exceeded",
      };
    }
    return {
      connectionStatus: "error",
      errorCode: "youtube_service_error",
    };
  }
  return {
    connectionStatus: "error",
    errorCode: "connection_check_failed",
  };
}
