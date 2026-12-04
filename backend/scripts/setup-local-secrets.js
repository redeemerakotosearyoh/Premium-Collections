import bcrypt from "bcryptjs";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const require = createRequire(import.meta.url);
const webPush = require("web-push");

const currentDirectory = dirname(fileURLToPath(import.meta.url));
const envPath = resolve(currentDirectory, "../.env");
const bcryptCost = 12;

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  if (process.argv.includes("--rotate-session-secret")) {
    await rotateSessionSecret();
  } else if (process.argv.includes("--reset-owner-password")) {
    await resetOwnerPassword();
  } else if (process.argv.includes("--migrate-owner-password")) {
    await migrateOwnerPassword();
  } else {
    await main();
  }
}

async function main() {
  const existingText = await readExistingEnvironmentFile();
  if (existingText === null) {
    return;
  }
  const existing = dotenv.parse(existingText);

  const ownerPassword = await getOwnerPasswordForSetup(existing);
  if (ownerPassword === null) {
    process.exitCode = 1;
    return;
  }
  const developerPassword = await readAndConfirmPassword(
    "Developer password (input hidden): ",
    "Confirm developer password: ",
  );
  if (developerPassword === null) {
    process.exitCode = 1;
    return;
  }

  const ownerPasswordHash = await resolveBusinessOwnerPasswordHash(
    existing,
    ownerPassword,
  );
  await updateEnvironmentFile(
    existingText,
    existing,
    ownerPasswordHash,
    developerPassword,
  );
}

async function readExistingEnvironmentFile() {
  try {
    return await readFile(envPath, "utf8");
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      console.error("Create backend/.env from backend/.env.example before running this setup.");
      return null;
    }
    throw error;
  }
}

async function migrateOwnerPassword() {
  const existingText = await readExistingEnvironmentFile();
  if (existingText === null) {
    process.exitCode = 1;
    return;
  }
  const updatedText = await migrateOwnerPasswordEnvironment(existingText);
  await writeEnvironmentFile(updatedText);
  console.log(
    "The Owner password is now bcrypt-hashed in backend/.env; plaintext was removed and the password was unchanged.",
  );
}

async function rotateSessionSecret() {
  const existingText = await readExistingEnvironmentFile();
  if (existingText === null) {
    process.exitCode = 1;
    return;
  }

  await writeEnvironmentFile(rotateSessionSecretEnvironment(existingText));
  console.log(
    "The session-signing secret was rotated. Restart the backend to invalidate existing sessions.",
  );
}

async function resetOwnerPassword() {
  const existingText = await readExistingEnvironmentFile();
  if (existingText === null) {
    process.exitCode = 1;
    return;
  }

  const password = await readAndConfirmPassword(
    "New business-owner password (input hidden): ",
    "Confirm new business-owner password: ",
  );
  if (password === null) {
    process.exitCode = 1;
    return;
  }

  const updatedText = await resetOwnerPasswordEnvironment(
    existingText,
    password,
  );
  await writeEnvironmentFile(updatedText);
  console.log(
    "The Owner password was reset. Only its bcrypt hash was saved; plaintext was not written.",
  );
}

export async function migrateOwnerPasswordEnvironment(existingText) {
  const existing = dotenv.parse(existingText);
  const ownerPasswordHash = await resolveBusinessOwnerPasswordHash(existing);
  return replaceEnvironmentValues(
    existingText,
    { DEV_AUTH_PASSWORD_HASH: ownerPasswordHash },
    ["DEV_AUTH_PASSWORD"],
  );
}

async function getOwnerPasswordForSetup(existing) {
  if (isStrongBcryptHash(existing.DEV_AUTH_PASSWORD_HASH)) {
    return existing.DEV_AUTH_PASSWORD_HASH;
  }
  if (
    typeof existing.DEV_AUTH_PASSWORD === "string" &&
    existing.DEV_AUTH_PASSWORD.length > 0 &&
    !isPlaceholderPassword(existing.DEV_AUTH_PASSWORD)
  ) {
    if (Buffer.byteLength(existing.DEV_AUTH_PASSWORD, "utf8") > 72) {
      throw new Error(
        "The existing Owner password exceeds bcrypt's 72-byte limit. No environment file was changed.",
      );
    }
    return existing.DEV_AUTH_PASSWORD;
  }

  return readAndConfirmPassword(
    "Business-owner password (input hidden): ",
    "Confirm business-owner password: ",
  );
}

