type DeveloperCredentials = {
  username: string;
  password: string;
};

const sessionStorageKey = "daavis-live-developer-session";

export async function authenticateDeveloper(
  credentials: DeveloperCredentials,
): Promise<boolean> {
  sessionStorage.removeItem(sessionStorageKey);
  const controller = new AbortController();
  const timeout = globalThis.setTimeout(() => controller.abort(), 10_000);
  let response: Response;
  try {
    response = await fetch(getApiUrl("/api/dev-admin/login"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(credentials),
      credentials: "include",
      signal: controller.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new Error(
        "The Developer sign-in request timed out. Check the backend connection and try again.",
        { cause: error },
      );
    }
    throw new Error(
      "The Developer sign-in service is unavailable. Check the backend URL and confirm the backend is running.",
      { cause: error },
    );
  } finally {
    globalThis.clearTimeout(timeout);
  }

  if (response.status === 401) {
    return false;
  }
  if ([502, 503, 504].includes(response.status)) {
    const payload = await readJsonResponse(response, "Developer sign-in");
    throw new Error(
      readAuthenticationError(payload) ??
        "The Developer sign-in service is unavailable. Check the backend and try again.",
    );
  }
  const payload = await readJsonResponse(response, "Developer sign-in");
  if (!response.ok) {
    throw new Error(
      readAuthenticationError(payload) ??
        `Developer sign-in failed (HTTP ${response.status}). Check that the local backend is running.`,
    );
  }

  if (
    typeof payload !== "object" ||
    payload === null ||
    !("token" in payload) ||
    typeof payload.token !== "string"
  ) {
    throw new Error("The Developer sign-in service returned an invalid response.");
  }

  sessionStorage.setItem(sessionStorageKey, payload.token);
  return true;
}

export async function validateDeveloperSession(): Promise<number | null> {
  const token = getDeveloperSessionToken();
  if (!token) {
    return null;
  }

  let response: Response;
  try {
    response = await fetch(getApiUrl("/api/dev-admin/session"), {
      headers: { Authorization: `Bearer ${token}` },
      credentials: "include",
    });
  } catch {
    throw new Error(
      "The Developer session service is unavailable. Start the local backend and try again.",
    );
  }
  if (response.status === 401) {
    clearDeveloperSession();
    return null;
  }
  if (!response.ok) {
    throw new Error(
      `Developer session verification failed with status ${response.status}.`,
    );
  }

  const payload = await readJsonResponse(response, "Developer session check");
  if (
    typeof payload !== "object" ||
    payload === null ||
    !("authenticated" in payload) ||
    payload.authenticated !== true ||
    !("expiresAt" in payload) ||
    typeof payload.expiresAt !== "number"
  ) {
    clearDeveloperSession();
    return null;
  }

  return payload.expiresAt;
}

async function readJsonResponse(
  response: Response,
  operation: string,
): Promise<unknown> {
  const body = await response.text();
  if (!body.trim()) {
    throw new Error(
      `${operation} returned an empty response (HTTP ${response.status}). Check that the local backend is running and try again.`,
    );
  }

  try {
    return JSON.parse(body) as unknown;
  } catch {
    throw new Error(
      `${operation} returned invalid JSON (HTTP ${response.status}). Check that the backend is running and try again.`,
    );
  }
}

export function getDeveloperSessionToken(): string | null {
  return sessionStorage.getItem(sessionStorageKey);
}

export function clearDeveloperSession() {
  sessionStorage.removeItem(sessionStorageKey);
}

function getApiUrl(path: string): string {
  const viteEnvironment =
    "env" in import.meta ? import.meta.env : undefined;
  const configured =
    typeof viteEnvironment?.VITE_API_BASE_URL === "string"
      ? viteEnvironment.VITE_API_BASE_URL.trim().replace(/\/+$/, "")
      : "";
  if (!configured) {
    return path;
  }
  try {
    const base = new URL(configured);
    if (
      base.username ||
      base.password ||
      (base.protocol !== "https:" &&
        !(base.protocol === "http:" &&
          ["localhost", "127.0.0.1", "::1"].includes(base.hostname)))
    ) {
      throw new Error("invalid API origin");
    }
  } catch {
    throw new Error("VITE_API_BASE_URL is not a valid API origin.");
  }
  return `${configured}${path}`;
}

function readAuthenticationError(value: unknown): string | null {
  if (
    typeof value === "object" &&
    value !== null &&
    "error" in value &&
    typeof value.error === "string"
  ) {
    return value.error;
  }
  return null;
}
