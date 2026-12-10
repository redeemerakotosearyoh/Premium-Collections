import { useCallback, useEffect, useState } from "react";
import { normalizeUserFacingError } from "../../../shared/userFacingError.js";

type PushStatus =
  | "checking"
  | "prompt"
  | "dismissed"
  | "disabled"
  | "denied"
  | "subscribed"
  | "working"
  | "unsupported"
  | "error";

type PushSubscriptionPayload = {
  endpoint: string;
  expirationTime: number | null;
  keys: {
    p256dh: string;
    auth: string;
  };
};

const consentStorageKey = "daavis-live:push-consent:v1";

export function usePushNotifications() {
  const [status, setStatus] = useState<PushStatus>("checking");
  const [errorMessage, setErrorMessage] = useState("");

  const refreshStatus = useCallback(async () => {
    if (
      typeof Notification === "undefined" ||
      !("serviceWorker" in navigator) ||
      !("PushManager" in window) ||
      !window.isSecureContext
    ) {
      setStatus("unsupported");
      return;
    }

    if (Notification.permission === "denied") {
      setStatus("denied");
      return;
    }

    try {
      const registration = await navigator.serviceWorker.getRegistration();
      if (!registration) {
        setStatus("unsupported");
        return;
      }

      const subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        if (!(await isSubscriptionRegistered(subscription.endpoint))) {
          await saveSubscription(toSubscriptionPayload(subscription));
        }
        setStatus("subscribed");
        return;
      }

      const consent = window.localStorage.getItem(consentStorageKey);
      setStatus(
        consent === "dismissed"
          ? "prompt"
          : consent === "disabled"
            ? "prompt"
            : "prompt",
      );
    } catch (error) {
      setStatus("error");
      setErrorMessage(getErrorMessage(error));
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void refreshStatus();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [refreshStatus]);

  const enable = useCallback(async () => {
    if (
      typeof Notification === "undefined" ||
      !("serviceWorker" in navigator) ||
      !("PushManager" in window) ||
      !window.isSecureContext
    ) {
      setStatus("unsupported");
      return;
    }

    setStatus("working");
    setErrorMessage("");
    try {
      const permission = await Notification.requestPermission();
      if (permission === "denied") {
        setStatus("denied");
        return;
      }
      if (permission !== "granted") {
        window.localStorage.setItem(consentStorageKey, "dismissed");
        setStatus("dismissed");
        return;
      }

      const publicKeyResponse = await fetch("/api/push/public-key", {
        cache: "no-store",
        signal: AbortSignal.timeout(8_000),
      });
      const publicKeyPayload = await readJsonResponse(publicKeyResponse);
      if (
        typeof publicKeyPayload.publicKey !== "string" ||
        !publicKeyPayload.publicKey
      ) {
        throw new Error("Push notifications are not configured on the server.");
      }

      const registration = await navigator.serviceWorker.getRegistration();
      if (!registration) {
        throw new Error("The app service worker is not ready yet.");
      }

      const existingSubscription =
        await registration.pushManager.getSubscription();
      const subscription =
        existingSubscription ??
        (await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: decodeVapidPublicKey(
            publicKeyPayload.publicKey,
          ),
        }));

      await saveSubscription(toSubscriptionPayload(subscription));
      window.localStorage.removeItem(consentStorageKey);
      setStatus("subscribed");
    } catch (error) {
      setStatus("error");
      setErrorMessage(getErrorMessage(error));
    }
  }, []);

  const dismiss = useCallback(() => {
    try {
      window.localStorage.removeItem(consentStorageKey);
      setStatus("prompt");
      setErrorMessage("");
    } catch (error) {
      setStatus("error");
      setErrorMessage(getErrorMessage(error));
    }
  }, []);

  const disable = useCallback(async () => {
    setStatus("working");
    setErrorMessage("");
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) {
        const response = await fetch("/api/push/subscriptions", {
          method: "DELETE",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ endpoint: subscription.endpoint }),
          signal: AbortSignal.timeout(8_000),
        });
        await readJsonResponse(response);
        await subscription.unsubscribe();
      }
      window.localStorage.setItem(consentStorageKey, "disabled");
      setStatus("disabled");
    } catch (error) {
      setStatus("error");
      setErrorMessage(getErrorMessage(error));
    }
  }, []);

  return {
    status,
    errorMessage,
    enable,
    dismiss,
    disable,
    refreshStatus,
  };
}

async function saveSubscription(subscription: PushSubscriptionPayload) {
  const response = await fetch("/api/push/subscriptions", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ subscription }),
    signal: AbortSignal.timeout(8_000),
  });
  await readJsonResponse(response);
}

async function isSubscriptionRegistered(endpoint: string) {
  const response = await fetch("/api/push/subscriptions/check", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ endpoint }),
    signal: AbortSignal.timeout(8_000),
  });
  const payload = await readJsonResponse(response);
  if (typeof payload.registered !== "boolean") {
    throw new Error("Notification service returned an invalid response.");
  }
  return payload.registered;
}

async function readJsonResponse(response: Response) {
  let payload: unknown;
  try {
    payload = await response.json();
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error(
        `Notification service returned status ${response.status}.`,
        { cause: error },
      );
    }
    throw error;
  }

  if (!response.ok) {
    const message =
      typeof payload === "object" &&
      payload !== null &&
      "error" in payload &&
      typeof payload.error === "string"
        ? payload.error
        : `Notification service returned status ${response.status}.`;
    throw new Error(message);
  }

  if (typeof payload !== "object" || payload === null) {
    throw new Error("Notification service returned an invalid response.");
  }
  if (!isRecord(payload)) {
    throw new Error("Notification service returned an invalid response.");
  }
  return payload;
}

function toSubscriptionPayload(
  subscription: PushSubscription,
): PushSubscriptionPayload {
  const json = subscription.toJSON();
  if (!json.endpoint || !json.keys?.p256dh || !json.keys.auth) {
    throw new Error("The browser returned an incomplete push subscription.");
  }

  return {
    endpoint: json.endpoint,
    expirationTime: json.expirationTime ?? null,
    keys: {
      p256dh: json.keys.p256dh,
      auth: json.keys.auth,
    },
  };
}

function decodeVapidPublicKey(value: string) {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  return Uint8Array.from(atob(padded), (character) => character.charCodeAt(0));
}

function getErrorMessage(error: unknown) {
  return normalizeUserFacingError(
    error,
    "Notification settings could not be updated.",
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
