export function getApiUrl(path: string): string {
  if (!path.startsWith("/")) {
    throw new Error("API paths must start with '/'.");
  }

  const configured =
    typeof import.meta.env.VITE_API_BASE_URL === "string"
      ? import.meta.env.VITE_API_BASE_URL.trim().replace(/\/+$/, "")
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
          (base.hostname === "localhost" ||
            base.hostname === "127.0.0.1" ||
            base.hostname === "::1")))
    ) {
      throw new Error("invalid API origin");
    }
  } catch {
    throw new Error("VITE_API_BASE_URL is not a valid API origin.");
  }

  return `${configured}${path}`;
}

export async function fetchApiJson(
  path: string,
  init: RequestInit = {},
  timeoutMs = 10_000,
): Promise<Response> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(getApiUrl(path), {
      ...init,
      signal: controller.signal,
      credentials: "include",
    });
  } finally {
    window.clearTimeout(timeout);
  }
}

export function configureApiTransport(): void {
  const nativeFetch = window.fetch.bind(window);
  window.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const rewritten =
      typeof input === "string" && input.startsWith("/api")
        ? getApiUrl(input)
        : input instanceof URL && input.pathname.startsWith("/api")
          ? getApiUrl(`${input.pathname}${input.search}`)
          : input;
    return nativeFetch(rewritten, {
      credentials: "include",
      ...init,
    });
  }) as typeof window.fetch;

  const NativeEventSource = window.EventSource;
  window.EventSource = class extends NativeEventSource {
    constructor(url: string | URL, eventSourceInitDict?: EventSourceInit) {
      const rewritten =
        typeof url === "string" && url.startsWith("/api")
          ? getApiUrl(url)
          : url;
      super(rewritten, {
        withCredentials: true,
        ...eventSourceInitDict,
      });
    }
  } as typeof window.EventSource;
}
