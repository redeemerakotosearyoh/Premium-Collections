import { createHash, randomBytes } from "node:crypto";
import {
  SupabaseRestClient,
  SupabaseRestError,
} from "./supabaseRestClient.js";

const customerColumns = "id,tiktok_name,registered_at,last_seen_at,metadata";
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const deviceCredentialPattern = /^[A-Za-z0-9_-]{43}$/;

export class CustomerIdentityStore {
  #client;

  constructor(options = {}) {
    this.#client = new SupabaseRestClient(options);
  }

  get isConfigured() {
    return this.#client.isConfigured;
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

  async findByCredential(deviceCredential, { touchLastSeen = false } = {}) {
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
    if (!touchLastSeen) {
      return customer;
    }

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

  async getFollowState(customerId = null) {
    this.#requireConfiguration();
    if (customerId !== null && !uuidPattern.test(customerId)) {
      throw new Error("A valid customer ID is required to read follow state.");
    }
    return readFollowState(
      await this.#client.request("POST", "rpc/get_daavi_follow_state", {
        body: { p_customer_id: customerId },
      }),
    );
  }

  async setFollowing(customerId, isFollowing) {
    this.#requireConfiguration();
    if (
      typeof customerId !== "string" ||
      !uuidPattern.test(customerId) ||
      typeof isFollowing !== "boolean"
    ) {
      throw new Error("The customer follow update is invalid.");
    }
    return readFollowState(
      await this.#client.request("POST", "rpc/set_daavi_customer_follow", {
        body: {
          p_customer_id: customerId,
          p_is_following: isFollowing,
        },
      }),
    );
  }

  async #request(method, table, body, filters = {}) {
    let rows;
    try {
      rows = await this.#client.request(method, table, {
        body,
        query: filters,
        prefer: body === undefined ? undefined : "return=representation",
      });
    } catch (error) {
      if (error instanceof SupabaseRestError) {
        throw new Error(
          `Customer identity database request failed (HTTP ${error.status}).`,
        );
      }
      throw error;
    }
    if (!Array.isArray(rows)) {
      throw new Error(
        "Customer identity database returned an invalid response.",
      );
    }
    return rows;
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

function readFollowState(value) {
  if (
    !value ||
    (value.isFollowing !== null && typeof value.isFollowing !== "boolean") ||
    !Number.isSafeInteger(value.followerCount) ||
    value.followerCount < 0
  ) {
    throw new Error("Supabase returned an invalid business follow state.");
  }
  return {
    isFollowing: value.isFollowing,
    followerCount: value.followerCount,
  };
}
