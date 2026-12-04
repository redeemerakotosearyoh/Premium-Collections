import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { isValidPushSubscription } from "../src/pushEndpointValidation.js";
import { PushSubscriptionCipher } from "../src/pushSubscriptionCipher.js";
import { SupabaseRestClient } from "../src/supabaseRestClient.js";
import {
  replaceEnvironmentValues,
  writeEnvironmentFile,
  writeFileAtomically,
} from "./setup-local-secrets.js";

const currentDirectory = dirname(fileURLToPath(import.meta.url));
const envPath = resolve(currentDirectory, "../.env");
const localStorePath = resolve(currentDirectory, "../data/push-subscriptions.enc");
const pageSize = 500;
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const result = await rotatePushEncryptionKey({
      dryRun: process.argv.includes("--dry-run"),
    });
    console.log(
      `${result.dryRun ? "Dry run passed" : "Push encryption key rotated"}: ` +
        `${result.storageMode}; local subscriptions ${result.localSubscriptions}; ` +
        `Supabase subscriptions ${result.supabaseSubscriptions}.`,
    );
    if (result.dryRun) {
      console.log("No keys or encrypted records were changed.");
    }
  } catch (error) {
    console.error(
      "Push encryption key rotation did not complete.",
      error instanceof Error ? error.message : "Unknown error.",
    );
    console.error(
      "If a previous-key entry was added to backend/.env, keep it and rerun npm run rotate:push-key after resolving the error.",
    );
    process.exitCode = 1;
  }
}

export async function rotatePushEncryptionKey({ dryRun = false } = {}) {
  const existingText = await readFile(envPath, "utf8");
  const existing = dotenv.parse(existingText);
  const oldCurrentKey = existing.PUSH_STORAGE_ENCRYPTION_KEY;
  if (typeof oldCurrentKey !== "string" || oldCurrentKey.length === 0) {
    throw new Error("PUSH_STORAGE_ENCRYPTION_KEY is not configured.");
  }

  const supabaseUrl = configuredValue(existing.SUPABASE_URL);
  const serviceRoleKey = configuredValue(existing.SUPABASE_SERVICE_ROLE_KEY);
  if (Boolean(supabaseUrl) !== Boolean(serviceRoleKey)) {
    throw new Error(
      "SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be configured together.",
    );
  }
  const usesSupabase = Boolean(supabaseUrl && serviceRoleKey);
  const usesLocalStorage =
    existing.NODE_ENV === "development" || existing.NODE_ENV === "test";
  if (!usesSupabase && !usesLocalStorage) {
    throw new Error(
      "Configure Supabase push storage or run this command in development/test mode.",
    );
  }

  const filePath = resolve(existing.PUSH_SUBSCRIPTIONS_FILE || localStorePath);
  if (filePath === envPath) {
    throw new Error("PUSH_SUBSCRIPTIONS_FILE cannot point to backend/.env.");
  }
  const supabaseClient = usesSupabase
    ? new SupabaseRestClient({ supabaseUrl, serviceRoleKey })
    : null;
  const configuredPreviousKey = configuredValue(
    existing.PUSH_STORAGE_ENCRYPTION_KEY_PREVIOUS,
  );
  const preflightCipher = new PushSubscriptionCipher(
    oldCurrentKey,
    configuredPreviousKey || null,
  );
  const localState = await readLocalState(filePath, preflightCipher);
  const supabaseCount = supabaseClient
    ? await verifySupabaseSubscriptions(supabaseClient, preflightCipher)
    : 0;

  const storageMode = usesSupabase ? "supabase" : "local-encrypted-file";
  if (dryRun) {
    return {
      dryRun: true,
      storageMode,
      localSubscriptions: localState?.subscriptions.length ?? 0,
      supabaseSubscriptions: supabaseCount,
    };
  }

  let environmentText = existingText;
  let currentKey = oldCurrentKey;
  let previousKey = configuredPreviousKey;
  if (!previousKey) {
    currentKey = randomBytes(32).toString("base64");
    previousKey = oldCurrentKey;
    environmentText = replaceEnvironmentValues(
      existingText,
      {
        PUSH_STORAGE_ENCRYPTION_KEY: currentKey,
        PUSH_STORAGE_ENCRYPTION_KEY_PREVIOUS: previousKey,
      },
    );
    await writeEnvironmentFile(environmentText);
  }

  const currentCipher = new PushSubscriptionCipher(currentKey);
  const transitionCipher = new PushSubscriptionCipher(
    currentKey,
    previousKey,
  );
  const localSubscriptions = await reencryptLocalStore(
    filePath,
    transitionCipher,
    currentCipher,
  );
  const rotatedSupabaseCount = supabaseClient
    ? await reencryptSupabaseSubscriptions(
        supabaseClient,
        transitionCipher,
        currentCipher,
      )
    : 0;

  await verifyLocalStore(filePath, currentCipher);
  const verifiedSupabaseCount = supabaseClient
    ? await verifySupabaseSubscriptions(supabaseClient, currentCipher)
    : 0;
  if (verifiedSupabaseCount !== rotatedSupabaseCount) {
    throw new Error("Supabase push-subscription verification count changed.");
  }

  const finalizedText = replaceEnvironmentValues(
    environmentText,
    {},
    ["PUSH_STORAGE_ENCRYPTION_KEY_PREVIOUS"],
  );
  await writeEnvironmentFile(finalizedText);

  return {
    dryRun: false,
    storageMode,
    localSubscriptions,
    supabaseSubscriptions: rotatedSupabaseCount,
  };
}