async function readAndConfirmPassword(prompt, confirmationPrompt) {
  const password = await readHiddenSecret(prompt);
  const confirmation = await readHiddenSecret(confirmationPrompt);
  if (password !== confirmation) {
    console.error("The entered passwords did not match. No environment file was changed.");
    return null;
  }
  if (password.length < 12 || Buffer.byteLength(password, "utf8") > 72) {
    console.error(
      "Use a password of at least 12 characters and no more than 72 UTF-8 bytes. No environment file was changed.",
    );
    return null;
  }
  return password;
}

export async function resetOwnerPasswordEnvironment(existingText, password) {
  if (
    typeof password !== "string" ||
    password.length < 12 ||
    Buffer.byteLength(password, "utf8") > 72
  ) {
    throw new Error(
      "Use an Owner password of at least 12 characters and no more than 72 UTF-8 bytes.",
    );
  }

  return replaceEnvironmentValues(
    existingText,
    { DEV_AUTH_PASSWORD_HASH: await bcrypt.hash(password, bcryptCost) },
    ["DEV_AUTH_PASSWORD"],
  );
}

export function rotateSessionSecretEnvironment(existingText) {
  return replaceEnvironmentValues(existingText, {
    DEV_SESSION_SECRET: randomBytes(32).toString("base64url"),
  });
}

export async function resolveBusinessOwnerPasswordHash(
  existing,
  promptedPassword = null,
) {
  if (isStrongBcryptHash(existing.DEV_AUTH_PASSWORD_HASH)) {
    return existing.DEV_AUTH_PASSWORD_HASH;
  }

  const legacyPassword = existing.DEV_AUTH_PASSWORD;
  if (
    typeof legacyPassword === "string" &&
    legacyPassword.length > 0 &&
    !isPlaceholderPassword(legacyPassword)
  ) {
    if (Buffer.byteLength(legacyPassword, "utf8") > 72) {
      throw new Error(
        "The existing Owner password exceeds bcrypt's 72-byte limit. No environment file was changed.",
      );
    }
    return bcrypt.hash(legacyPassword, bcryptCost);
  }

  if (
    typeof promptedPassword !== "string" ||
    promptedPassword.length < 12 ||
    Buffer.byteLength(promptedPassword, "utf8") > 72
  ) {
    throw new Error("A valid Owner password is required. No environment file was changed.");
  }
  return bcrypt.hash(promptedPassword, bcryptCost);
}

async function updateEnvironmentFile(
  existingText,
  existing,
  ownerPasswordHash,
  developerPassword,
) {
  const updates = {
    DEV_AUTH_PASSWORD_HASH: ownerPasswordHash,
    DEV_ADMIN_USERNAME: "websterdeveloper",
    DEV_ADMIN_PASSWORD_HASH: await bcrypt.hash(developerPassword, bcryptCost),
    DEV_SESSION_SECRET:
      existing.DEV_SESSION_SECRET?.length >= 32 &&
      !existing.DEV_SESSION_SECRET.startsWith("replace-")
        ? existing.DEV_SESSION_SECRET
        : randomBytes(32).toString("base64url"),
    APP_PUBLIC_ORIGIN:
      existing.APP_PUBLIC_ORIGIN &&
      !existing.APP_PUBLIC_ORIGIN.includes("replace-with")
        ? existing.APP_PUBLIC_ORIGIN
        : "http://localhost:5173",
    VAPID_SUBJECT:
      existing.VAPID_SUBJECT &&
      !existing.VAPID_SUBJECT.includes("replace-with")
        ? existing.VAPID_SUBJECT
        : "mailto:notifications@example.com",
    PUSH_STORAGE_ENCRYPTION_KEY:
      existing.PUSH_STORAGE_ENCRYPTION_KEY &&
      Buffer.from(existing.PUSH_STORAGE_ENCRYPTION_KEY, "base64").length === 32
        ? existing.PUSH_STORAGE_ENCRYPTION_KEY
        : randomBytes(32).toString("base64"),
  };

  if (
    /^[A-Za-z0-9_-]{80,100}$/.test(existing.VAPID_PUBLIC_KEY ?? "") &&
    /^[A-Za-z0-9_-]{40,60}$/.test(existing.VAPID_PRIVATE_KEY ?? "")
  ) {
    updates.VAPID_PUBLIC_KEY = existing.VAPID_PUBLIC_KEY;
    updates.VAPID_PRIVATE_KEY = existing.VAPID_PRIVATE_KEY;
  } else {
    const vapidKeys = webPush.generateVAPIDKeys();
    updates.VAPID_PUBLIC_KEY = vapidKeys.publicKey;
    updates.VAPID_PRIVATE_KEY = vapidKeys.privateKey;
  }

  const updatedText = replaceEnvironmentValues(existingText, updates, [
    "DEV_AUTH_PASSWORD",
  ]);
  await writeEnvironmentFile(updatedText);
  console.log(
    "Owner and Developer password hashes and missing local push secrets were saved to backend/.env. Plaintext passwords were not written.",
  );
  console.log(
    "Replace APP_PUBLIC_ORIGIN and VAPID_SUBJECT with your production HTTPS app URL and contact address before deployment.",
  );
}

