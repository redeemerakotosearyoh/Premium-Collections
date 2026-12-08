import { spawnSync } from "node:child_process";
import {
  access,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import net from "node:net";
import {
  pushBaselineExistingSeedSql,
  pushBaselineExistingTablesSql,
  pushBaselinePreservationAssertionsSql,
  pushNotificationWorkflowAssertionsSql,
  pushCancellationAssertionsSql,
  pushCancellationFixtureSql,
} from "./push-cancellation-test-fixture.js";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const migrationDirectory = resolve(root, "supabase/migrations");
const baselineMigration =
  "20261207120000_push_notification_lifecycle_baseline.sql";
const targetMigration = "20261207130000_cancel_ended_live_session_push.sql";
const postgresBin = await findPostgresBin();
const temporaryDirectory = await mkdtemp(
  join(tmpdir(), "premium-collections-push-cancel-"),
);
const dataDirectory = join(temporaryDirectory, "data");
const logFile = join(temporaryDirectory, "postgres.log");
const port = await getFreePort();
const environment = {
  ...process.env,
  PATH: `${postgresBin}${process.env.PATH ? `;${process.env.PATH}` : ""}`,
};
let serverStarted = false;
let serverStopped = false;

function run(executable, args, { input, quiet = false } = {}) {
  const result = spawnSync(join(postgresBin, executable), args, {
    cwd: dirname(join(postgresBin, executable)),
    encoding: "utf8",
    env: environment,
    input,
    stdio: quiet ? "ignore" : undefined,
    windowsHide: true,
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(
      `${executable} exited with ${result.status}:\n${result.stdout ?? ""}${result.stderr ?? ""}`,
    );
  }
  return result.stdout ?? "";
}

try {
  run("initdb.exe", [
    "-D",
    dataDirectory,
    "-U",
    "postgres",
    "--auth-local=trust",
    "--auth-host=trust",
    "--encoding=UTF8",
    "--no-locale",
    "--no-sync",
  ]);
  try {
    run("pg_ctl.exe", [
      "-D",
      dataDirectory,
      "-l",
      logFile,
      "-o",
      `-h 127.0.0.1 -p ${port} -c listen_addresses=127.0.0.1`,
      "-w",
      "start",
    ], { quiet: true });
  } catch (error) {
    const startupLog = await readFile(logFile, "utf8").catch(() =>
      "The temporary PostgreSQL startup log was not created.",
    );
    throw new Error(
      `Could not start the temporary PostgreSQL server: ${startupLog}`,
      { cause: error },
    );
  }
  serverStarted = true;

  const migrationNames = (await readdir(migrationDirectory))
    .filter((name) => /^\d+_.+\.sql$/.test(name))
    .sort();
  const cancellationIndex = migrationNames.indexOf(targetMigration);
  if (cancellationIndex < 0) {
    throw new Error(`Could not find ${targetMigration}.`);
  }

  let sql = `
    create role anon;
    create role authenticated;
    create role service_role;
  `;
  for (const name of migrationNames.slice(0, cancellationIndex)) {
    if (name === baselineMigration) {
      sql += `\n-- Seed the previously deployed push schema shape\n`;
      sql += pushBaselineExistingTablesSql;
      sql += `\n-- Load the exact review-only lifecycle definitions\n`;
      sql += await readFile(
        resolve(
          root,
          "supabase/review/20261130020000_push_notification_delivery_lifecycle.sql",
        ),
        "utf8",
      );
      sql += `\n-- Create pre-existing delivery history through its insert trigger\n`;
      sql += pushBaselineExistingSeedSql;
    }
    sql += `\n-- Apply ${name}\n${await readFile(join(migrationDirectory, name), "utf8")}\n`;
    if (name === baselineMigration) {
      sql += `\n${pushBaselinePreservationAssertionsSql}\n`;
      sql += `\n${pushNotificationWorkflowAssertionsSql}\n`;
    }
  }
  sql += `\n${pushCancellationFixtureSql}\n`;
  sql += `\n-- Apply ${targetMigration}\n`;
  sql += await readFile(join(migrationDirectory, targetMigration), "utf8");
  sql += `\n${pushCancellationAssertionsSql}\n`;
  sql += "\nselect current_setting('server_version');\n";

  const sqlPath = join(temporaryDirectory, "push-cancellation-test.sql");
  await writeFile(sqlPath, sql, { encoding: "utf8", flag: "wx" });
  const output = run("psql.exe", [
    "-X",
    "-v",
    "ON_ERROR_STOP=1",
    "-h",
    "127.0.0.1",
    "-p",
    String(port),
    "-U",
    "postgres",
    "-d",
    "postgres",
    "-A",
    "-t",
    "-f",
    sqlPath,
  ]);
  const serverVersion = output.trim().split(/\r?\n/).pop();
  console.log(
    JSON.stringify(
      {
        engine: "Native PostgreSQL",
        serverVersion,
        migration: targetMigration,
        status: "passed",
        checks: [
          "all earlier active migrations applied in order",
          "baseline adopted review-schema tables and routines without losing seeded history",
          "push enqueue, claim, delivered, retryable, and expired workflows pass",
          "ended-session backfill covers pending, processing, and retryable deliveries",
          "expired, delivered, and permanently failed statuses preserved",
          "lease and completion constraints enforced",
          "session-end trigger completes cancellation",
          "notification markers, deliveries, and audit history retained",
          "RPC signature and execution grants verified",
        ],
      },
      null,
      2,
    ),
  );
} finally {
  if (serverStarted) {
    try {
      run("pg_ctl.exe", [
        "-D",
        dataDirectory,
        "-m",
        "fast",
        "-w",
        "stop",
      ], { quiet: true });
      serverStopped = true;
    } catch (error) {
      console.error(
        `Could not stop the temporary PostgreSQL server; its data was kept at ${dataDirectory}.`,
        error instanceof Error ? error.message : error,
      );
    }
  }
  if (serverStopped || !serverStarted) {
    await rm(temporaryDirectory, { recursive: true, force: true });
  }
}

async function findPostgresBin() {
  const candidates = [
    process.env.POSTGRES_BIN,
    process.env.LOCALAPPDATA
      ? join(process.env.LOCALAPPDATA, "Programs", "PostgreSQL", "17.12", "bin")
      : null,
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      await Promise.all(
        ["initdb.exe", "pg_ctl.exe", "psql.exe"].map((name) =>
          access(join(candidate, name)),
        ),
      );
      return candidate;
    } catch {
      continue;
    }
  }
  throw new Error(
    "Native PostgreSQL tools were not found. Set POSTGRES_BIN to a PostgreSQL bin directory; this test does not fall back to PGlite.",
  );
}

function getFreePort() {
  return new Promise((resolvePort, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port: availablePort } = server.address();
      server.close((error) => {
        if (error) {
          reject(error);
        } else {
          resolvePort(availablePort);
        }
      });
    });
  });
}
