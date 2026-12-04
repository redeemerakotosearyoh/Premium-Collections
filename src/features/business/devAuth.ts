type DemoCredentials = {
  username: string;
  password: string;
};

const sessionStorageKey = "daavis-live-dev-session";

export async function authenticateDemoOwner(
  credentials: DemoCredentials,
): Promise<boolean> {
  sessionStorage.removeItem(sessionStorageKey);
  const controller = new AbortController();
  const timeout = globalThis.setTimeout(() => controller.abort(), 10_000);
  let response: Response;
  try {
    response = await fetch(getApiUrl("/api/dev-auth/login"), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
      },
      body: JSON.stringify(credentials),
      credentials: "include",
      signal: controller.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") {
      throw new Error(
        "The Owner sign-in request timed out. Check the backend connection and try again.",
        { cause: error },
      );
    }
    throw new Error(
      "The Owner sign-in service is unavailable. Check the backend URL and confirm the backend is running.",
      { cause: error },
    );
  } finally {
    globalThis.clearTimeout(timeout);
  }

  if (response.status === 401) {
    return false;
  }
  if (!response.ok) {
    if ([502, 503, 504].includes(response.status)) {
      const body = await readJsonResponse(response);
      throw new Error(
        readError(body) ??
          "The Owner sign-in service is unavailable. Check the backend and try again.",
      );
    }
    const body = await readJsonResponse(response);
    throw new Error(
      readError(body) ??
        `Demo sign-in failed with status ${response.status}.`,
    );
  }

  const payload: unknown = await readJsonResponse(response);
  if (!isRecord(payload) || typeof payload.token !== "string") {
    throw new Error("The demo sign-in service returned an invalid response.");
  }

  sessionStorage.setItem(sessionStorageKey, payload.token);
  return true;
}

export async function validateDemoSession(): Promise<boolean> {
  const token = sessionStorage.getItem(sessionStorageKey);
  if (!token) {
    return false;
  }

  const response = await fetch(getApiUrl("/api/dev-auth/session"), {
    headers: {
      Authorization: `Bearer ${token}`,
    },
    credentials: "include",
  });

  if (response.status === 401) {
    sessionStorage.removeItem(sessionStorageKey);
    return false;
  }
  if (!response.ok) {
    throw new Error(`Demo session verification failed with status ${response.status}.`);
  }

  const payload: unknown = await readJsonResponse(response);
  if (!isRecord(payload) || payload.authenticated !== true) {
    sessionStorage.removeItem(sessionStorageKey);
    return false;
  }

  return true;
}

export function clearDemoSession(): void {
  sessionStorage.removeItem(sessionStorageKey);
}

export function getDemoSessionToken(): string | null {
  return sessionStorage.getItem(sessionStorageKey);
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

async function readJsonResponse(response: Response): Promise<unknown> {
  const body = await response.text();
  if (!body.trim()) {
    throw new Error(
      `Demo sign-in returned an empty response (HTTP ${response.status}).`,
    );
  }
  try {
    return JSON.parse(body) as unknown;
  } catch {
    throw new Error(
      `Demo sign-in returned invalid JSON (HTTP ${response.status}).`,
    );
  }
}

function readError(value: unknown): string | null {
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