export async function writeEnvironmentFile(updatedText) {
  await writeFileAtomically(envPath, updatedText);
}

export async function writeFileAtomically(path, contents) {
  const temporaryPath = resolve(
    dirname(path),
    `.${basename(path)}.${randomUUID()}.tmp`,
  );
  try {
    await writeFile(temporaryPath, contents, { mode: 0o600 });
    await renameWithRetry(temporaryPath, path);
  } finally {
    await removeTemporaryFile(temporaryPath);
  }
}

async function renameWithRetry(source, destination) {
  const retryableCodes = new Set(["EACCES", "EBUSY", "EPERM"]);
  const maxAttempts = 6;

  for (let attempt = 0; ; attempt += 1) {
    try {
      await rename(source, destination);
      return;
    } catch (error) {
      const code =
        error && typeof error === "object" && "code" in error
          ? error.code
          : null;
      if (!retryableCodes.has(code) || attempt >= maxAttempts - 1) {
        throw error;
      }
      await new Promise((resolvePromise) =>
        setTimeout(resolvePromise, 100 * 2 ** attempt),
      );
    }
  }
}

export function replaceEnvironmentValues(originalText, values, removedKeys = []) {
  const keys = new Set([...Object.keys(values), ...removedKeys]);
  const lines = originalText.split(/\r?\n/).filter((line) => {
    const key = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/)?.[1];
    return !key || !keys.has(key);
  });
  const trimmedLines = lines.filter((line, index) => {
    return line !== "" || lines.slice(0, index).some((entry) => entry !== "");
  });
  const entries = Object.entries(values).map(([key, value]) => `${key}=${value}`);
  return `${trimmedLines.join("\n").trimEnd()}\n${entries.join("\n")}\n`;
}

function isStrongBcryptHash(value) {
  if (typeof value !== "string" || !/^\$2[aby]\$\d\d\$/.test(value)) {
    return false;
  }
  try {
    return bcrypt.getRounds(value) >= bcryptCost;
  } catch {
    return false;
  }
}

function isPlaceholderPassword(value) {
  return value.startsWith("replace-") || value.includes("replace-with");
}

function readHiddenSecret(prompt) {
  if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== "function") {
    throw new Error("Run this setup script in an interactive terminal.");
  }

  return new Promise((resolvePromise, rejectPromise) => {
    let value = "";
    const handleData = (chunk) => {
      for (const character of chunk.toString("utf8")) {
        if (character === "\u0003") {
          finish(new Error("Password entry cancelled."));
          return;
        }
        if (character === "\r" || character === "\n") {
          process.stdout.write("\n");
          finish(null);
          return;
        }
        if (character === "\u0008" || character === "\u007f") {
          if (value.length > 0) {
            value = value.slice(0, -1);
            process.stdout.write("\b \b");
          }
          continue;
        }
        if (character >= " " && character !== "\u007f") {
          value += character;
          process.stdout.write("*");
        }
      }
    };

    function finish(error) {
      process.stdin.removeListener("data", handleData);
      process.stdin.setRawMode(false);
      process.stdin.pause();
      if (error) {
        rejectPromise(error);
      } else {
        resolvePromise(value);
      }
    }

    process.stdout.write(prompt);
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.on("data", handleData);
  });
}

async function removeTemporaryFile(path) {
  try {
    await unlink(path);
  } catch (error) {
    if (!(error && typeof error === "object" && "code" in error && error.code === "ENOENT")) {
      throw error;
    }
  }
}
