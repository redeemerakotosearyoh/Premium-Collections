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

    const { response, responseText, bodyReadCause, bodyTooLarge } =
      await this.#fetchWithTimeout(
        url,
        {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
        },
        requestTimeoutMs,
        readResponseBody,
      );
    if (!response.ok) {
      throw createSupabaseRestError(
        response,
        responseText,
        bodyReadCause,
        bodyTooLarge,
      );
    }

    let payload = null;
    if (responseText) {
      try {
        payload = JSON.parse(responseText);
      } catch {
        throw new Error("Supabase returned an invalid response.");
      }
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

    const { response, responseText, bodyReadCause, bodyTooLarge } =
      await this.#fetchWithTimeout(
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
        readResponseBody,
      );
    if (!response.ok) {
      throw createSupabaseRestError(
        response,
        responseText,
        bodyReadCause,
        bodyTooLarge,
      );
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
  constructor(
    status,
    {
      code = null,
      message = null,
      hint = null,
      cause,
      bodyTooLarge = false,
    } = {},
  ) {
    super(
      `Supabase request failed (HTTP ${status}).`,
      cause === undefined ? undefined : { cause },
    );
    this.name = "SupabaseRestError";
    this.status = status;
    Object.defineProperties(this, {
      supabaseCode: {
        value: sanitizeSupabaseCode(code),
      },
      supabaseMessage: {
        value: sanitizeSupabaseField(message, safeSupabaseMessagePatterns),
      },
      supabaseDetails: {
        value: null,
      },
      supabaseHint: {
        value: sanitizeSupabaseField(hint, safeSupabaseHintPatterns),
      },
      bodyTooLarge: {
        value: bodyTooLarge,
      },
    });
  }

  getDiagnosticMetadata() {
    const cause = this.cause instanceof Error ? this.cause : null;
    return {
      httpStatus: this.status,
      code: this.supabaseCode,
      message: this.supabaseMessage,
      details: this.supabaseDetails,
      hint: this.supabaseHint,
      bodyTooLarge: this.bodyTooLarge,
      causeName: cause ? sanitizeDiagnosticString(cause.name, 80) : null,
    };
  }
}

