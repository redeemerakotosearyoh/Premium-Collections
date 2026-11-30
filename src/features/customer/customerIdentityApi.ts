import { MAX_TIKTOK_NAME_LENGTH } from "./types";

const customerIdPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type RecognizedCustomer = {
  id: string;
  tiktokName: string;
  registeredAt: string;
  lastSeenAt: string;
};

export class CustomerIdentityApiError extends Error {
  readonly kind: "not-configured" | "unavailable" | "invalid-response";

  constructor(
    message: string,
    kind: "not-configured" | "unavailable" | "invalid-response",
  ) {
    super(message);
    this.name = "CustomerIdentityApiError";
    this.kind = kind;
  }
}

export async function fetchRecognizedCustomer(): Promise<RecognizedCustomer | null> {
  const response = await request("/api/customer/identity");
  if (response.status === 401) {
    return null;
  }
  if (response.status === 503) {
    throw await readApiError(response);
  }
  if (!response.ok) {
    throw new CustomerIdentityApiError(
      "Customer recognition could not be checked.",
      "unavailable",
    );
  }

  return parseCustomerPayload(await readJson(response));
}

export async function registerCustomer(
  tiktokName: string,
): Promise<RecognizedCustomer> {
  const response = await request("/api/customer/identity", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ tiktokName }),
  });
  if (response.status === 503 || !response.ok) {
    throw await readApiError(response);
  }

  return parseCustomerPayload(await readJson(response));
}

function parseCustomerPayload(value: unknown): RecognizedCustomer {
  if (
    typeof value !== "object" ||
    value === null ||
    !("customer" in value) ||
    typeof value.customer !== "object" ||
    value.customer === null
  ) {
    throw new CustomerIdentityApiError(
      "Customer recognition returned an invalid response.",
      "invalid-response",
    );
  }

  const customer = value.customer;
  if (
    !("id" in customer) ||
    typeof customer.id !== "string" ||
    !customerIdPattern.test(customer.id) ||
    !("tiktokName" in customer) ||
    typeof customer.tiktokName !== "string" ||
    !customer.tiktokName.trim() ||
    customer.tiktokName.length > MAX_TIKTOK_NAME_LENGTH ||
    !("registeredAt" in customer) ||
    typeof customer.registeredAt !== "string" ||
    Number.isNaN(Date.parse(customer.registeredAt)) ||
    !("lastSeenAt" in customer) ||
    typeof customer.lastSeenAt !== "string" ||
    Number.isNaN(Date.parse(customer.lastSeenAt))
  ) {
    throw new CustomerIdentityApiError(
      "Customer recognition returned an invalid customer record.",
      "invalid-response",
    );
  }

  return {
    id: customer.id,
    tiktokName: customer.tiktokName,
    registeredAt: customer.registeredAt,
    lastSeenAt: customer.lastSeenAt,
  };
}

async function request(
  input: string,
  init?: RequestInit,
): Promise<Response> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 5_000);
  try {
    return await fetch(input, {
      ...init,
      credentials: "same-origin",
      signal: controller.signal,
    });
  } catch {
    throw new CustomerIdentityApiError(
      "Customer recognition is temporarily unavailable.",
      "unavailable",
    );
  } finally {
    window.clearTimeout(timeout);
  }
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return (await response.json()) as unknown;
  } catch {
    throw new CustomerIdentityApiError(
      "Customer recognition returned an invalid response.",
      "invalid-response",
    );
  }
}

async function readApiError(
  response: Response,
): Promise<CustomerIdentityApiError> {
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return new CustomerIdentityApiError(
      "Customer recognition is not available yet.",
      response.status === 503 ? "not-configured" : "unavailable",
    );
  }

  if (
    typeof payload === "object" &&
    payload !== null &&
    "code" in payload &&
    payload.code === "CUSTOMER_IDENTITY_NOT_CONFIGURED"
  ) {
    return new CustomerIdentityApiError(
      "Permanent customer recognition is not configured.",
      "not-configured",
    );
  }

  return new CustomerIdentityApiError(
    response.status === 503
      ? "Customer recognition is temporarily unavailable."
      : "Customer identity could not be saved.",
    "unavailable",
  );
}
