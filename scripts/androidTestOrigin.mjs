import { isIP } from "node:net";

const productionHostname = "premium-collections.onrender.com";

export function normalizeTestOrigin(value) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error(
      "Set ANDROID_TEST_APP_ORIGIN to the dedicated HTTPS origin serving the integration frontend and backend.",
    );
  }

  let url;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("ANDROID_TEST_APP_ORIGIN must be a valid HTTPS origin.");
  }
  const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    !hostname ||
    hostname === productionHostname ||
    hostname === "localhost" ||
    hostname === "localhost.localdomain" ||
    isIP(hostname.replace(/^\[|\]$/g, "")) !== 0
  ) {
    throw new Error(
      "ANDROID_TEST_APP_ORIGIN must be a dedicated, non-production HTTPS origin with no path, credentials, query, or fragment.",
    );
  }
  return url.origin;
}
