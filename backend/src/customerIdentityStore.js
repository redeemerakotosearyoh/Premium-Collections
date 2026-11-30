import { createHash, randomBytes } from "node:crypto";

const customerColumns = "id,tiktok_name,registered_at,last_seen_at,metadata";
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const deviceCredentialPattern = /^[A-Za-z0-9_-]{43}$/;

export class CustomerIdentityStore {
  #baseUrl;
  #serviceRoleKey;
  #fetch;

  constructor({ supabaseUrl, serviceRoleKey, fetchImpl = fetch } = {}) {
    this.#baseUrl =
      typeof supabaseUrl === "string" ? supabaseUrl.replace(/\/+$/, "") : "";
    this.#serviceRoleKey = serviceRoleKey;
    this.#fetch = fetchImpl;
  }

  get isConfigured() {
    return Boolean(this.#baseUrl && this.#serviceRoleKey);
  }

  async create(tiktokName) {
    this.#requireConfiguration();
    const deviceCredential = randomBytes(32).toString("base64url");
    const rows = await this.#request(
      "POST",
      "customer_identities",
      {
        device_token_hash: hashCredential(deviceCredential),
        last_seen_at: new Date().toISOString(),
        metadata: { registered_via: "customer-entry" },
        tiktok_name: tiktokName,
      },
      { select: customerColumns },
    );

    return {
      customer: readCustomer(rows[0]),
      deviceCredential,
    };
  }

  async findByCredential(deviceCredential) {
    this.#requireConfiguration();
    if (!deviceCredentialPattern.test(deviceCredential)) {
      return null;
    }

    const tokenHash = hashCredential(deviceCredential);
    const rows = await this.#request(
      "GET",
      "customer_identities",
      undefined,
      {
        device_token_hash: `eq.${tokenHash}`,
        limit: "1",
        select: customerColumns,
      },
    );
    if (rows.length === 0) {
      return null;
    }

    const customer = readCustomer(rows[0]);
    const updatedRows = await this.#request(
      "PATCH",
      "customer_identities",
      { last_seen_at: new Date().toISOString() },
      {
        id: `eq.${customer.id}`,
        select: customerColumns,
      },
    );
    return readCustomer(updatedRows[0]);
  }

  async updateName(deviceCredential, tiktokName) {
    const existing = await this.findByCredential(deviceCredential);
    if (!existing) {
      return null;
    }

    const rows = await this.#request(
      "PATCH",
      "customer_identities",
      {
        last_seen_at: new Date().toISOString(),
        tiktok_name: tiktokName,
      },
      {
        id: `eq.${existing.id}`,
        select: customerColumns,
      },
    );
    return readCustomer(rows[0]);
  }

  async #request(method, table, body, filters = {}) {
    const url = new URL(`${this.#baseUrl}/rest/v1/${table}`);
    for (const [key, value] of Object.entries(filters)) {
      url.searchParams.set(key, value);
    }

    const headers = {
      apikey: this.#serviceRoleKey,
      Authorization: `Bearer ${this.#serviceRoleKey}`,
      Accept: "application/json",
    };
    if (body !== undefined) {
      headers["Content-Type"] = "application/json";
      headers.Prefer = "return=representation";
    }

    const response = await this.#fetch(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!response.ok) {
      throw new Error(
        `Customer identity database request failed (HTTP ${response.status}).`,
      );
    }
    if (response.status === 204) {
      return [];
    }

    const result = await response.json();
    if (!Array.isArray(result)) {
      throw new Error("Customer identity database returned an invalid response.");
    }
    return result;
  }

  #requireConfiguration() {
    if (!this.isConfigured) {
      throw new Error("Customer identity database is not configured.");
    }
  }
}

function hashCredential(deviceCredential) {
  return createHash("sha256").update(deviceCredential).digest("hex");
}

function readCustomer(row) {
  if (
    typeof row !== "object" ||
    row === null ||
    typeof row.id !== "string" ||
    !uuidPattern.test(row.id) ||
    typeof row.tiktok_name !== "string" ||
    typeof row.registered_at !== "string" ||
    typeof row.last_seen_at !== "string" ||
    typeof row.metadata !== "object" ||
    row.metadata === null ||
    Array.isArray(row.metadata)
  ) {
    throw new Error("Customer identity database returned an invalid record.");
  }

  return {
    id: row.id,
    tiktokName: row.tiktok_name,
    registeredAt: row.registered_at,
    lastSeenAt: row.last_seen_at,
    metadata: row.metadata,
  };
}
