import { Capacitor } from "@capacitor/core";
import {
  isNativePublisherAvailable,
  nativePublisher,
  type NativeSkinBeautySettings,
  type NativePublishingStatus,
} from "./nativePublisher";

type StreamAppearance = {
  saturation: number;
  clarity: number;
};

export type YouTubePublisherReadiness = {
  ready: boolean;
  connectionStatus: string;
  channelTitle: string | null;
  errorCode: string | null;
  message: string;
};

const videoIdPattern = /^[A-Za-z0-9_-]{11}$/;
const broadcastIdPattern = /^[A-Za-z0-9_-]{11}$/;
const attemptIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function getYouTubePublisherReadiness(
  authToken: string | null,
  appOrigin = getNativeAppOrigin(),
): Promise<YouTubePublisherReadiness> {
  if (!authToken) {
    throw new Error("Your dashboard session is missing. Sign in again.");
  }
  const payload = await requestJson(
    `${appOrigin}/api/youtube/live/publisher-readiness`,
    {
      method: "GET",
      headers: { Authorization: `Bearer ${authToken}` },
    },
  );
  const connectionStatus =
    typeof payload.connectionStatus === "string"
      ? payload.connectionStatus
      : "error";
  const channelTitle =
    isRecord(payload.channel) && typeof payload.channel.title === "string"
      ? payload.channel.title.trim() || null
      : null;
  const errorCode =
    typeof payload.errorCode === "string" ? payload.errorCode : null;
  const ready =
    payload.ready === true &&
    connectionStatus === "connected" &&
    channelTitle !== null;

  return {
    ready,
    connectionStatus,
    channelTitle: ready ? channelTitle : null,
    errorCode,
    message: getPublisherReadinessMessage(
      connectionStatus,
      channelTitle,
      errorCode,
    ),
  };
}

export async function startNativeLiveBroadcast(
  authToken: string | null,
  appearance: StreamAppearance,
  skinBeauty: NativeSkinBeautySettings,
  onStatus: (status: NativePublishingStatus) => void,
): Promise<{ attemptId: string; broadcastId: string; videoId: string }> {
  if (!isNativePublisherAvailable()) {
    throw new Error("Live broadcasting requires the Premium Collections Android app.");
  }
  if (!authToken) {
    throw new Error("Your dashboard session is missing. Sign in again.");
  }
  const appOrigin = getNativeAppOrigin();
  const readiness = await getYouTubePublisherReadiness(authToken, appOrigin);
  if (!readiness.ready) {
    throw new Error(readiness.message);
  }
  await nativePublisher.requestPublishingPermissions();

  let attemptId = createAttemptId();
  let broadcastId: string | null = null;
  let subscription: {
    ready: Promise<void>;
    remove(): Promise<void>;
  } | null = null;
  try {
    const created = await requestJson(
      `${appOrigin}/api/youtube/live/broadcast`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${authToken}`,
          "Content-Type": "application/json",
          "X-Premium-Collections-Attempt-ID": attemptId,
        },
        body: JSON.stringify({
          title: "Premium Collections Live Shopping",
        }),
      },
    );
    if (
      typeof created.broadcastId !== "string" ||
      !broadcastIdPattern.test(created.broadcastId) ||
      typeof created.videoId !== "string" ||
      !videoIdPattern.test(created.videoId) ||
      typeof created.attemptId !== "string" ||
      !attemptIdPattern.test(created.attemptId)
    ) {
      throw new Error("YouTube returned an invalid broadcast identifier.");
    }
    attemptId = created.attemptId;
    broadcastId = created.broadcastId;

    subscription = await watchNativePublishing(onStatus);
    await nativePublisher.startPublishing({
      broadcastId,
      authToken,
      attemptId,
      saturation: appearance.saturation,
      clarity: appearance.clarity,
      skinSmoothing: skinBeauty.smoothing,
      blemishReduction: skinBeauty.blemishReduction,
    });
    await subscription.ready;

    await requestJson(
      `${appOrigin}/api/youtube/live/broadcast/transition`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${authToken}`,
          "Content-Type": "application/json",
          "X-Premium-Collections-Attempt-ID": attemptId,
        },
        body: JSON.stringify({ broadcastId, status: "live" }),
      },
    );
    return { attemptId, broadcastId, videoId: created.videoId };
  } catch (error) {
    if (broadcastId) {
      try {
        await stopAndEndNativeLiveBroadcast(
          authToken,
          broadcastId,
          attemptId,
        );
      } catch (cleanupError) {
        throw new Error(
          `${getErrorMessage(error)} Broadcast cleanup could not be confirmed: ${getErrorMessage(cleanupError)}`,
          { cause: cleanupError },
        );
      }
    }
    throw error;
  } finally {
    if (subscription) await subscription.remove();
  }
}

