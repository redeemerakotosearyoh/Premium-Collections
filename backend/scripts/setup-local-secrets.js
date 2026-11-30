import bcrypt from "bcryptjs";
import { randomBytes, randomUUID } from "node:crypto";
import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const require = createRequire(import.meta.url);
const webPush = require("web-push");

const currentDirectory = dirname(fileURLToPath(import.meta.url));
const envPath = resolve(currentDirectory, "../.env");
const bcryptCost = 12;

const password = await readHiddenSecret("Developer password (input hidden): ");
const confirmation = await readHiddenSecret("Confirm developer password: ");
if (password !== confirmation) {
  console.error("The entered passwords did not match. No environment file was changed.");
  process.exitCode = 1;
} else if (password.length < 12 || Buffer.byteLength(password, "utf8") > 72) {
  console.error(
    "Use a password of at least 12 characters and no more than 72 UTF-8 bytes. No environment file was changed.",
  );
  process.exitCode = 1;
} else {
  await updateEnvironmentFile(password);
}

async function updateEnvironmentFile(plaintextPassword) {
  let existingText;
  try {
    existingText = await readFile(envPath, "utf8");
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      console.error("Create backend/.env from backend/.env.example before running this setup.");
      process.exitCode = 1;
      return;
    }
    throw error;
  }

  const existing = dotenv.parse(existingText);
  const updates = {
    DEV_ADMIN_USERNAME: "websterdeveloper",
    DEV_ADMIN_PASSWORD_HASH: await bcrypt.hash(plaintextPassword, bcryptCost),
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

  const updatedText = replaceEnvironmentValues(existingText, updates);
  const temporaryPath = `${envPath}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryPath, updatedText, { mode: 0o600 });
    await rename(temporaryPath, envPath);
  } finally {
    await removeTemporaryFile(temporaryPath);
  }

  console.log(
    "Developer password hash and missing local push secrets were saved to backend/.env. Plaintext password was not written.",
  );
  console.log(
    "Replace APP_PUBLIC_ORIGIN and VAPID_SUBJECT with your production HTTPS app URL and contact address before deployment.",
  );
}

function replaceEnvironmentValues(originalText, values) {
  const keys = new Set(Object.keys(values));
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
