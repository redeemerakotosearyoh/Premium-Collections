import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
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
    const token = state.tokens?.refresh_token ?? state.tokens?.access_token;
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
    await this.#writeState({ account: null, tokens: null, broadcast: null });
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
          await this.#saveSelectedChannel(currentState, selectedChannel);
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
        await this.#saveSelectedChannel(currentState, channels[0]);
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
    if (!state.broadcast) {
      return null;
    }
    return {
      broadcastId: state.broadcast.broadcastId,
      status: state.broadcast.status,
    };
  }

  async createBroadcast({
    title,
    scheduledStartTime,
  }) {
    if (!this.status.configured) {
      throw new YouTubeOAuthError(
        this.status.configurationError,
        configurationMessage(this.status.configurationError),
      );
    }
    const state = await this.#readState();
    const accessToken = await this.#getAccessToken(state);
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
      state.broadcast &&
      ["testing", "live"].includes(state.broadcast.status)
    ) {
      throw new YouTubeLiveApiError(
        "active_broadcast_already_exists",
        409,
        {
          broadcastId: state.broadcast.broadcastId,
        },
      );
    }

    if (state.broadcast?.status === "created") {
      throw new YouTubeLiveApiError(
        "broadcast_already_created",
        409,
        {
          broadcastId: state.broadcast.broadcastId,
        },
      );
    }

    let streamId = null;
    let broadcastId = null;

    try {
      const streamPayload = await this.#youtubeRequest(
        accessToken,
        "/liveStreams",
        "POST",
        {
          snippet: {
            title: `${title} - ingest`,
          },
          cdn: {
            frameRate: "30fps",
            ingestionType: "rtmp",
            resolution: "720p",
          },
          contentDetails: {
            isReusable: false,
          },
        },
        "cdn,contentDetails,snippet,status",
      );

      streamId = streamPayload?.id;
      if (streamPayload?.snippet?.channelId !== channel.id) {
        throw new YouTubeOAuthError(
          "selected_channel_mismatch",
          "YouTube did not create the live stream on the selected channel. No broadcast was started; verify the Google account's channel access and reconnect.",
        );
      }
      const ingestion = streamPayload?.cdn?.ingestionInfo;
      const ingestionAddress =
        typeof ingestion?.rtmpsIngestionAddress === "string"
          ? ingestion.rtmpsIngestionAddress
          : ingestion?.ingestionAddress;
      if (
        !streamId ||
        typeof ingestionAddress !== "string" ||
        typeof ingestion?.streamName !== "string" ||
        !ingestion.streamName
      ) {
        throw new Error("YouTube returned an incomplete live stream.");
      }

      const broadcastPayload = await this.#youtubeRequest(
        accessToken,
        "/liveBroadcasts",
        "POST",
        {
          snippet: {
            title,
            scheduledStartTime:
              scheduledStartTime ?? new Date().toISOString(),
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

      broadcastId = broadcastPayload?.id;
      if (!broadcastId) {
        throw new Error("YouTube did not return a broadcast ID.");
      }
      if (broadcastPayload?.snippet?.channelId !== channel.id) {
        throw new YouTubeOAuthError(
          "selected_channel_mismatch",
          "YouTube returned a broadcast for a different channel. It will not be published; verify the Google account's channel access.",
        );
      }

      await this.#youtubeRequest(
        accessToken,
        `/liveBroadcasts/bind?id=${encodeURIComponent(broadcastId)}&streamId=${encodeURIComponent(streamId)}&part=id,status,contentDetails,snippet`,
        "POST",
        null,
      );

      const broadcast = {
        broadcastId,
        streamId,
        ingestionAddress,
        streamName: ingestion.streamName,
        privacyStatus: "unlisted",
        status: "created",
        scheduledStartTime:
          scheduledStartTime ?? new Date().toISOString(),
        createdAt: new Date().toISOString(),
      };
      await this.#writeState({
        ...state,
        broadcast,
      });

      return {
        broadcastId,
        streamId,
        videoId: broadcastId,
        privacyStatus: "unlisted",
        status: "created",
        scheduledStartTime: broadcast.scheduledStartTime,
        ingestionAddressConfigured: true,
        streamKeyConfigured: true,
      };
    } catch (error) {
      if (broadcastId) {
        await this.#youtubeRequest(
          accessToken,
          `/liveBroadcasts/transition?broadcastStatus=complete&id=${encodeURIComponent(broadcastId)}&part=id,status,contentDetails,snippet`,
          "POST",
          null,
        ).catch(() => null);
      } else if (streamId) {
        await this.#youtubeRequest(
          accessToken,
          `/liveStreams?id=${encodeURIComponent(streamId)}`,
          "DELETE",
          null,
        ).catch(() => null);
      }
      throw error;
    }
  }

  async transitionBroadcast(broadcastId, status) {
    if (!["testing", "live", "complete"].includes(status)) {
      throw new Error("The YouTube broadcast transition is invalid.");
    }
    const state = await this.#readState();
    if (state.broadcast?.broadcastId !== broadcastId) {
      throw new Error("The YouTube broadcast is no longer the current broadcast.");
    }
    const accessToken = await this.#getAccessToken(state);

    if (status === "testing" || status === "live") {
      await this.waitForStreamActive(
        state.broadcast.streamId,
        {
          timeoutMs: 60_000,
          pollIntervalMs: 2_000,
        },
      );
    }

    const payload = await this.#youtubeRequest(
      accessToken,
      `/liveBroadcasts/transition?broadcastStatus=${encodeURIComponent(status)}&id=${encodeURIComponent(broadcastId)}&part=id,status,contentDetails,snippet`,
      "POST",
      null,
    );
    await this.#writeState({
      ...state,
      broadcast: {
        ...state.broadcast,
        status,
        updatedAt: new Date().toISOString(),
      },
    });
    return {
      broadcastId,
      status: payload?.status?.lifeCycleStatus ?? status,
      videoId: broadcastId,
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

  async endBroadcast(broadcastId) {
    return this.transitionBroadcast(broadcastId, "complete");
  }

  async getPublisherConfig(broadcastId) {
    const state = await this.#readState();
    if (
      state.broadcast?.broadcastId !== broadcastId ||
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
      );
    }
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      const code = payload?.error ?? "oauth_failed";
      throw new YouTubeOAuthError(
        code,
        oauthErrorMessage(code),
      );
    }
    if (
      typeof payload?.access_token !== "string" ||
      typeof payload?.expires_in !== "number"
    ) {
      throw new YouTubeOAuthError(
        "invalid_response",
        "Google returned an invalid token response.",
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
    await this.#writeState({ ...state, tokens: nextTokens });
    return nextTokens.access_token;
  }

  async #youtubeRequest(accessToken, path, method, body, part) {
    const url = new URL(`${youtubeBaseEndpoint}${path}`);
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
      throw new Error(
        error instanceof Error
          ? `YouTube API request failed: ${error.message}`
          : "YouTube API request failed.",
      );
    }
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      const reason =
        payload?.error?.errors?.[0]?.reason ??
        payload?.error?.status ??
        "youtube_api_error";
      throw new YouTubeLiveApiError(reason, response.status, payload);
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
    });
  }

  async #saveSelectedChannel(state, channel) {
    await this.#writeState({
      ...state,
      account: {
        authorizedAt: new Date().toISOString(),
        channelId: channel.id,
        channelTitle: channel.title,
        customUrl: channel.customUrl,
      },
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
        state?.broadcast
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
              "account_subject,encrypted_access_token,encrypted_refresh_token,token_expires_at,authorized_at,youtube_channel_id,youtube_channel_title,broadcast_id,stream_id,encrypted_ingestion_address,encrypted_stream_name,broadcast_status,privacy_status,scheduled_start_time",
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
        broadcast: row.broadcast_id
          ? {
              broadcastId: row.broadcast_id,
              streamId: row.stream_id,
              ingestionAddress: row.encrypted_ingestion_address
                ? this.#decrypt(row.encrypted_ingestion_address)
                : null,
              streamName: row.encrypted_stream_name
                ? this.#decrypt(row.encrypted_stream_name)
                : null,
              status: row.broadcast_status,
              privacyStatus: row.privacy_status,
              scheduledStartTime: row.scheduled_start_time,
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

  async #writeState(state) {
    this.#assertStorage();
    if (this.client.isConfigured) {
      const accountSubject = "daavi-youtube";
      await this.client.request(
        "POST",
        "youtube_oauth_broadcast_accounts",
        {
          query: { on_conflict: "account_subject" },
          prefer: "resolution=merge-duplicates,return=minimal",
          body: {
            account_subject: accountSubject,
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
            broadcast_id: state.broadcast?.broadcastId ?? null,
            stream_id: state.broadcast?.streamId ?? null,
            encrypted_ingestion_address:
              state.broadcast?.ingestionAddress
                ? this.#encrypt(state.broadcast.ingestionAddress)
                : null,
            encrypted_stream_name: state.broadcast?.streamName
              ? this.#encrypt(state.broadcast.streamName)
              : null,
            broadcast_status: state.broadcast?.status ?? null,
            privacy_status: state.broadcast?.privacyStatus ?? null,
            scheduled_start_time:
              state.broadcast?.scheduledStartTime ?? null,
          },
        },
      );
      return;
    }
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
  constructor(code, message) {
    super(message);
    this.name = "YouTubeOAuthError";
    this.code = code;
  }
}

export class YouTubeLiveApiError extends Error {
  constructor(reason, status, payload) {
    super(`YouTube Live API returned ${reason}.`);
    this.name = "YouTubeLiveApiError";
    this.reason = reason;
    this.status = status;
    this.payload = payload;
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