export async function stopNativePublishing(
  broadcastId: string | null = null,
): Promise<void> {
  if (!isNativePublisherAvailable()) return;
  await nativePublisher.stopPublishing(
    broadcastId ? { broadcastId } : undefined,
  );
}

export async function stopAndEndNativeLiveBroadcast(
  authToken: string | null,
  broadcastId: string,
  attemptId: string,
): Promise<void> {
  if (!isNativePublisherAvailable()) {
    throw new Error("Native publishing is unavailable on this device.");
  }
  if (!authToken) {
    throw new Error("Your dashboard session is missing. Sign in again.");
  }
  if (!broadcastIdPattern.test(broadcastId) || !attemptIdPattern.test(attemptId)) {
    throw new Error("The broadcast cleanup identity is invalid.");
  }

  await nativePublisher.stopPublishing({ broadcastId });
  const ended = await requestJson(
    `${getNativeAppOrigin()}/api/youtube/live/broadcast/end`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${authToken}`,
        "Content-Type": "application/json",
        "X-Premium-Collections-Attempt-ID": attemptId,
      },
      body: JSON.stringify({ broadcastId }),
    },
  );
  if (
    ended.broadcastId !== broadcastId ||
    (ended.status !== "complete" && ended.status !== "revoked")
  ) {
    throw new Error(
      "YouTube did not confirm termination of the failed broadcast attempt.",
    );
  }
}

async function watchNativePublishing(
  onStatus: (status: NativePublishingStatus) => void,
): Promise<{ ready: Promise<void>; remove(): Promise<void> }> {
  let settled = false;
  let resolveReady!: () => void;
  let rejectReady!: (error: Error) => void;
  const ready = new Promise<void>((resolve, reject) => {
    resolveReady = resolve;
    rejectReady = reject;
  });
  void ready.catch(() => undefined);
  let timeout: number | null = null;
  const finish = (error?: Error) => {
    if (settled) return;
    settled = true;
    if (timeout !== null) window.clearTimeout(timeout);
    if (error) rejectReady(error);
    else resolveReady();
  };
  const handleStatus = (status: NativePublishingStatus) => {
    onStatus(status);
    if (status.status === "publishing") {
      finish();
    } else if (status.status === "failed") {
      finish(new Error(status.message || "Native publishing failed."));
    }
  };

  const registered = await nativePublisher.addListener(
    "publishingStatus",
    handleStatus,
  );
  timeout = window.setTimeout(() => {
    finish(new Error("Native publishing did not connect to YouTube in time."));
  }, 90_000);
  try {
    const current = await nativePublisher.getStatus();
    onStatus(current);
    if (current.status === "publishing") finish();
  } catch (error) {
    finish(
      error instanceof Error
        ? error
        : new Error("Native publisher status could not be read."),
    );
  }
  return {
    ready,
    async remove() {
      if (!settled) {
        settled = true;
        if (timeout !== null) window.clearTimeout(timeout);
      }
      await registered.remove();
    },
  };
}

async function requestJson(
  url: string,
  init: RequestInit,
): Promise<Record<string, unknown>> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, cache: "no-store" });
  } catch (error) {
    throw new Error("The live publishing service could not be reached.", {
      cause: error,
    });
  }
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    throw new Error(readApiError(payload, response.status));
  }
  if (!isRecord(payload)) {
    throw new Error("The live publishing service returned an invalid response.");
  }
  return payload;
}

function getNativeAppOrigin(): string {
  const origin = window.location.origin;
  const parsed = new URL(origin);
  if (
    Capacitor.isNativePlatform() &&
    (parsed.protocol !== "https:" ||
      ["localhost", "127.0.0.1", "::1"].includes(parsed.hostname))
  ) {
    throw new Error(
      "Configure CAPACITOR_SERVER_URL to the deployed HTTPS application origin before using Android publishing.",
    );
  }
  return parsed.origin;
}

function readApiError(payload: unknown, status: number): string {
  if (
    isRecord(payload) &&
    typeof payload.error === "string" &&
    payload.error.trim()
  ) {
    return payload.error;
  }
  return `The live publishing service returned status ${status}.`;
}

function getPublisherReadinessMessage(
  connectionStatus: string,
  channelTitle: string | null,
  errorCode: string | null,
): string {
  if (connectionStatus === "connected" && channelTitle) {
    return `YouTube is connected to ${channelTitle}.`;
  }
  if (connectionStatus === "not_connected") {
    return "The designated YouTube channel is not connected. Ask the Developer to connect it in Developer App Management.";
  }
  if (connectionStatus === "channel_selection_required") {
    return "The Developer must select the designated YouTube channel before publishing.";
  }
  if (errorCode === "no_eligible_channel") {
    return "No eligible YouTube channel was found. Ask the Developer to connect the Google account that manages the designated channel.";
  }
  if (errorCode === "missing_google_oauth_configuration") {
    return "Backend Google OAuth configuration is incomplete. Check APP_PUBLIC_ORIGIN, GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET, and GOOGLE_OAUTH_REDIRECT_URI in the server environment.";
  }
  if (errorCode === "invalid_google_oauth_redirect_uri") {
    return "The backend Google OAuth callback does not match the application origin. Check APP_PUBLIC_ORIGIN and GOOGLE_OAUTH_REDIRECT_URI.";
  }
  if (errorCode === "missing_encryption_key") {
    return "Secure YouTube token storage is not configured. Check YOUTUBE_OAUTH_ENCRYPTION_KEY in the server environment.";
  }
  if (errorCode === "persistent_storage_unavailable") {
    return "Secure persistent YouTube storage is not configured. Check SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the server environment.";
  }
  if (errorCode === "insufficient_youtube_permissions") {
    return "The Developer must reconnect YouTube and grant the requested permissions.";
  }
  if (
    errorCode === "authorization_expired_or_revoked" ||
    errorCode === "missing_refresh_token"
  ) {
    return "The Developer's YouTube authorization has expired or was revoked. Ask them to reconnect it in Developer App Management.";
  }
  if (connectionStatus === "reauthorization_required") {
    return "The Developer's YouTube authorization needs attention. Ask them to reconnect it in Developer App Management.";
  }
  if (connectionStatus === "configuration_error") {
    return "YouTube publishing is not configured on the backend. Ask the Developer to complete the server setup.";
  }
  if (errorCode === "youtube_data_api_disabled") {
    return "YouTube Data API v3 is disabled. Ask the Developer to enable it in the configured Google Cloud project.";
  }
  if (errorCode === "youtube_quota_exceeded") {
    return "YouTube's API quota is temporarily exhausted. Ask the Developer to check quota and retry later.";
  }
  if (errorCode === "supabase_persistence_failed") {
    return "The YouTube connection could not be read from secure storage. Ask the Developer to check the backend database.";
  }
  if (errorCode === "publisher_readiness_unavailable") {
    return "YouTube publishing readiness could not be checked. Try again or contact the Developer.";
  }
  return "The designated YouTube channel could not be verified. Ask the Developer to check its connection.";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "The broadcast could not start.";
}

function createAttemptId(): string {
  const cryptography = globalThis.crypto;
  if (typeof cryptography?.randomUUID === "function") {
    return cryptography.randomUUID();
  }
  if (typeof cryptography?.getRandomValues !== "function") {
    throw new Error("Secure attempt identification is unavailable on this device.");
  }
  const bytes = cryptography.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hexadecimal = [...bytes].map((byte) => byte.toString(16).padStart(2, "0"));
  return [
    hexadecimal.slice(0, 4).join(""),
    hexadecimal.slice(4, 6).join(""),
    hexadecimal.slice(6, 8).join(""),
    hexadecimal.slice(8, 10).join(""),
    hexadecimal.slice(10, 16).join(""),
  ].join("-");
}
