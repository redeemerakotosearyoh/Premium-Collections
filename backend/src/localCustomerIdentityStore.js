import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  mkdir,
  readFile,
  rename,
  unlink,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const currentDirectory = dirname(fileURLToPath(import.meta.url));
const deviceCredentialPattern = /^[A-Za-z0-9_-]{43}$/;

export class LocalCustomerIdentityStore {
  #filePath;
  #writeQueue = Promise.resolve();

  constructor(filePath) {
    this.#filePath = resolve(
      filePath ?? resolve(currentDirectory, "../data/customer-identities.json"),
    );
  }

  get isConfigured() {
    return true;
  }

  async create(tiktokName) {
    const normalizedName = validateTikTokName(tiktokName);
    const deviceCredential = randomBytes(32).toString("base64url");
    const now = new Date().toISOString();
    const customer = await this.#mutate((state) => {
      const record = {
        id: randomUUID(),
        tiktokName: normalizedName,
        registeredAt: now,
        lastSeenAt: now,
        metadata: { registered_via: "customer-entry" },
        deviceTokenHash: hashCredential(deviceCredential),
      };
      state.customers.push(record);
      return publicCustomer(record);
    });

    return { customer, deviceCredential };
  }

  async findByCredential(deviceCredential, { touchLastSeen = false } = {}) {
    if (!deviceCredentialPattern.test(deviceCredential)) {
      return null;
    }

    const tokenHash = hashCredential(deviceCredential);
    if (touchLastSeen) {
      return this.#mutate((state) => {
        const customer = state.customers.find(
          (record) => record.deviceTokenHash === tokenHash,
        );
        if (!customer) {
          return null;
        }
        customer.lastSeenAt = new Date().toISOString();
        return publicCustomer(customer);
      });
    }

    const state = await this.#readState();
    const customer = state.customers.find(
      (record) => record.deviceTokenHash === tokenHash,
    );
    return customer ? publicCustomer(customer) : null;
  }

  async updateName(deviceCredential, tiktokName) {
    if (!deviceCredentialPattern.test(deviceCredential)) {
      return null;
    }
    const normalizedName = validateTikTokName(tiktokName);
    const tokenHash = hashCredential(deviceCredential);

    return this.#mutate((state) => {
      const customer = state.customers.find(
        (record) => record.deviceTokenHash === tokenHash,
      );
      if (!customer) {
        return null;
      }
      customer.tiktokName = normalizedName;
      customer.lastSeenAt = new Date().toISOString();
      return publicCustomer(customer);
    });
  }

  async #readState() {
    let serialized;
    try {
      serialized = await readFile(this.#filePath, "utf8");
    } catch (error) {
      if (error && typeof error === "object" && error.code === "ENOENT") {
        return { customers: [] };
      }
      throw error;
    }

    let state;
    try {
      state = JSON.parse(serialized);
    } catch {
      throw new Error("The local customer identity store is unreadable.");
    }

    if (!state || !Array.isArray(state.customers)) {
      throw new Error("The local customer identity store is invalid.");
    }

    return {
      customers: state.customers.map((record) => {
        if (
          !record ||
          typeof record.id !== "string" ||
          typeof record.tiktokName !== "string" ||
          typeof record.registeredAt !== "string" ||
          typeof record.lastSeenAt !== "string" ||
          typeof record.deviceTokenHash !== "string" ||
          typeof record.metadata !== "object" ||
          record.metadata === null ||
          Array.isArray(record.metadata)
        ) {
          throw new Error("The local customer identity store is invalid.");
        }
        return record;
      }),
    };
  }

  async #mutate(mutator) {
    const operation = this.#writeQueue.then(async () => {
      const state = await this.#readState();
      const result = mutator(state);
      await this.#writeState(state);
      return result;
    });
    this.#writeQueue = operation.catch(() => undefined);
    return operation;
  }

  async #writeState(state) {
    await mkdir(dirname(this.#filePath), { recursive: true });
    const temporaryPath = resolve(
      dirname(this.#filePath),
      `.${basename(this.#filePath)}.${randomUUID()}.tmp`,
    );
    try {
      await writeFile(temporaryPath, JSON.stringify(state), { mode: 0o600 });
      await rename(temporaryPath, this.#filePath);
    } finally {
      try {
        await unlink(temporaryPath);
      } catch (error) {
        if (!(error && typeof error === "object" && error.code === "ENOENT")) {
          throw error;
        }
      }
    }
  }
}

function validateTikTokName(value) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.trim().length > 80 ||
    /[\u0000-\u001f\u007f]/.test(value)
  ) {
    throw new Error("Enter a valid TikTok name of 1 to 80 characters.");
  }
  return value.trim();
}

function hashCredential(deviceCredential) {
  return createHash("sha256").update(deviceCredential).digest("hex");
}

function publicCustomer(record) {
  return {
    id: record.id,
    tiktokName: record.tiktokName,
    registeredAt: record.registeredAt,
    lastSeenAt: record.lastSeenAt,
    metadata: record.metadata,
  };
}
