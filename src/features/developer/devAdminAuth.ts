type DeveloperCredentials = {
  username: string;
  password: string;
};

const sessionStorageKey = "daavis-live-developer-session";

export async function authenticateDeveloper(
  credentials: DeveloperCredentials,
): Promise<boolean> {
  if (!import.meta.env.DEV) {
    throw new Error("Developer sign-in is available only in development.");
  }

  sessionStorage.removeItem(sessionStorageKey);
  let response: Response;
  try {
    response = await fetch("/api/dev-admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(credentials),
    });
  } catch {
    throw new Error(
      "The Developer sign-in service is unavailable. Start the local backend and try again.",
    );
  }

  if (response.status === 401) {
    return false;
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
  if (!import.meta.env.DEV) {
    return null;
  }

  const token = getDeveloperSessionToken();
  if (!token) {
    return null;
  }

  let response: Response;
  try {
    response = await fetch("/api/dev-admin/session", {
      headers: { Authorization: `Bearer ${token}` },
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
      `${operation} returned an invalid response (HTTP ${response.status}). Check that the local backend is running and try again.`,
    );
  }
}

export function getDeveloperSessionToken(): string | null {
  return sessionStorage.getItem(sessionStorageKey);
}

export function clearDeveloperSession() {
  sessionStorage.removeItem(sessionStorageKey);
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