async function readLocalState(filePath, cipher) {
  let serialized;
  try {
    serialized = await readFile(filePath, "utf8");
  } catch (error) {
    if (isMissingFile(error)) {
      return null;
    }
    throw error;
  }
  const state = cipher.decrypt(serialized);
  assertLocalState(state);
  return state;
}

export async function reencryptLocalStore(
  filePath,
  transitionCipher,
  currentCipher,
) {
  const state = await readLocalState(filePath, transitionCipher);
  if (!state) {
    return 0;
  }
  await writeFileAtomically(filePath, currentCipher.encrypt(state));
  return state.subscriptions.length;
}

async function verifyLocalStore(filePath, currentCipher) {
  const state = await readLocalState(filePath, currentCipher);
  return state?.subscriptions.length ?? 0;
}

export async function reencryptSupabaseSubscriptions(
  client,
  transitionCipher,
  currentCipher,
) {
  return forEachSupabaseSubscription(client, async (row) => {
    const subscription = readSupabaseSubscription(row, transitionCipher);
    const encryptedSubscription = currentCipher.encrypt(subscription);
    const updated = await client.request("PATCH", "push_subscriptions", {
      query: {
        id: `eq.${row.id}`,
        select: "id",
      },
      body: { encrypted_subscription: encryptedSubscription },
      prefer: "return=representation",
    });
    if (
      !Array.isArray(updated) ||
      updated.length !== 1 ||
      updated[0].id !== row.id
    ) {
      throw new Error("A Supabase push-subscription row was not updated.");
    }
  });
}

async function verifySupabaseSubscriptions(client, cipher) {
  return forEachSupabaseSubscription(client, (row) => {
    readSupabaseSubscription(row, cipher);
  });
}

async function forEachSupabaseSubscription(client, callback) {
  let offset = 0;
  let total = 0;
  while (true) {
    const rows = await client.request("GET", "push_subscriptions", {
      query: {
        select: "id,endpoint_sha256,encrypted_subscription",
        order: "id.asc",
        limit: String(pageSize),
        offset: String(offset),
      },
    });
    if (!Array.isArray(rows) || rows.some((row) => !isSupabaseRow(row))) {
      throw new Error("Supabase returned invalid push-subscription rows.");
    }
    for (const row of rows) {
      await callback(row);
    }
    total += rows.length;
    if (rows.length < pageSize) {
      return total;
    }
    offset += rows.length;
  }
}

function readSupabaseSubscription(row, cipher) {
  const subscription = cipher.decrypt(row.encrypted_subscription);
  if (
    !isValidPushSubscription(subscription) ||
    hashEndpoint(subscription.endpoint) !== row.endpoint_sha256
  ) {
    throw new Error("A stored Supabase push subscription failed validation.");
  }
  return subscription;
}

function assertLocalState(state) {
  if (
    !state ||
    typeof state !== "object" ||
    !Array.isArray(state.subscriptions) ||
    !Array.isArray(state.notifiedSessionIds)
  ) {
    throw new Error("The local push-subscription store is invalid.");
  }
}

function isSupabaseRow(row) {
  return (
    row &&
    typeof row.id === "string" &&
    uuidPattern.test(row.id) &&
    typeof row.endpoint_sha256 === "string" &&
    /^[0-9a-f]{64}$/.test(row.endpoint_sha256) &&
    typeof row.encrypted_subscription === "string"
  );
}

function hashEndpoint(endpoint) {
  return createHash("sha256").update(endpoint).digest("hex");
}

function configuredValue(value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function isMissingFile(error) {
  return (
    error &&
    typeof error === "object" &&
    "code" in error &&
    error.code === "ENOENT"
  );
}
