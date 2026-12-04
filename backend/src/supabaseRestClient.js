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

  async request(
    method,
    resource,
    {
      body,
      query = {},
      prefer,
      range,
      includeCount = false,
      requestTimeoutMs = this.#requestTimeoutMs,
    } = {},
  ) {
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
    const preferences = [
      prefer,
      includeCount ? "count=exact" : null,
    ].filter(Boolean);
    if (preferences.length > 0) {
      headers.Prefer = preferences.join(",");
    }
    if (range) {
      headers.Range = range;
    }

    const { response, responseText } = await this.#fetchWithTimeout(
      url,
      {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      },
      requestTimeoutMs,
      async (receivedResponse) => ({
        response: receivedResponse,
        responseText:
          receivedResponse.status === 204
            ? ""
            : await receivedResponse.text(),
      }),
    );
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
    if (includeCount) {
      return {
        data: payload,
        total: readContentRangeTotal(response.headers.get("content-range")),
      };
    }
    return payload;
  }

  async probeApi() {
    if (!this.isConfigured) {
      throw new Error("Supabase server configuration is not available.");
    }

    const { response, responseText } = await this.#fetchWithTimeout(
      `${this.#baseUrl}/rest/v1/`,
      {
        method: "GET",
        headers: {
          Accept: "application/openapi+json",
          apikey: this.#serviceRoleKey,
          Authorization: `Bearer ${this.#serviceRoleKey}`,
        },
      },
      this.#requestTimeoutMs,
      async (receivedResponse) => ({
        response: receivedResponse,
        responseText: receivedResponse.ok
          ? await receivedResponse.text()
          : "",
      }),
    );
    if (!response.ok) {
      throw new SupabaseRestError(response.status);
    }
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

  async #fetchWithTimeout(
    input,
    init,
    requestTimeoutMs,
    readResponse,
  ) {
    const controller = new AbortController();
    const timeoutMs =
      Number.isInteger(requestTimeoutMs) && requestTimeoutMs > 0
        ? requestTimeoutMs
        : this.#requestTimeoutMs;
    let timeout;
    const timeoutPromise = new Promise((_resolve, reject) => {
      timeout = setTimeout(() => {
        controller.abort();
        const error = new Error("Supabase request timed out.");
        error.name = "AbortError";
        reject(error);
      }, timeoutMs);
    });
    try {
      return await Promise.race([
        (async () => {
          const response = await this.#fetch(input, {
            ...init,
            signal: controller.signal,
          });
          return readResponse(response);
        })(),
        timeoutPromise,
      ]);
    } finally {
      clearTimeout(timeout);
    }
  }
}

function readContentRangeTotal(value) {
  const total = value?.match(/\/(\d+|\*)$/)?.[1];
  if (!total || total === "*") {
    throw new Error("Supabase did not return an exact row count.");
  }
  const count = Number(total);
  if (!Number.isSafeInteger(count) || count < 0) {
    throw new Error("Supabase returned an invalid row count.");
  }
  return count;
}

export class SupabaseRestError extends Error {
  constructor(status) {
    super(`Supabase request failed (HTTP ${status}).`);
    this.name = "SupabaseRestError";
    this.status = status;
  }
}
