import { randomUUID } from "node:crypto";
import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { createInterface } from "node:readline/promises";

const currentDirectory = dirname(fileURLToPath(import.meta.url));
const envPath = resolve(currentDirectory, "../.env");

export function isSupabaseProjectUrl(value) {
  return getSupabaseProjectReference(value) !== null;
}

export function getSupabaseProjectReference(value) {
  if (typeof value !== "string") {
    return null;
  }
  const match = value.match(/^https:\/\/([a-z0-9]{20})\.supabase\.co\/?$/i);
  return match ? match[1].toLowerCase() : null;
}

export function isSupabaseKeyForRole(value, role) {
  if (typeof value !== "string" || !value.trim()) {
    return false;
  }

  const key = value.trim();
  if (role === "anon" && key.startsWith("sb_publishable_")) {
    return true;
  }
  if (role === "service_role" && key.startsWith("sb_secret_")) {
    return true;
  }

  const parts = key.split(".");
  if (parts.length !== 3 || !parts[1]) {
    return false;
  }
  try {
    const payload = JSON.parse(
      Buffer.from(parts[1], "base64url").toString("utf8"),
    );
    return payload.role === role;
  } catch {
    return false;
  }
}

export function replaceEnvironmentValues(originalText, values) {
  const keys = new Set(Object.keys(values));
  const newline = originalText.includes("\r\n") ? "\r\n" : "\n";
  const lines = originalText.split(/\r?\n/).filter((line) => {
    const key = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/)?.[1];
    return !key || !keys.has(key);
  });
  while (lines.at(-1) === "") {
    lines.pop();
  }

  const entries = Object.entries(values).map(([key, value]) => `${key}=${value}`);
  const separator = lines.some((line) => line.trim()) ? newline + newline : "";
  return `${lines.join(newline)}${separator}${entries.join(newline)}${newline}`;
}

async function configureSupabase() {
  let existingText;
  try {
    existingText = await readFile(envPath, "utf8");
  } catch (error) {
    if (error?.code === "ENOENT") {
      throw new Error(
        "Create backend/.env from backend/.env.example before running this setup.",
      );
    }
    throw error;
  }

  const supabaseUrl = (await readVisibleInput("Supabase project URL: ")).trim();
  const urlProjectReference = getSupabaseProjectReference(supabaseUrl);
  if (!urlProjectReference) {
    throw new Error("Enter a valid HTTPS Supabase project URL.");
  }
  const expectedProjectReference = (
    await readVisibleInput("Owner-approved 20-character project reference: ")
  )
    .trim()
    .toLowerCase();
  if (expectedProjectReference !== urlProjectReference) {
    throw new Error(
      "The Supabase URL does not match the owner-approved project reference.",
    );
  }

  const publishableKey = await readHiddenInput(
    "Supabase publishable key (input hidden): ",
  );
  if (!isSupabaseKeyForRole(publishableKey, "anon")) {
    throw new Error("The publishable key format is invalid.");
  }

  const serviceRoleKey = await readHiddenInput(
    "Supabase service-role/secret key (input hidden): ",
  );
  if (!isSupabaseKeyForRole(serviceRoleKey, "service_role")) {
    throw new Error("The server key format is invalid.");
  }

  if (publishableKey === serviceRoleKey) {
    throw new Error("Use separate publishable and server keys.");
  }

  const confirmed = (
    await readVisibleInput(
      "Save these values to backend/.env? This file is Git-ignored but not encrypted (y/N): ",
    )
  )
    .trim()
    .toLowerCase();
  if (confirmed !== "y" && confirmed !== "yes") {
    console.log("No environment file changes were made.");
    return;
  }

  const updatedText = replaceEnvironmentValues(existingText, {
    SUPABASE_URL: supabaseUrl,
    SUPABASE_EXPECTED_PROJECT_REF: expectedProjectReference,
    SUPABASE_PUBLISHABLE_KEY: publishableKey,
    SUPABASE_SERVICE_ROLE_KEY: serviceRoleKey,
  });
  const temporaryPath = `${envPath}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporaryPath, updatedText, { mode: 0o600 });
    await rename(temporaryPath, envPath);
  } finally {
    await removeTemporaryFile(temporaryPath);
  }

  console.log("Supabase configuration saved to backend/.env.");
  console.log("Key values were not displayed. The CLI login token was not saved.");
}

function readVisibleInput(prompt) {
  if (!process.stdin.isTTY) {
    throw new Error("Run this setup command in an interactive terminal.");
  }
  const readline = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  return readline.question(prompt).finally(() => readline.close());
}

export function readHiddenInput(prompt) {
  if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== "function") {
    throw new Error("Run this setup command in an interactive terminal.");
  }

  return new Promise((resolvePromise, rejectPromise) => {
    let value = "";
    const handleData = (chunk) => {
      for (const character of chunk.toString("utf8")) {
        if (character === "\u0003") {
          finish(new Error("Key entry cancelled."));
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
    if (error?.code !== "ENOENT") {
      throw error;
    }
  }
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (invokedPath && pathToFileURL(invokedPath).href === import.meta.url) {
  configureSupabase().catch((error) => {
    console.error(
      error instanceof Error
        ? error.message
        : "Supabase configuration could not be saved.",
    );
    process.exitCode = 1;
  });
}
