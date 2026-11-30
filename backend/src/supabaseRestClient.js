export class SupabaseRestClient {
  #baseUrl;
  #serviceRoleKey;
  #fetch;
  #requestTimeoutMs;

  constructor({
    supabaseUrl,
    serviceRoleKey,
    fetchImpl = fetch,
    requestTimeoutMs = 8_000,
  } = {}) {
    this.#baseUrl =
      typeof supabaseUrl === "string"
        ? supabaseUrl.trim().replace(/\/+$/, "")
        : "";
    this.#serviceRoleKey =
      typeof serviceRoleKey === "string" && serviceRoleKey.trim()
        ? serviceRoleKey.trim()
        : "";
    this.#fetch = fetchImpl;
    this.#requestTimeoutMs =
      Number.isInteger(requestTimeoutMs) && requestTimeoutMs > 0
        ? requestTimeoutMs
        : 8_000;
  }

  get isConfigured() {
    return Boolean(this.#baseUrl && this.#serviceRoleKey);
  }

  async request(method, resource, { body, query = {}, prefer } = {}) {
    if (!this.isConfigured) {
      throw new Error("Supabase server configuration is not available.");
    }

    const url = new URL(`${this.#baseUrl}/rest/v1/${resource}`);
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null) {
        url.searchParams.set(key, String(value));
      }
    }

    const headers = {
      Accept: "application/json",
      apikey: this.#serviceRoleKey,
      Authorization: `Bearer ${this.#serviceRoleKey}`,
    };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    if (prefer) {
      headers.Prefer = prefer;
    }

    const response = await this.#fetchWithTimeout(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const responseText = response.status === 204 ? "" : await response.text();
    let payload = null;
    if (responseText) {
      try {
        payload = JSON.parse(responseText);
      } catch {
        throw new Error("Supabase returned an invalid response.");
      }
    }
    if (!response.ok) {
      throw new SupabaseRestError(response.status);
    }
    return payload;
  }

  async probeApi() {
    if (!this.isConfigured) {
      throw new Error("Supabase server configuration is not available.");
    }

    const response = await this.#fetchWithTimeout(`${this.#baseUrl}/rest/v1/`, {
      method: "GET",
      headers: {
        Accept: "application/openapi+json",
        apikey: this.#serviceRoleKey,
        Authorization: `Bearer ${this.#serviceRoleKey}`,
      },
    });
    if (!response.ok) {
      throw new SupabaseRestError(response.status);
    }
    const responseText = await response.text();
    let document = null;
    if (responseText) {
      try {
        document = JSON.parse(responseText);
      } catch {
        document = null;
      }
    }
    return {
      paths:
        document && typeof document === "object" && document.paths
          ? Object.keys(document.paths)
          : [],
    };
  }

  async #fetchWithTimeout(input, init) {
    const controller = new AbortController();
    const timeout = setTimeout(
      () => controller.abort(),
      this.#requestTimeoutMs,
    );
    try {
      return await this.#fetch(input, {
        ...init,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }
  }
}

export class SupabaseRestError extends Error {
  constructor(status) {
    super(`Supabase request failed (HTTP ${status}).`);
    this.name = "SupabaseRestError";
    this.status = status;
  }
}
