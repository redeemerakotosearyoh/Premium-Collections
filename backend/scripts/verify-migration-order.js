import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const migrationDirectory = resolve(root, "supabase/migrations");
const names = (await readdir(migrationDirectory))
  .filter((name) => /^\d+_.+\.sql$/.test(name))
  .sort();
const candidateMigrationOrder = [
  "20261202090000_youtube_upcoming_broadcasts.sql",
  "20261202140000_live_room_viewer_moderation_identity.sql",
  "20261202150000_live_share_events.sql",
  "20261202160000_live_session_pinned_text_position.sql",
  "20261203010000_live_reaction_rose_rpc.sql",
  "20261204010000_shared_live_pause_control.sql",
  "20261204020000_live_overlay_size_positions_and_timed_mutes.sql",
  "20261206090000_durable_youtube_readiness.sql",
  "20261207090000_youtube_readiness_session_epoch.sql",
  "20261207100000_remove_live_session_pause_state.sql",
  "20261207120000_push_notification_lifecycle_baseline.sql",
  "20261207130000_cancel_ended_live_session_push.sql",
  "20261208090000_live_room_viewer_aggregates.sql",
  "20261208100000_live_message_idempotency.sql",
  "20261208110000_harden_security_definer_routines.sql",
  "20261208120000_live_room_dashboard_viewer_presence.sql",
  "20261208130000_live_room_viewer_like_leaderboard.sql",
  "20261208140000_page_live_messages_rpc.sql",
  "20261208150000_database_control_centre.sql",
  "20261208160000_push_notification_reminders.sql",
  "20261208170000_clear_comments_on_session_end.sql",
  "20261209110000_active_session_youtube_verification.sql",
];
const missingCandidateFiles = candidateMigrationOrder.filter(
  (name) => !names.includes(name),
);
const candidatePositions = candidateMigrationOrder.map((name) =>
  names.indexOf(name),
);
if (
  missingCandidateFiles.length > 0 ||
  candidatePositions.some(
    (position, index) =>
      position < 0 ||
      (index > 0 && position <= candidatePositions[index - 1]),
  )
) {
  throw new Error(
    `Candidate migration dependency order is invalid; missing: ${missingCandidateFiles.join(", ") || "none"}`,
  );
}
const batchConfiguration = JSON.parse(
  await readFile(resolve(root, "supabase/production-migration-batch.json"), "utf8"),
);
const proposedFiles = [
  ...batchConfiguration.excludedFromBatch,
  ...batchConfiguration.migrations,
  ...(batchConfiguration.supplementalRequiredMigrations ?? []),
];
const missingProposedFiles = proposedFiles.filter((name) => !names.includes(name));
if (missingProposedFiles.length > 0) {
  throw new Error(
    `Migration batch references missing local files: ${missingProposedFiles.join(", ")}`,
  );
}
const proposedVersions = new Set(
  proposedFiles.map((name) => {
    if (!/^\d{14}_/.test(name)) {
      throw new Error(`Migration batch has an invalid filename: ${name}`);
    }
    return name.slice(0, 14);
  }),
);

const functionDefinitions = new Map();
for (const name of names) {
  const sql = await readFile(resolve(migrationDirectory, name), "utf8");
  for (const match of sql.matchAll(
    /(?:create|drop)\s+(?:or\s+replace\s+)?function\s+(?:public\.)?([a-z0-9_]+)/gi,
  )) {
    const functionName = match[1].toLowerCase();
    const occurrences = functionDefinitions.get(functionName) ?? [];
    occurrences.push(name);
    functionDefinitions.set(functionName, occurrences);
  }
}

const overlappingFunctions = Object.fromEntries(
  [...functionDefinitions.entries()]
    .filter(([, occurrences]) => new Set(occurrences).size > 1)
    .sort(([left], [right]) => left.localeCompare(right)),
);

const proposed = names.filter((name) => {
  return proposedVersions.has(name.slice(0, 14));
});

console.log(
  JSON.stringify(
    {
      status: "local_order_verified",
      migrationCount: names.length,
      migrations: names,
      candidateMigrationOrder,
      candidateBatchAuthorization: false,
      proposedCount: proposed.length,
      proposed,
      overlappingFunctions,
      reviewOnlyDirectory:
        "supabase/review contains SQL drafts and must not be applied blindly",
    },
    null,
    2,
  ),
);
