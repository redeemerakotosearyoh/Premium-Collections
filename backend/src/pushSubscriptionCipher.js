import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export class PushSubscriptionCipher {
  #key;
  #decryptionKeys;

  constructor(value, previousValue = null) {
    if (typeof value !== "string") {
      throw new Error("PUSH_STORAGE_ENCRYPTION_KEY is not configured.");
    }

    this.#key = Buffer.from(value, "base64");
    if (this.#key.length !== 32) {
      throw new Error(
        "PUSH_STORAGE_ENCRYPTION_KEY must be a base64-encoded 32-byte key.",
      );
    }
    this.#decryptionKeys = [this.#key];

    if (previousValue !== null && previousValue !== undefined && previousValue !== "") {
      if (typeof previousValue !== "string") {
        throw new Error(
          "PUSH_STORAGE_ENCRYPTION_KEY_PREVIOUS must be a base64-encoded 32-byte key.",
        );
      }
      const previousKey = Buffer.from(previousValue, "base64");
      if (previousKey.length !== 32) {
        throw new Error(
          "PUSH_STORAGE_ENCRYPTION_KEY_PREVIOUS must be a base64-encoded 32-byte key.",
        );
      }
      if (!previousKey.equals(this.#key)) {
        this.#decryptionKeys.push(previousKey);
      }
    }
  }

  encrypt(value) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.#key, iv);
    const ciphertext = Buffer.concat([
      cipher.update(JSON.stringify(value), "utf8"),
      cipher.final(),
    ]);
    return JSON.stringify({
      iv: iv.toString("base64"),
      tag: cipher.getAuthTag().toString("base64"),
      ciphertext: ciphertext.toString("base64"),
    });
  }

  decrypt(serialized) {
    let envelope;
    try {
      envelope = JSON.parse(serialized);
    } catch (error) {
      if (error instanceof SyntaxError) {
        throw new Error("The encrypted push-subscription store is unreadable.");
      }
      throw error;
    }

    if (
      typeof envelope?.iv !== "string" ||
      typeof envelope?.tag !== "string" ||
      typeof envelope?.ciphertext !== "string"
    ) {
      throw new Error("The encrypted push-subscription store is invalid.");
    }

    for (const key of this.#decryptionKeys) {
      try {
        const decipher = createDecipheriv(
          "aes-256-gcm",
          key,
          Buffer.from(envelope.iv, "base64"),
        );
        decipher.setAuthTag(Buffer.from(envelope.tag, "base64"));
        const plaintext = Buffer.concat([
          decipher.update(Buffer.from(envelope.ciphertext, "base64")),
          decipher.final(),
        ]).toString("utf8");
        return JSON.parse(plaintext);
      } catch {
        continue;
      }
    }
    throw new Error(
      "The push-subscription store could not be decrypted; check its encryption key.",
    );
  }
}
