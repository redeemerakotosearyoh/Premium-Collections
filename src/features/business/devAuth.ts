type DemoCredentials = {
  username: string;
  password: string;
};

const sessionStorageKey = "daavis-live-dev-session";

export async function authenticateDemoOwner(
  credentials: DemoCredentials,
): Promise<boolean> {
  if (!import.meta.env.DEV) {
    throw new Error("The demo sign-in is available only in development.");
  }

  sessionStorage.removeItem(sessionStorageKey);
  const response = await fetch("/api/dev-auth/login", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify(credentials),
  });

  if (response.status === 401) {
    return false;
  }
  if (!response.ok) {
    throw new Error(`Demo sign-in failed with status ${response.status}.`);
  }

  const payload: unknown = await response.json();
  if (!isRecord(payload) || typeof payload.token !== "string") {
    throw new Error("The demo sign-in service returned an invalid response.");
  }

  sessionStorage.setItem(sessionStorageKey, payload.token);
  return true;
}

export async function validateDemoSession(): Promise<boolean> {
  if (!import.meta.env.DEV) {
    return false;
  }

  const token = sessionStorage.getItem(sessionStorageKey);
  if (!token) {
    return false;
  }

  const response = await fetch("/api/dev-auth/session", {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  if (response.status === 401) {
    sessionStorage.removeItem(sessionStorageKey);
    return false;
  }
  if (!response.ok) {
    throw new Error(`Demo session verification failed with status ${response.status}.`);
  }

  const payload: unknown = await response.json();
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
