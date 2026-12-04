import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { readHiddenInput } from "./setup-supabase-config.js";

const currentDirectory = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(currentDirectory, "../..");

export function spawnSupabaseDatabaseLint(
  password,
  spawn = spawnSync,
) {
  if (typeof password !== "string" || password.length === 0) {
    throw new Error("A database password is required.");
  }

  return spawn(
    "supabase",
    ["db", "lint", "--remote"],
    {
      cwd: projectRoot,
      env: { ...process.env, SUPABASE_DB_PASSWORD: password },
      stdio: "inherit",
    },
  );
}

async function run() {
  let password = "";
  try {
    password = await readHiddenInput(
      "Supabase database password (input hidden; not saved): ",
    );
    if (!password) {
      throw new Error("A database password is required.");
    }

    const result = spawnSupabaseDatabaseLint(password);
    if (result.error) {
      throw new Error("Could not run the Supabase CLI.");
    }
    process.exitCode = result.status ?? 1;
  } catch (error) {
    console.error(
      error instanceof Error
        ? error.message
        : "Supabase database lint could not be run.",
    );
    process.exitCode = 1;
  } finally {
    password = "";
  }
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (invokedPath && pathToFileURL(invokedPath).href === import.meta.url) {
  await run();
}