const diagnosticStringLimit = 512;
const maxSupabaseErrorBodyBytes = 16 * 1024;
const safeSupabaseMessagePatterns = [
  /^column\s+["A-Za-z0-9_.$-]+\s+does not exist$/i,
  /^relation\s+["A-Za-z0-9_.$-]+\s+does not exist$/i,
  /^function\s+["A-Za-z0-9_.$(),\s-]+\s+does not exist$/i,
  /^permission denied for (?:table|relation|function|schema)\s+["A-Za-z0-9_.$-]+$/i,
  /^could not find the ["A-Za-z0-9_.$-]+ column of ["A-Za-z0-9_.$-]+ in the schema cache$/i,
  /^invalid input syntax for type [A-Za-z0-9_ ]+:\s*\[REDACTED_VALUE\]$/i,
  /^new row violates row-level security policy for table ["A-Za-z0-9_.$-]+$/i,
];
const safeSupabaseHintPatterns = [
  /^perhaps you meant to reference the column ["A-Za-z0-9_.$-]+"\.?$/i,
  /^no function matches the given name and argument types(?:\. You might need to add explicit type casts\.)?\.?$/i,
  /^the schema cache must be reloaded\.?$/i,
  /^check the ["A-Za-z0-9_.$-]+ schema\.?$/i,
];
const sensitiveAssignmentPattern =
  /\b((?:authorization|proxy-authorization|api[\s_-]?key|apikey|service[\s_-]?role(?:[\s_-]?key)?|access[\s_-]?token|refresh[\s_-]?token|client[\s_-]?secret|private[\s_-]?key|token|password|passwd|secret|credential|database[\s_-]?url|supabase[\s_-]?url|[a-z0-9_]*(?:_key|_token|_password|_secret|_url)))\b\s*[:=]\s*[\s\S]*$/i;
const unsafeDatabaseContentPattern =
  /\b(?:failing row contains|row contains|record contains|key\s*\([^)]*\)\s*=|select\s+.+\s+from|insert\s+into|update\s+[\w".]+\s+set|delete\s+from)\b/i;
const emailPattern = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const uuidPattern =
  /\b[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi;
const phonePattern =
  /(?:\+\d[\d\s().-]{7,}\d|\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b)/g;
const opaqueTokenPattern = /\b[A-Za-z0-9_~+/=-]{40,}\b/g;

function readSupabaseErrorFields(responseText) {
  if (!responseText) {
    return {};
  }

  let payload;
  try {
    payload = JSON.parse(responseText);
  } catch {
    return {};
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return {};
  }

  return {
    code: payload.code,
    message: payload.message,
    hint: payload.hint,
  };
}

function sanitizeSupabaseCode(value) {
  const code = sanitizeDiagnosticString(value, 64);
  return code && /^[A-Za-z0-9_-]+$/.test(code) ? code : null;
}

function sanitizeDiagnosticString(value, maxLength = diagnosticStringLimit) {
  if (typeof value !== "string") {
    return null;
  }

  const sanitized = value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(
      /(\binvalid input syntax\b[^:]*:\s*)(?:"(?:\\.|[^"])*"|'(?:''|[^'])*')/gi,
      "$1[REDACTED_VALUE]",
    )
    .replace(sensitiveAssignmentPattern, "$1=[REDACTED]")
    .replace(/\bBearer\s+\S+/gi, "Bearer [REDACTED]")
    .replace(
      /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?):\/\/[^\s"'<>]+/gi,
      "[REDACTED_URL]",
    )
    .replace(/\bhttps?:\/\/[^\s"'<>]+/gi, "[REDACTED_URL]")
    .replace(
      /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
      "[REDACTED_TOKEN]",
    )
    .replace(emailPattern, "[REDACTED_PERSONAL_DATA]")
    .replace(phonePattern, "[REDACTED_PERSONAL_DATA]")
    .replace(uuidPattern, "[REDACTED_PERSONAL_DATA]")
    .replace(opaqueTokenPattern, "[REDACTED_TOKEN]")
    .trim()
    .slice(0, maxLength);
  return sanitized || null;
}

function sanitizeSupabaseField(value, allowlistedPatterns) {
  const sanitized = sanitizeDiagnosticString(value);
  if (
    !sanitized ||
    unsafeDatabaseContentPattern.test(sanitized) ||
    !allowlistedPatterns.some((pattern) => pattern.test(sanitized))
  ) {
    return null;
  }
  return sanitized;
}

async function readResponseBody(response) {
  if (response.status === 204) {
    return {
      response,
      responseText: "",
      bodyReadCause: null,
      bodyTooLarge: false,
    };
  }

  if (!response.ok) {
    return readBoundedErrorResponseBody(response);
  }

  return {
    response,
    responseText: await response.text(),
    bodyReadCause: null,
    bodyTooLarge: false,
  };
}

async function readBoundedErrorResponseBody(response) {
  if (!response.body) {
    return {
      response,
      responseText: "",
      bodyReadCause: null,
      bodyTooLarge: false,
    };
  }

  let reader;
  try {
    reader = response.body.getReader();
  } catch (cause) {
    return {
      response,
      responseText: "",
      bodyReadCause: cause,
      bodyTooLarge: false,
    };
  }

  const chunks = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }

      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value);
      if (totalBytes + chunk.byteLength > maxSupabaseErrorBodyBytes) {
        const cancelCause = await cancelErrorBodyReader(reader);
        return {
          response,
          responseText: "",
          bodyReadCause: cancelCause,
          bodyTooLarge: true,
        };
      }
      chunks.push(chunk);
      totalBytes += chunk.byteLength;
    }
  } catch (cause) {
    return {
      response,
      responseText: "",
      bodyReadCause: cause,
      bodyTooLarge: false,
    };
  }

  const bytes = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return {
    response,
    responseText: new TextDecoder().decode(bytes),
    bodyReadCause: null,
    bodyTooLarge: false,
  };
}

async function cancelErrorBodyReader(reader) {
  let timeout;
  try {
    return await Promise.race([
      reader.cancel().then(() => null),
      new Promise((resolve) => {
        timeout = setTimeout(
          () => resolve(new Error("Supabase error body cancellation timed out.")),
          100,
        );
      }),
    ]);
  } catch (cause) {
    return cause;
  } finally {
    clearTimeout(timeout);
  }
}

function createSupabaseRestError(
  response,
  responseText,
  bodyReadCause,
  bodyTooLarge = false,
) {
  const fields = readSupabaseErrorFields(responseText);
  if (bodyReadCause !== null && bodyReadCause !== undefined) {
    fields.cause = bodyReadCause;
  }
  fields.bodyTooLarge = bodyTooLarge;
  return new SupabaseRestError(response.status, fields);
}
