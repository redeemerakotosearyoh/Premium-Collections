import {
  MAX_TIKTOK_NAME_LENGTH,
  type CustomerEntryDetails,
} from "./types";

const STORAGE_KEY = "daavis-live:customer-entry:v1";

export type ReadCustomerEntryResult =
  | { ok: true; details: CustomerEntryDetails | null }
  | { ok: false; message: string };

export type SaveCustomerEntryResult =
  | { ok: true }
  | { ok: false; message: string };

function getStoredCustomerDetails(value: unknown): CustomerEntryDetails | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }

  const savedTikTokName =
    "tiktokName" in value && typeof value.tiktokName === "string"
      ? value.tiktokName.trim()
      : "";
  const legacyDisplayName =
    "displayName" in value && typeof value.displayName === "string"
      ? value.displayName.trim()
      : "";
  const legacyUsername =
    "tiktokUsername" in value && typeof value.tiktokUsername === "string"
      ? value.tiktokUsername.trim()
      : "";
  const tiktokName = savedTikTokName || legacyDisplayName || legacyUsername;

  if (!tiktokName) {
    return null;
  }

  return { tiktokName };
}

export function readCustomerEntry(): ReadCustomerEntryResult {
  let serialized: string | null;

  try {
    serialized = window.localStorage.getItem(STORAGE_KEY);
  } catch (error) {
    if (error instanceof DOMException) {
      return {
        ok: false,
        message:
          "We couldn't access saved details. You can re-enter them below.",
      };
    }

    throw error;
  }

  if (!serialized) {
    return { ok: true, details: null };
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(serialized);
  } catch (error) {
    if (error instanceof SyntaxError) {
      return {
        ok: false,
        message:
          "Saved details couldn't be read. Re-enter them to replace the saved copy.",
      };
    }

    throw error;
  }

  const details = getStoredCustomerDetails(parsed);

  if (
    !details ||
    details.tiktokName.length > MAX_TIKTOK_NAME_LENGTH
  ) {
    return {
      ok: false,
      message:
        "Saved details couldn't be read. Re-enter them to replace the saved copy.",
    };
  }

  return {
    ok: true,
    details,
  };
}

export function saveCustomerEntry(
  details: CustomerEntryDetails,
): SaveCustomerEntryResult {
  try {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify(details),
    );
    return { ok: true };
  } catch (error) {
    if (error instanceof DOMException) {
      return {
        ok: false,
        message:
          "Your details couldn't be saved in this browser. Check its storage settings and try again.",
      };
    }

    throw error;
  }
}
