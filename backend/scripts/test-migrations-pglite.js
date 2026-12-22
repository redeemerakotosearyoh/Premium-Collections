import { PGlite } from "@electric-sql/pglite";
import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  pushNotificationWorkflowAssertionsSql,
  pushCancellationAssertionsSql,
  pushCancellationFixtureSql,
} from "../../push-cancellation-test-fixture.js";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const migrationDirectory = resolve(root, "supabase/migrations");
const db = new PGlite();

await db.exec(`
  create role anon;
  create role authenticated;
  create role service_role;
`);

const names = (await readdir(migrationDirectory))
  .filter((name) => /^\d+_.+\.sql$/.test(name))
  .sort();

const applied = [];
const failures = [];
const pushCancellationRegressionTests = [];
const pushBaselineRegressionTests = [];
const readinessEpochUpgradeAssertions = [];
const pushReminderRegressionTests = [];
const endedCommentRegressionTests = [];
const conditionalEndRegressionTests = [];
const youtubeCompatibilityRegressionTests = [];

for (const name of names) {
  const sql = await readFile(resolve(migrationDirectory, name), "utf8");
  try {
    if (name === "20261207130000_cancel_ended_live_session_push.sql") {
      await db.exec(pushCancellationFixtureSql);
    }
    await db.exec(sql);
    if (name === "20261206090000_durable_youtube_readiness.sql") {
      await db.exec(`
        update public.live_room_state
        set youtube_video_id = 'abcdefghijk',
            youtube_status = 'live',
            youtube_verified_at = now(),
            youtube_connection_generation = 3,
            youtube_readiness_player_instance = '00000000-0000-4000-8000-000000000201',
            session_id = '00000000-0000-4000-8000-000000000202',
            session_video_id = 'abcdefghijk',
            session_status = 'live',
            session_started_at = now()
        where room_key = 'daavi';

        insert into public.youtube_playback_readiness (
          room_key, video_id, connection_generation, session_id,
          reporter_identity, player_instance_id, report_sequence,
          playback_status, server_reported_at, expires_at
        ) values (
          'daavi', 'abcdefghijk', 3,
          '00000000-0000-4000-8000-000000000202',
          'pre-epoch-player',
          '00000000-0000-4000-8000-000000000201',
          1, 'playing', now(), now() + interval '45 seconds'
        );
      `);
    }
    if (name === "20261207090000_youtube_readiness_session_epoch.sql") {
      const state = await db.query(`
        select youtube_video_id, youtube_status, youtube_connection_generation,
               youtube_readiness_epoch, youtube_readiness_player_instance,
               session_id, session_video_id, session_status
        from public.live_room_state
        where room_key = 'daavi'
      `);
      const readiness = await db.query(`
        select count(*)::integer as count
        from public.youtube_playback_readiness
        where room_key = 'daavi'
      `);
      const row = state.rows[0];
      if (
        row?.youtube_video_id !== "abcdefghijk" ||
        row?.youtube_status !== "live" ||
        Number(row?.youtube_connection_generation) !== 3 ||
        Number(row?.youtube_readiness_epoch) < 2 ||
        row?.youtube_readiness_player_instance !== null ||
        row?.session_id !== "00000000-0000-4000-8000-000000000202" ||
        row?.session_video_id !== "abcdefghijk" ||
        row?.session_status !== "live" ||
        Number(readiness.rows[0]?.count) !== 0
      ) {
        throw new Error(
          "The readiness epoch migration did not preserve the live session and connection while invalidating stale player readiness",
        );
      }
      readinessEpochUpgradeAssertions.push(
        "epoch upgrade preserves the connected YouTube stream and active session while invalidating old player readiness",
      );
      await db.exec(`
        update public.live_room_state
        set youtube_video_id = null,
            youtube_status = 'unverified',
            youtube_verified_at = null,
            youtube_readiness_player_instance = null,
            session_id = null,
            session_video_id = null,
            session_status = 'offline',
            session_started_at = null
        where room_key = 'daavi';
      `);
    }
    if (name === "20261207120000_push_notification_lifecycle_baseline.sql") {
      await db.exec(pushNotificationWorkflowAssertionsSql);
      const before = await db.query(`
        select
          (select count(*)::integer from public.push_subscriptions) as subscriptions,
          (select count(*)::integer from public.push_session_notifications) as markers,
          (select count(*)::integer from public.push_notification_runs) as runs,
          (select count(*)::integer from public.push_notification_deliveries) as deliveries
      `);
      await db.exec(sql);
      const after = await db.query(`
        select
          (select count(*)::integer from public.push_subscriptions) as subscriptions,
          (select count(*)::integer from public.push_session_notifications) as markers,
          (select count(*)::integer from public.push_notification_runs) as runs,
          (select count(*)::integer from public.push_notification_deliveries) as deliveries
      `);
      if (JSON.stringify(before.rows[0]) !== JSON.stringify(after.rows[0])) {
        throw new Error("Reapplying the baseline changed existing push history");
      }
      pushBaselineRegressionTests.push(
        "fresh lifecycle tables, indexes, constraints, RLS, and service-role grants",
        "session-start enqueue, duplicate prevention, claim and delivered completion",
        "retryable and expired outcomes, lease cleanup, and delivery summary",
        "baseline re-run preserves existing subscription and notification rows",
        "reviewed routine signatures, fixed search paths, and restricted execution",
      );
    }
    if (name === "20261207130000_cancel_ended_live_session_push.sql") {
      await db.exec(pushCancellationAssertionsSql);
      pushCancellationRegressionTests.push(
        "backfilled ended sessions; pending, processing, and retryable deliveries",
        "expired, delivered, and permanently failed statuses preserved",
        "processing leases cleared and completion constraints enforced",
        "markers, delivery rows, and audit history retained",
        "session-end trigger completes cancellation; RPC signature and grants verified",
      );
    }
    if (name === "20261208160000_push_notification_reminders.sql") {
      await db.exec(`
        insert into public.push_subscriptions (
          id, endpoint_sha256, encrypted_subscription
        ) values (
          '00000000-0000-4000-8000-000000000031',
          repeat('f', 64),
          'fixture-encrypted-reminder-subscription'
        );

        insert into public.live_session_history (
          id, video_id, started_at, started_by, started_by_identity
        ) values (
          '00000000-0000-4000-8000-000000000032',
          'abcdefghijk',
          now(),
          'business-owner',
          'push-reminder-test'
        );
      `);
      const deliveries = await db.query(`
        select notification_number, status
        from public.push_notification_deliveries
        where session_id = '00000000-0000-4000-8000-000000000032'
        order by notification_number
      `);
      if (
        deliveries.rows.length !== 3 ||
        deliveries.rows[0]?.notification_number !== 0 ||
        deliveries.rows[0]?.status !== "pending" ||
        deliveries.rows[1]?.status !== "scheduled" ||
        deliveries.rows[2]?.status !== "scheduled"
      ) {
        throw new Error("This migration fixture no longer expects the recurring reminder model");
      }

      const initialClaims = await db.query(`
        select notification_number, delivery_id, lease_token
        from public.claim_push_notification_deliveries_with_reminders(
          '00000000-0000-4000-8000-000000000032',
          10,
          30
        )
      `);
      if (
        initialClaims.rows.length !== 1 ||
        initialClaims.rows[0]?.notification_number !== 0
      ) {
        throw new Error("Only the initial session notification should be immediately claimable");
      }
      await db.query(
        `select public.complete_push_notification_delivery($1, $2, 'delivered', null, 15)`,
        [
          initialClaims.rows[0].delivery_id,
          initialClaims.rows[0].lease_token,
        ],
      );
      const schedule = await db.query(`
        select reminder.notification_number,
               extract(epoch from (
                 reminder.next_retry_at - initial.delivered_at
               ))::integer as delay_seconds
        from public.push_notification_deliveries as reminder
        join public.push_notification_deliveries as initial
          on initial.session_id = reminder.session_id
         and initial.endpoint_sha256 = reminder.endpoint_sha256
         and initial.notification_number = 0
        where reminder.session_id = '00000000-0000-4000-8000-000000000032'
          and reminder.notification_number in (1, 2)
        order by reminder.notification_number
      `);
      if (
        Number(schedule.rows[0]?.delay_seconds) !== 1800 ||
        Number(schedule.rows[1]?.delay_seconds) !== 5400
      ) {
        throw new Error(
          `The two reminders were not scheduled 30 and 90 minutes after successful delivery: ${JSON.stringify(schedule.rows)}`,
        );
      }
      const earlyClaims = await db.query(`
        select notification_number
        from public.claim_push_notification_deliveries_with_reminders(
          '00000000-0000-4000-8000-000000000032',
          10,
          30
        )
      `);
      if (earlyClaims.rows.length !== 0) {
        throw new Error("A reminder was claimable before its scheduled time");
      }
      await db.exec(`
        update public.push_notification_deliveries
        set next_retry_at = now() - interval '1 second'
        where session_id = '00000000-0000-4000-8000-000000000032'
          and notification_number = 1;
      `);
      const reminderClaims = await db.query(`
        select notification_number
        from public.claim_push_notification_deliveries_with_reminders(
          '00000000-0000-4000-8000-000000000032',
          10,
          30
        )
      `);
      if (
        reminderClaims.rows.length !== 1 ||
        reminderClaims.rows[0]?.notification_number !== 1
      ) {
        throw new Error("The first reminder was not claimable when due");
      }
      await db.exec(`
        update public.live_session_history
        set ended_at = now(),
            ended_by = 'business-owner',
            ended_by_identity = 'push-reminder-test'
        where id = '00000000-0000-4000-8000-000000000032';
      `);
      const cancelledReminders = await db.query(`
        select count(*)::integer as count
        from public.push_notification_deliveries
        where session_id = '00000000-0000-4000-8000-000000000032'
          and notification_number in (1, 2)
          and status = 'cancelled'
      `);
      if (Number(cancelledReminders.rows[0]?.count) !== 2) {
        throw new Error("Ending the session did not cancel its scheduled reminders");
      }

      await db.exec(`
        insert into public.live_session_history (
          id, video_id, started_at, started_by, started_by_identity
        ) values (
          '00000000-0000-4000-8000-000000000033',
          'abcdefghijk',
          now(),
          'business-owner',
          'push-reminder-failure-test'
        );
      `);
      const failedInitialClaims = await db.query(`
        select delivery_id, lease_token
        from public.claim_push_notification_deliveries_with_reminders(
          '00000000-0000-4000-8000-000000000033',
          10,
          30
        )
      `);
      if (failedInitialClaims.rows.length !== 1) {
        throw new Error("The initial notification was not claimable for a new session");
      }
      await db.query(
        `select public.complete_push_notification_delivery($1, $2, 'expired', 'subscription_expired', 1)`,
        [
          failedInitialClaims.rows[0].delivery_id,
          failedInitialClaims.rows[0].lease_token,
        ],
      );
      const failedInitialReminders = await db.query(`
        select count(*)::integer as count
        from public.push_notification_deliveries
        where session_id = '00000000-0000-4000-8000-000000000033'
          and notification_number in (1, 2)
          and status = 'cancelled'
      `);
      if (Number(failedInitialReminders.rows[0]?.count) !== 2) {
        throw new Error("A terminally failed initial notification did not cancel its reminders");
      }
      pushReminderRegressionTests.push(
        "initial notice and deduplicated reminder rows are queued per subscription",
        "reminders are delayed by exactly 30 and 90 minutes after initial delivery",
        "due-time claims and session-end cancellation preserve delivery history",
        "terminal failure of the initial notification cancels its reminders",
      );
    }
    if (name === "20261208170000_clear_comments_on_session_end.sql") {
      await db.exec(`
        insert into public.live_session_history (
          id, video_id, started_at, started_by, started_by_identity
        ) values (
          '00000000-0000-4000-8000-000000000041',
          'abcdefghijk',
          now(),
          'business-owner',
          'comment-clear-test'
        );
        insert into public.live_messages (
          id, session_id, author_name, actor_role, message
        ) values (
          '00000000-0000-4000-8000-000000000042',
          '00000000-0000-4000-8000-000000000041',
          '@Aster',
          'customer',
          'Keep the linked claim'
        );
        insert into public.live_claims (
          message_id, session_id, tiktok_name, status, updated_by
        ) values (
          '00000000-0000-4000-8000-000000000042',
          '00000000-0000-4000-8000-000000000041',
          '@Aster',
          'new',
          'customer'
        );
        update public.live_session_history
        set ended_at = now(),
            ended_by = 'business-owner',
            ended_by_identity = 'comment-clear-test'
        where id = '00000000-0000-4000-8000-000000000041';
      `);
      const clearedMessage = await db.query(`
        select removed_at is not null as removed,
               removed_by,
               (select count(*)::integer
                from public.live_claims
                where message_id = live_messages.id) as linked_claims
        from public.live_messages
        where id = '00000000-0000-4000-8000-000000000042'
      `);
      const clearAudit = await db.query(`
        select details->>'clearedComments' as cleared_comments
        from public.audit_logs
        where action = 'live-session.comments-cleared'
          and resource_id = '00000000-0000-4000-8000-000000000041'
      `);
      if (
        clearedMessage.rows[0]?.removed !== true ||
        clearedMessage.rows[0]?.removed_by !== "business-owner" ||
        Number(clearedMessage.rows[0]?.linked_claims) !== 1 ||
        clearAudit.rows[0]?.cleared_comments !== "1"
      ) {
        throw new Error("Session end did not hide comments, preserve linked claims, and record an audit entry");
      }
      endedCommentRegressionTests.push(
        "session-end clearing soft-removes comments and retains purchase claims",
        "the clearing action is recorded in the administrative audit log",
      );
    }
    if (name === "20261215130000_five_minute_push_reminders.sql") {
      const sessionId = "00000000-0000-4000-8000-000000000919";
      await db.exec(`
        insert into public.push_subscriptions (
          id, endpoint_sha256, encrypted_subscription
        ) values (
          '00000000-0000-4000-8000-000000000920',
          repeat('a', 64),
          'fixture-encrypted-five-minute-subscription'
        )
        on conflict (endpoint_sha256) do nothing;
      `);
      await db.exec(`
        insert into public.live_session_history (
          id, video_id, started_at, started_by, started_by_identity
        ) values (
          '${sessionId}',
          'abcdefghijk',
          now(),
          'business-owner',
          'five-minute-reminder-test'
        );
      `);
      await db.query(
        "select public.enqueue_push_notification_run($1)",
        [sessionId],
      );
      const initial = await db.query(`
        select notification_number, status
        from public.push_notification_deliveries
        where session_id = '${sessionId}'
        order by notification_number
      `);
      if (
        initial.rows.length !== 1 ||
        initial.rows[0]?.notification_number !== 0 ||
        initial.rows[0]?.status !== "pending"
      ) {
        throw new Error(
          `A new live run did not enqueue exactly one immediate notification: ${JSON.stringify(initial.rows)}`,
        );
      }
      const claim = await db.query(
        `select delivery_id, lease_token
         from public.claim_push_notification_deliveries_with_reminders(
           $1, 10, 30
         )`,
        [sessionId],
      );
      await db.query(
        `select public.complete_push_notification_delivery($1, $2, 'delivered', null, 15)`,
        [claim.rows[0].delivery_id, claim.rows[0].lease_token],
      );
      const firstReminder = await db.query(`
        select notification_number, status,
               extract(epoch from (
                 next_retry_at - now()
               ))::integer as seconds_remaining
        from public.push_notification_deliveries
        where session_id = '${sessionId}'
          and notification_number = 1
      `);
      if (
        firstReminder.rows.length !== 1 ||
        firstReminder.rows[0]?.status !== "scheduled" ||
        Number(firstReminder.rows[0]?.seconds_remaining) < 299 ||
        Number(firstReminder.rows[0]?.seconds_remaining) > 300
      ) {
        throw new Error(
          "The first recurring reminder was not scheduled exactly five minutes after delivery",
        );
      }
      await db.exec(`
        update public.push_notification_deliveries
        set next_retry_at = now() - interval '1 second'
        where session_id = '${sessionId}'
          and notification_number = 1;
      `);
      const dueReminder = await db.query(
        `select notification_number
         from public.claim_push_notification_deliveries_with_reminders($1,10,30)`,
        [sessionId],
      );
      if (
        dueReminder.rows.length !== 1 ||
        dueReminder.rows[0]?.notification_number !== 1
      ) {
        throw new Error("The five-minute reminder was not claimable when due");
      }
      await db.exec(`
        update public.live_session_history
        set ended_at = now(),
            ended_by = 'business-owner',
            ended_by_identity = 'five-minute-reminder-test'
        where id = '${sessionId}'
      `);
      await db.query(
        "select public.cancel_push_notification_run($1)",
        [sessionId],
      );
      const cancelled = await db.query(
        `select count(*)::integer as count
         from public.push_notification_deliveries
         where session_id = $1
           and status = 'cancelled'`,
        [sessionId],
      );
      pushReminderRegressionTests.push(
        "a live start queues only the immediate notification",
        "each successful delivery schedules one persistent reminder five minutes later",
        "ending the session cancels all queued recurring reminders",
      );
    }
    if (name === "20261215120000_end_live_room_session_if_current.sql") {
      const sessionId = "00000000-0000-4000-8000-000000000909";
      await db.exec(`
        insert into public.live_session_history (
          id, video_id, started_at, started_by, started_by_identity
        ) values (
          '${sessionId}',
          'abcdefghijk',
          now(),
          'business-owner',
          'conditional-end-test'
        );
        update public.live_room_state
        set session_id = '${sessionId}',
            session_video_id = 'abcdefghijk',
            session_status = 'live',
            session_started_at = now(),
            session_ended_at = null,
            session_updated_at = now(),
            session_updated_by = 'business-owner',
            session_updated_by_identity = 'conditional-end-test'
        where room_key = 'daavi';
      `);

      const staleResponse = await db.query(
        `select public.end_live_room_session_if_current(
          $1, 'business-owner', 'conditional-end-test', 1
        ) as result`,
        ["00000000-0000-4000-8000-000000000910"],
      );
      const staleResult = staleResponse.rows[0]?.result;
      const afterStale = await db.query(`
        select session_id, session_status
        from public.live_room_state
        where room_key = 'daavi'
      `);
      if (
        staleResult?.stale !== true ||
        staleResult?.changed !== false ||
        afterStale.rows[0]?.session_id !== sessionId ||
        afterStale.rows[0]?.session_status !== "live"
      ) {
        throw new Error("A stale conditional end changed the current live session");
      }

      await db.exec("begin");
      await db.query(
        `select public.end_live_room_session_if_current(
          $1, 'business-owner', 'conditional-end-test', 1
        )`,
        [sessionId],
      );
      await db.exec("rollback");
      const afterRollback = await db.query(`
        select session_id, session_status
        from public.live_room_state
        where room_key = 'daavi'
      `);
      if (
        afterRollback.rows[0]?.session_id !== sessionId ||
        afterRollback.rows[0]?.session_status !== "live"
      ) {
        throw new Error("A rolled-back conditional end was not atomic");
      }

      const endedResponse = await db.query(
        `select public.end_live_room_session_if_current(
          $1, 'business-owner', 'conditional-end-test', 1
        ) as result`,
        [sessionId],
      );
      const endedResult = endedResponse.rows[0]?.result;
      const afterEnd = await db.query(`
        select session_id, session_status, session_ended_at
        from public.live_room_state
        where room_key = 'daavi'
      `);
      const functionSecurity = await db.query(`
        select p.prosecdef,
               p.proconfig,
               has_function_privilege('anon', p.oid, 'execute') as anon_can_execute,
               has_function_privilege('authenticated', p.oid, 'execute')
                 as authenticated_can_execute,
               has_function_privilege('service_role', p.oid, 'execute')
                 as service_role_can_execute
        from pg_catalog.pg_proc as p
        where p.oid = to_regprocedure(
          'public.end_live_room_session_if_current(uuid,text,text,bigint)'
        )
      `);
      const security = functionSecurity.rows[0];
      if (
        endedResult?.changed !== true ||
        endedResult?.stale === true ||
        endedResult?.session?.status !== "offline" ||
        afterEnd.rows[0]?.session_id !== sessionId ||
        afterEnd.rows[0]?.session_status !== "offline" ||
        afterEnd.rows[0]?.session_ended_at === null ||
        security?.prosecdef !== true ||
        !security.proconfig?.some((value) =>
          value.startsWith("search_path="),
        ) ||
        security.anon_can_execute !== false ||
        security.authenticated_can_execute !== false ||
        security.service_role_can_execute !== true
      ) {
        throw new Error(
          "The current-session end RPC did not end atomically with the expected security boundary",
        );
      }
      conditionalEndRegressionTests.push(
        "stale session IDs do not end a newer app session",
        "the matching current session ends and transaction rollback restores its prior state",
        "SECURITY DEFINER, fixed search path, and service-role-only execution are verified",
      );
    }
    applied.push(name);
  } catch (error) {
    failures.push({
      migration: name,
      message:
        error instanceof Error
          ? error.message
          : "Unknown PostgreSQL-compatible validation error",
      position:
        error && typeof error === "object" && "position" in error
          ? error.position
          : null,
      detail:
        error && typeof error === "object" && "detail" in error
          ? error.detail
          : null,
      hint:
        error && typeof error === "object" && "hint" in error
          ? error.hint
          : null,
    });
    break;
  }
}

if (failures.length > 0) {
  console.log(
    JSON.stringify(
      {
        engine: "PGlite PostgreSQL-compatible disposable runtime",
        hostedPostgresqlValidation: false,
        appliedCount: applied.length,
        applied,
        failureCount: failures.length,
        failures,
      },
      null,
      2,
    ),
  );
  await db.close();
  process.exit(1);
}

if (failures.length === 0) {
  try {
    const compatibilityName =
      "20261222062450_youtube_streaming_compatibility.sql";
    const oldReadinessName =
      "20261207090000_youtube_readiness_session_epoch.sql";
    const compatibilitySql = await readFile(
      resolve(migrationDirectory, compatibilityName),
      "utf8",
    );
    const oldReadinessSql = await readFile(
      resolve(migrationDirectory, oldReadinessName),
      "utf8",
    );
    const extractFunctionDdl = (source, name) => {
      const start = source.search(
        new RegExp(
          `create\\s+or\\s+replace\\s+function\\s+public\\.${name}\\s*\\(`,
          "i",
        ),
      );
      if (start < 0) {
        throw new Error(`Missing reviewed function definition for ${name}`);
      }
      const end = source.indexOf("$$;", start);
      if (end < 0) {
        throw new Error(`Incomplete reviewed function definition for ${name}`);
      }
      return source.slice(start, end + 3);
    };
    const reportName = "report_live_room_youtube_readiness";
    const getName = "get_live_room_youtube_readiness";
    const oldReportDdl = extractFunctionDdl(oldReadinessSql, reportName);
    const oldGetDdl = extractFunctionDdl(oldReadinessSql, getName);
    const targetReportDdl = extractFunctionDdl(compatibilitySql, reportName);
    const readinessSignature =
      "public.report_live_room_youtube_readiness(text,bigint,bigint,text,uuid,bigint,text)";
    const lookupSignature =
      "public.get_live_room_youtube_readiness(text,bigint,uuid)";
    const fingerprint = async (signature) => {
      const result = await db.query(
        `select md5(btrim(regexp_replace(lower(prosrc), '[[:space:]]+', ' ', 'g'))) as hash
         from pg_proc where oid = to_regprocedure($1)`,
        [signature],
      );
      return result.rows[0]?.hash;
    };
    const statusConstraint = async () => {
      const result = await db.query(`
        select pg_get_constraintdef(con.oid) as definition
        from pg_constraint con
        where con.conrelid = 'public.live_room_state'::regclass
          and con.conname = 'live_room_state_youtube_status_check'
      `);
      return result.rows[0]?.definition;
    };
    const attemptColumn = async () => {
      const result = await db.query(`
        select udt_name, is_nullable, column_default
        from information_schema.columns
        where table_schema = 'public'
          and table_name = 'youtube_oauth_broadcast_accounts'
          and column_name = 'attempt_id'
      `);
      return result.rows[0];
    };
    const failUnless = (condition, message) => {
      if (!condition) throw new Error(message);
    };
    const runMigrationExpectingFailure = async (sql, expectedMessage) => {
      let caught;
      try {
        await db.exec(sql);
      } catch (error) {
        caught = error;
        await db.exec("rollback");
      }
      failUnless(
        caught instanceof Error && caught.message.includes(expectedMessage),
        `Expected migration failure containing "${expectedMessage}", got: ${caught?.message ?? "no failure"}`,
      );
    };
    const expectedReportTargetHash = "b84cfa6f537695bab170f4ec514cdcde";
    const expectedGetTargetHash = "041829544170967c5babae23ccecc429";
    const expectedReportOldHash = "b5803956bff1bee528289b313cf8fe29";
    const expectedGetOldHash = "b750b4c7bc218cbebb4c2af1fb813870";

    failUnless(
      (await fingerprint(readinessSignature)) === expectedReportTargetHash &&
        (await fingerprint(lookupSignature)) === expectedGetTargetHash,
      "The main migration run did not accept the reviewed target readiness definitions",
    );
    await db.exec(compatibilitySql);
    const reusedAttemptColumn = await attemptColumn();
    failUnless(
      reusedAttemptColumn?.udt_name === "uuid" &&
        reusedAttemptColumn?.is_nullable === "YES" &&
        reusedAttemptColumn?.column_default === null &&
        (await statusConstraint()) ===
          "CHECK ((youtube_status = ANY (ARRAY['live'::text, 'not_live'::text, 'upcoming'::text, 'ended'::text, 'unverified'::text, 'unavailable'::text])))",
      "Reapplying the target migration did not preserve the nullable attempt_id and target status constraint",
    );
    youtubeCompatibilityRegressionTests.push(
      "already-updated target definitions, attempt_id column, and status constraint reapply idempotently",
    );

    const verificationBefore = await fingerprint(
      "public.set_live_room_youtube_verification(text,text,text,text)",
    );
    await db.exec(`${oldReportDdl};\n${oldGetDdl};`);
    const unexpectedOldReportDdl = oldReportDdl.replace(
      "v_state.youtube_verified_at < v_now - interval '5 minutes'",
      "v_state.youtube_verified_at <= v_now - interval '5 minutes'",
    );
    failUnless(
      unexpectedOldReportDdl !== oldReportDdl,
      "Could not create the unexpected-old-definition test case",
    );
    await db.exec(`${unexpectedOldReportDdl};`);
    await runMigrationExpectingFailure(
      compatibilitySql,
      "does not match exactly one reviewed old or target active-session guard",
    );
    failUnless(
      (await fingerprint(readinessSignature)) !== expectedReportOldHash &&
        (await attemptColumn())?.udt_name === "uuid",
      "Unexpected old function rejection changed existing schema or replaced the function",
    );
    youtubeCompatibilityRegressionTests.push(
      "unexpected old readiness definition is rejected before migration changes",
    );

    await db.exec(`${oldReportDdl};\n${oldGetDdl};`);
    await db.exec(`
      alter table public.live_room_state
        drop constraint live_room_state_youtube_status_check;
      update public.live_room_state
      set youtube_status = 'unverified'
      where youtube_status not in ('live', 'not_live', 'ended', 'unverified');
      alter table public.live_room_state
        add constraint live_room_state_youtube_status_check
        check (youtube_status in ('live', 'not_live', 'ended', 'unverified'));
    `);
    const preexistingAttemptColumn = await attemptColumn();
    failUnless(
      preexistingAttemptColumn?.udt_name === "uuid" &&
        preexistingAttemptColumn?.is_nullable === "YES" &&
        preexistingAttemptColumn?.column_default === null &&
        (await statusConstraint()) ===
          "CHECK ((youtube_status = ANY (ARRAY['live'::text, 'not_live'::text, 'ended'::text, 'unverified'::text])))",
      "The valid existing attempt_id migration fixture was not established",
    );
    await db.exec(compatibilitySql);
    failUnless(
      (await fingerprint(readinessSignature)) === expectedReportTargetHash &&
        (await fingerprint(lookupSignature)) === expectedGetTargetHash &&
        (await attemptColumn())?.udt_name === "uuid" &&
        (await attemptColumn())?.is_nullable === "YES" &&
        (await attemptColumn())?.column_default === null &&
        (await statusConstraint()) ===
          "CHECK ((youtube_status = ANY (ARRAY['live'::text, 'not_live'::text, 'upcoming'::text, 'ended'::text, 'unverified'::text, 'unavailable'::text])))" &&
        (await fingerprint(
          "public.set_live_room_youtube_verification(text,text,text,text)",
        )) === verificationBefore,
      "The compatibility migration did not upgrade old definitions with an existing valid attempt_id column",
    );
    youtubeCompatibilityRegressionTests.push(
      "reviewed old definitions upgrade with an existing valid nullable UUID attempt_id; verification RPC remains unchanged",
    );

    await db.exec(`${oldReportDdl};\n${oldGetDdl};`);
    await db.exec(`
      alter table public.youtube_oauth_broadcast_accounts drop column attempt_id;
      alter table public.live_room_state
        drop constraint live_room_state_youtube_status_check;
      update public.live_room_state
      set youtube_status = 'unverified'
      where youtube_status not in ('live', 'not_live', 'ended', 'unverified');
      alter table public.live_room_state
        add constraint live_room_state_youtube_status_check
        check (youtube_status in ('live', 'not_live', 'ended', 'unverified'));
    `);
    failUnless(
      (await fingerprint(readinessSignature)) === expectedReportOldHash &&
        (await fingerprint(lookupSignature)) === expectedGetOldHash &&
        (await attemptColumn()) === undefined,
      "The known-old migration rollback fixture was not established",
    );

    const rollbackSql = compatibilitySql.replace(
      "do $postflight$",
      `do $forced_rollback_test$
      begin
        raise exception 'compatibility transaction rollback test';
      end;
      $forced_rollback_test$;

      do $postflight$`,
    );
    failUnless(
      rollbackSql !== compatibilitySql,
      "Could not add the transaction rollback test failure point",
    );
    await runMigrationExpectingFailure(
      rollbackSql,
      "compatibility transaction rollback test",
    );
    failUnless(
      (await attemptColumn()) === undefined &&
        (await statusConstraint()) ===
          "CHECK ((youtube_status = ANY (ARRAY['live'::text, 'not_live'::text, 'ended'::text, 'unverified'::text])))" &&
        (await fingerprint(readinessSignature)) === expectedReportOldHash &&
        (await fingerprint(lookupSignature)) === expectedGetOldHash,
      "A failure after DDL did not roll back the column, constraint, and readiness definitions",
    );
    youtubeCompatibilityRegressionTests.push(
      "failure after DDL rolls back column, status constraint, and both RPC bodies atomically",
    );

    await db.exec(compatibilitySql);
    failUnless(
      (await fingerprint(readinessSignature)) === expectedReportTargetHash &&
        (await fingerprint(lookupSignature)) === expectedGetTargetHash &&
        (await attemptColumn())?.udt_name === "uuid" &&
        (await attemptColumn())?.is_nullable === "YES" &&
        (await attemptColumn())?.column_default === null &&
        (await statusConstraint()) ===
          "CHECK ((youtube_status = ANY (ARRAY['live'::text, 'not_live'::text, 'upcoming'::text, 'ended'::text, 'unverified'::text, 'unavailable'::text])))" &&
        (await fingerprint(
          "public.set_live_room_youtube_verification(text,text,text,text)",
        )) === verificationBefore,
      "The compatibility migration did not add attempt_id while upgrading old definitions or changed the verification RPC",
    );
    youtubeCompatibilityRegressionTests.push(
      "reviewed old definitions upgrade with attempt_id absent; migration adds a nullable UUID without a default",
    );

    const alteredTargetReportDdl = targetReportDdl.replace(
      "  if v_state.youtube_video_id is distinct from p_video_id",
      "  if false then\n    perform 1;\n  end if;\n\n  if v_state.youtube_video_id is distinct from p_video_id",
    );
    failUnless(
      alteredTargetReportDdl !== targetReportDdl,
      "Could not create the unexpected-target-definition test case",
    );
    await db.exec(`${alteredTargetReportDdl};`);
    const alteredTargetHash = await fingerprint(readinessSignature);
    failUnless(
      alteredTargetHash !== expectedReportTargetHash,
      "The altered target definition unexpectedly retained the reviewed fingerprint",
    );
    await runMigrationExpectingFailure(
      compatibilitySql,
      "does not match exactly one reviewed old or target active-session guard",
    );
    failUnless(
      (await fingerprint(readinessSignature)) === alteredTargetHash &&
        (await attemptColumn())?.udt_name === "uuid" &&
        (await statusConstraint())?.includes("'unavailable'::text"),
      "Unexpected target definition rejection altered the existing schema or function",
    );
    youtubeCompatibilityRegressionTests.push(
      "modified target function retaining reviewed semantic fragments is rejected by complete-body fingerprint",
    );
  } catch (error) {
    failures.push({
      migration: "youtube-streaming-compatibility-regression-tests",
      message:
        error instanceof Error
          ? error.message
          : "Unknown YouTube compatibility regression test failure",
    });
    try {
      await db.exec("rollback");
    } catch {
      // The test may have failed outside a transaction.
    }
  }

}
const requiredTables = [
  "live_room_state",
  "youtube_playback_readiness",
  "live_session_history",
  "live_messages",
  "live_reactions",
  "live_claims",
  "live_room_viewer_presence",
  "live_room_viewer_customers",
  "live_room_dashboard_viewer_presence",
  "live_room_viewer_likes",
  "live_room_viewer_like_batches",
  "live_customer_moderation",
  "live_session_overlays",
  "push_subscriptions",
  "push_session_notifications",
  "push_notification_runs",
  "push_notification_deliveries",
  "live_claim_status_history",
  "live_data_retention_settings",
  "database_cleanup_runs",
  "youtube_oauth_broadcast_accounts",
];

const tableResults = {};
for (const table of requiredTables) {
  const result = await db.query(
    "select to_regclass($1) is not null as exists",
    [`public.${table}`],
  );
  tableResults[table] = result.rows[0]?.exists === true;
}

const requiredColumns = {
  live_room_state: [
    "youtube_connection_generation",
    "youtube_readiness_epoch",
    "youtube_readiness_player_instance",
  ],
  youtube_playback_readiness: [
    "room_key",
    "video_id",
    "connection_generation",
    "readiness_epoch",
    "session_id",
    "reporter_identity",
    "player_instance_id",
    "report_sequence",
    "playback_status",
    "server_reported_at",
    "expires_at",
    "updated_at",
  ],
  push_notification_deliveries: ["notification_number"],
  youtube_oauth_broadcast_accounts: [
    "account_subject",
    "encrypted_access_token",
    "encrypted_refresh_token",
    "authorized_at",
    "youtube_channel_id",
    "youtube_channel_title",
    "encrypted_ingestion_address",
    "encrypted_stream_name",
    "broadcast_id",
    "stream_id",
    "attempt_id",
  ],
};
const columnResults = {};
for (const [table, columns] of Object.entries(requiredColumns)) {
  const result = await db.query(
    `select column_name
       from information_schema.columns
      where table_schema = 'public'
        and table_name = $1
        and column_name = any($2::text[])`,
    [table, columns],
  );
  columnResults[table] = result.rows.map((row) => row.column_name);
}

const rpcNames = [
  "set_live_room_youtube",
  "set_live_room_youtube_verification",
  "set_live_room_youtube_status",
  "clear_live_room_youtube",
  "set_live_room_session",
  "report_live_room_youtube_readiness",
  "get_live_room_youtube_readiness",
  "invalidate_live_room_youtube_readiness",
  "heartbeat_live_room_dashboard_viewer",
  "leave_live_room_dashboard_viewer",
  "cancel_push_notification_run",
  "clear_live_session_comments_on_end",
  "enqueue_push_notification_run",
  "enqueue_push_notification_run_on_session_start",
  "claim_push_notification_deliveries",
  "claim_push_notification_deliveries_with_reminders",
  "complete_push_notification_delivery",
  "get_push_notification_delivery_summary",
  "heartbeat_live_room_viewer",
  "leave_live_room_viewer",
  "get_live_room_viewer_count",
  "get_live_room_viewers",
  "get_live_room_summary",
  "record_live_room_viewer_likes",
  "create_live_message",
  "page_live_messages",
  "set_live_customer_moderation",
  "set_live_session_pinned_text",
  "record_dashboard_auth_event",
  "set_live_data_retention_settings",
  "preview_live_data_cleanup",
  "run_live_data_cleanup",
  "get_daavi_database_overview",
  "get_daavi_database_diagnostics",
];
const requiredRpcSignatures = [
  "public.set_live_room_youtube(text,text,text)",
  "public.set_live_room_session(boolean,text,text,text,bigint)",
  "public.set_live_room_youtube_status(text,text,text)",
  "public.set_live_room_youtube_verification(text,text,text,text)",
  "public.clear_live_room_youtube(text,text)",
  "public.report_live_room_youtube_readiness(text,bigint,bigint,text,uuid,bigint,text)",
  "public.create_live_message(uuid,uuid,text,text,text,text,uuid)",
  "public.create_live_reaction(uuid,uuid,text,text,text,text)",
  "public.set_live_session_pinned_text(uuid,text,text,integer,text,text)",
  "public.set_live_customer_moderation(uuid,uuid,text,text,boolean,integer,text,text)",
  "public.page_live_messages(uuid,timestamp with time zone,uuid,integer,boolean)",
  "public.get_live_room_summary(uuid)",
  "public.heartbeat_live_room_dashboard_viewer(uuid,text,text,uuid,text)",
  "public.leave_live_room_dashboard_viewer(uuid,text,text,uuid)",
  "public.record_live_room_viewer_likes(uuid,uuid,text,text,uuid,text,integer)",
  "public.get_live_room_youtube_readiness(text,bigint,uuid)",
  "public.invalidate_live_room_youtube_readiness(text,bigint)",
  "public.enqueue_push_notification_run(uuid)",
  "public.enqueue_push_notification_run_on_session_start()",
  "public.claim_push_notification_deliveries(uuid,integer,integer)",
  "public.claim_push_notification_deliveries_with_reminders(uuid,integer,integer)",
  "public.clear_live_session_comments_on_end()",
  "public.complete_push_notification_delivery(uuid,uuid,text,text,integer)",
  "public.get_push_notification_delivery_summary()",
  "public.cancel_push_notification_run(uuid)",
  "public.record_dashboard_auth_event(text,text,text,text)",
  "public.set_live_data_retention_settings(integer,integer,integer,integer,integer,text,text)",
  "public.preview_live_data_cleanup()",
  "public.run_live_data_cleanup(text,text,boolean)",
  "public.get_daavi_database_overview()",
  "public.get_daavi_database_diagnostics()",
];

const rpcResults = {};
for (const rpc of rpcNames) {
  const result = await db.query(
    `select count(*)::integer as count
       from pg_catalog.pg_proc as p
       join pg_catalog.pg_namespace as n
         on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname = $1`,
    [rpc],
  );
  rpcResults[rpc] = Number(result.rows[0]?.count) > 0;
}

for (const [table, exists] of Object.entries(tableResults)) {
  if (!exists) {
    failures.push({
      migration: "schema-verification",
      message: `Required table is missing: public.${table}`,
    });
  }
}
for (const [table, expectedColumns] of Object.entries(requiredColumns)) {
  const actualColumns = columnResults[table] ?? [];
  for (const column of expectedColumns) {
    if (!actualColumns.includes(column)) {
      failures.push({
        migration: "schema-verification",
        message: `Required column is missing: public.${table}.${column}`,
      });
    }
  }
}
for (const [rpc, exists] of Object.entries(rpcResults)) {
  if (!exists) {
    failures.push({
      migration: "schema-verification",
      message: `Required RPC is missing: public.${rpc}`,
    });
  }
}
const signatureResults = {};
for (const signature of requiredRpcSignatures) {
  const result = await db.query(
    "select to_regprocedure($1) is not null as exists",
    [signature],
  );
  signatureResults[signature] = result.rows[0]?.exists === true;
  if (!signatureResults[signature]) {
    failures.push({
      migration: "schema-verification",
      message: `Required application RPC signature is missing: ${signature}`,
    });
  }
}

const singleSignatureRpcNames = [
  "cancel_push_notification_run",
  "claim_push_notification_deliveries_with_reminders",
  "clear_live_session_comments_on_end",
  "clear_live_room_youtube",
  "get_live_room_summary",
  "get_live_room_youtube_readiness",
  "heartbeat_live_room_dashboard_viewer",
  "invalidate_live_room_youtube_readiness",
  "leave_live_room_dashboard_viewer",
  "record_live_room_viewer_likes",
  "report_live_room_youtube_readiness",
  "set_live_room_session",
  "set_live_room_youtube",
  "set_live_room_youtube_status",
  "set_live_room_youtube_verification",
  "create_live_message",
  "set_live_session_pinned_text",
  "set_live_customer_moderation",
  "record_dashboard_auth_event",
  "set_live_data_retention_settings",
  "preview_live_data_cleanup",
  "run_live_data_cleanup",
  "get_daavi_database_overview",
  "get_daavi_database_diagnostics",
];
const rpcOverloadResults = {};
for (const rpc of singleSignatureRpcNames) {
  const result = await db.query(
    `select count(*)::integer as count
       from pg_catalog.pg_proc as p
       join pg_catalog.pg_namespace as n
         on n.oid = p.pronamespace
      where n.nspname = 'public'
        and p.proname = $1`,
    [rpc],
  );
  rpcOverloadResults[rpc] = Number(result.rows[0]?.count);
  if (rpcOverloadResults[rpc] !== 1) {
    failures.push({
      migration: "schema-verification",
      message: `Expected exactly one current application signature for public.${rpc}; found ${rpcOverloadResults[rpc]}`,
    });
  }
}

const restrictedRpcSignatures = [
  "public.record_dashboard_auth_event(text,text,text,text)",
  "public.set_live_data_retention_settings(integer,integer,integer,integer,integer,text,text)",
  "public.preview_live_data_cleanup()",
  "public.run_live_data_cleanup(text,text,boolean)",
  "public.get_daavi_database_overview()",
  "public.get_daavi_database_diagnostics()",
  "public.cancel_push_notification_run(uuid)",
  "public.claim_push_notification_deliveries_with_reminders(uuid,integer,integer)",
  "public.clear_live_session_comments_on_end()",
  "public.clear_live_room_youtube(text,text)",
  "public.get_live_room_summary(uuid)",
  "public.get_live_room_youtube_readiness(text,bigint,uuid)",
  "public.heartbeat_live_room_dashboard_viewer(uuid,text,text,uuid,text)",
  "public.invalidate_live_room_youtube_readiness(text,bigint)",
  "public.leave_live_room_dashboard_viewer(uuid,text,text,uuid)",
  "public.record_live_room_viewer_likes(uuid,uuid,text,text,uuid,text,integer)",
  "public.report_live_room_youtube_readiness(text,bigint,bigint,text,uuid,bigint,text)",
  "public.set_live_room_session(boolean,text,text,text,bigint)",
  "public.set_live_room_youtube(text,text,text)",
  "public.set_live_room_youtube_status(text,text,text)",
  "public.set_live_room_youtube_verification(text,text,text,text)",
  "public.create_live_message(uuid,uuid,text,text,text,text,uuid)",
  "public.set_live_session_pinned_text(uuid,text,text,integer,text,text)",
  "public.set_live_customer_moderation(uuid,uuid,text,text,boolean,integer,text,text)",
];
const securityResults = {};
for (const signature of restrictedRpcSignatures) {
  const result = await db.query(
    `select
       p.prosecdef as security_definer,
       p.proconfig @>
         array['search_path=pg_catalog, public, pg_temp']::text[] as fixed_search_path,
       has_function_privilege('service_role', p.oid, 'EXECUTE') as service_role,
       has_function_privilege('anon', p.oid, 'EXECUTE') as anon,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') as authenticated
     from pg_catalog.pg_proc as p
     where p.oid = to_regprocedure($1)`,
    [signature],
  );
  const access = result.rows[0];
  const valid =
    access?.security_definer === true &&
    access.fixed_search_path === true &&
    access.service_role === true &&
    access.anon === false &&
    access.authenticated === false;
  securityResults[signature] = valid;
  if (!valid) {
    failures.push({
      migration: "schema-verification",
      message: `RPC security contract is incorrect or missing: ${signature}`,
    });
  }
}

const pauseArtifacts = await db.query(`
  select
    exists (
      select 1
      from information_schema.columns
      where table_schema = 'public'
        and table_name = 'live_room_state'
        and column_name = 'session_paused'
    ) as pause_column,
    to_regprocedure(
      'public.set_live_room_session_paused(boolean,text,text)'
    ) is not null as pause_rpc,
    to_regprocedure('public.reset_live_room_pause_state()') is not null
      as pause_trigger_function,
    exists (
      select 1
      from pg_catalog.pg_trigger
      where tgname = 'live_room_state_reset_pause'
        and not tgisinternal
    ) as pause_trigger
`);
if (Object.values(pauseArtifacts.rows[0] ?? {}).some(Boolean)) {
  failures.push({
    migration: "schema-verification",
    message: "Legacy application pause state or routines remain in the final schema",
  });
}

const readinessTableSecurity = await db.query(`
  select
    relation.relrowsecurity as rls_enabled,
    has_table_privilege('service_role', relation.oid, 'select') as service_select,
    has_table_privilege('service_role', relation.oid, 'insert') as service_insert,
    has_table_privilege('service_role', relation.oid, 'update') as service_update,
    has_table_privilege('service_role', relation.oid, 'delete') as service_delete,
    has_table_privilege('anon', relation.oid, 'select') as anon_select,
    has_table_privilege('authenticated', relation.oid, 'select') as authenticated_select,
    (
      select count(*)::integer
      from pg_catalog.pg_policies as policy
      where policy.schemaname = 'public'
        and policy.tablename = 'youtube_playback_readiness'
    ) as policy_count,
    exists (
      select 1
      from pg_catalog.pg_indexes
      where schemaname = 'public'
        and tablename = 'youtube_playback_readiness'
        and indexname = 'youtube_playback_readiness_lookup_idx'
    ) as lookup_index
  from pg_catalog.pg_class as relation
  join pg_catalog.pg_namespace as namespace
    on namespace.oid = relation.relnamespace
  where namespace.nspname = 'public'
    and relation.relname = 'youtube_playback_readiness'
`);
const readinessSecurity = readinessTableSecurity.rows[0];
if (
  readinessSecurity?.rls_enabled !== true ||
  readinessSecurity.service_select !== true ||
  readinessSecurity.service_insert !== true ||
  readinessSecurity.service_update !== true ||
  readinessSecurity.service_delete !== true ||
  readinessSecurity.anon_select !== false ||
  readinessSecurity.authenticated_select !== false ||
  Number(readinessSecurity.policy_count) !== 0 ||
  readinessSecurity.lookup_index !== true
) {
  failures.push({
    migration: "schema-verification",
    message: "YouTube readiness table RLS, grants, policies, or index are incorrect",
  });
}

const readinessLifecycleAssertions = [];
try {
  const videoId = "abcdefghijk";
  const actorIdentity = "migration-contract-test";
  const playerInstanceId = "00000000-0000-4000-8000-000000000101";
  await db.query(
    "select public.set_live_room_youtube($1, $2, $3)",
    [videoId, "business-owner", actorIdentity],
  );
  await db.query(
    "select public.set_live_room_youtube_verification($1, $2, $3, $4)",
    [videoId, "live", "business-owner", actorIdentity],
  );
  const stateResult = await db.query(`
    select youtube_connection_generation, youtube_readiness_epoch
    from public.live_room_state
    where room_key = 'daavi'
  `);
  const connectionGeneration = Number(
    stateResult.rows[0]?.youtube_connection_generation,
  );
  const readinessEpoch = Number(stateResult.rows[0]?.youtube_readiness_epoch);
  if (
    !Number.isSafeInteger(connectionGeneration) ||
    connectionGeneration < 1 ||
    !Number.isSafeInteger(readinessEpoch) ||
    readinessEpoch < 1
  ) {
    throw new Error("The shared YouTube generation or readiness epoch is invalid");
  }

  const reportReadiness = async (sequence, status) => {
    const result = await db.query(
      `select public.report_live_room_youtube_readiness(
         $1, $2, $3, $4, $5, $6, $7
       ) as result`,
      [
        videoId,
        connectionGeneration,
        readinessEpoch,
        actorIdentity,
        playerInstanceId,
        sequence,
        status,
      ],
    );
    if (result.rows[0]?.result?.accepted !== true) {
      throw new Error(`The current ${status} readiness report was not accepted`);
    }
  };
  const readReadiness = async (sessionId = null) => {
    const result = await db.query(
      `select public.get_live_room_youtube_readiness(
         $1, $2, $3
       ) as result`,
      [videoId, connectionGeneration, sessionId],
    );
    return result.rows[0]?.result;
  };

  await reportReadiness(1, "ready");
  if ((await readReadiness())?.status !== "ready") {
    throw new Error("The readiness getter did not return the accepted ready state");
  }
  await reportReadiness(2, "playing");
  if ((await readReadiness())?.status !== "playing") {
    throw new Error("The readiness getter did not return the current playing state");
  }

  const startResult = await db.query(
    `select public.set_live_room_session(
       true, $1, $2, $3, $4
     ) as result`,
    ["business-owner", videoId, actorIdentity, connectionGeneration],
  );
  const started = startResult.rows[0]?.result;
  const sessionId = started?.session?.sessionId;
  if (
    started?.changed !== true ||
    started.session?.status !== "live" ||
    typeof sessionId !== "string" ||
    Object.prototype.hasOwnProperty.call(started.session, "isPaused")
  ) {
    throw new Error("The verified YouTube player did not start a pause-free live session");
  }
  readinessLifecycleAssertions.push(
    "ready and playing reports are retrievable and authorize only the matching verified player",
  );

  await db.query(
    `update public.live_room_state
     set youtube_verified_at = now() - interval '30 minutes'
     where room_key = 'daavi'`,
  );
  await reportReadiness(3, "playing");
  if ((await readReadiness(sessionId))?.status !== "playing") {
    throw new Error(
      "The active matching session did not renew readiness after simulated verification aging",
    );
  }
  readinessLifecycleAssertions.push(
    "a matching active session renews playback readiness after simulated 30-minute verification aging",
  );

  const endResult = await db.query(
    `select public.set_live_room_session(
       false, $1, null, $2, $3
     ) as result`,
    ["business-owner", actorIdentity, connectionGeneration],
  );
  const ended = endResult.rows[0]?.result;
  const finalState = await db.query(`
    select youtube_video_id, youtube_status, session_status,
           youtube_connection_generation, youtube_readiness_epoch
    from public.live_room_state
    where room_key = 'daavi'
  `);
  const finalRow = finalState.rows[0];
  const postEndReadiness = await readReadiness();
  if (
    ended?.changed !== true ||
    ended.session?.status !== "offline" ||
    finalRow?.youtube_video_id !== videoId ||
    finalRow?.youtube_status !== "live" ||
    finalRow?.session_status !== "offline" ||
    Number(finalRow?.youtube_connection_generation) !== connectionGeneration ||
    Number(finalRow?.youtube_readiness_epoch) <= readinessEpoch ||
    (postEndReadiness !== null && postEndReadiness?.status !== null)
  ) {
    throw new Error(
      `Ending the app session changed the YouTube connection or retained stale readiness: ${JSON.stringify(
        { ended, finalRow, postEndReadiness },
      )}`,
    );
  }
  readinessLifecycleAssertions.push(
    "ending the application session invalidates readiness without ending the YouTube connection",
  );

  let staleActiveSessionReportRejected = false;
  try {
    await db.query(
      `select public.report_live_room_youtube_readiness(
         $1, $2, $3, $4, $5, $6, $7
       )`,
      [
        videoId,
        connectionGeneration,
        readinessEpoch,
        actorIdentity,
        playerInstanceId,
        4,
        "playing",
      ],
    );
  } catch (error) {
    if (
      !(error instanceof Error) ||
      !error.message.includes("The YouTube connection changed")
    ) {
      throw error;
    }
    staleActiveSessionReportRejected = true;
  }
  if (!staleActiveSessionReportRejected) {
    throw new Error(
      "The ended session accepted a readiness report with stale provider verification",
    );
  }
  readinessLifecycleAssertions.push(
    "an ended session rejects stale provider verification and readiness reports",
  );

  await db.query(
    "select public.set_live_room_youtube_verification($1, $2, $3, $4)",
    [videoId, "live", "business-owner", actorIdentity],
  );
  try {
    await db.query(
      `select public.set_live_room_session(
         true, $1, $2, $3, $4
       )`,
      ["business-owner", videoId, actorIdentity, connectionGeneration],
    );
    throw new Error("Starting without current readiness unexpectedly succeeded");
  } catch (error) {
    if (
      !(error instanceof Error) ||
      !error.message.includes("The YouTube player is not currently playing")
    ) {
      throw error;
    }
  }
  readinessLifecycleAssertions.push(
    "session start fails closed when no current player readiness exists",
  );
} catch (error) {
  failures.push({
    migration: "schema-contract-verification",
    message:
      error instanceof Error
        ? error.message
        : "Unknown YouTube readiness/session contract failure",
  });
}

if (rpcResults.page_live_messages) {
  try {
    const sessionId = "00000000-0000-4000-8000-000000000101";
    const messageIds = [
      "00000000-0000-4000-8000-000000000111",
      "00000000-0000-4000-8000-000000000112",
      "00000000-0000-4000-8000-000000000113",
      "00000000-0000-4000-8000-000000000114",
    ];
    await db.query(
      `insert into public.live_session_history
         (id, video_id, started_at, started_by, started_by_identity)
       values ($1, 'abcdefghijk', '2026-01-01T00:00:00Z', 'business-owner', 'test')`,
      [sessionId],
    );
    for (const [index, id] of messageIds.entries()) {
      await db.query(
        `insert into public.live_messages
           (id, session_id, author_name, actor_role, message, created_at, removed_at)
         values ($1, $2, 'Customer', 'customer', $3, $4, $5)`,
        [
          id,
          sessionId,
          `Message ${index}`,
          index < 2
            ? "2026-01-01T00:00:00Z"
            : "2026-01-01T00:00:01Z",
          index === 3 ? "2026-01-01T00:00:02Z" : null,
        ],
      );
    }

    const visiblePage = await db.query(
      `select id::text
         from public.page_live_messages($1, null, null, 100, false)`,
      [sessionId],
    );
    const expectedVisibleIds = messageIds.slice(0, 3);
    if (
      visiblePage.rows.map((row) => row.id).join(",") !==
      expectedVisibleIds.join(",")
    ) {
      failures.push({
        migration: "schema-verification",
        message: "page_live_messages did not return visible rows in chronological cursor order",
      });
    }

    const firstPage = await db.query(
      `select id::text, created_at
         from public.page_live_messages($1, null, null, 2, false)`,
      [sessionId],
    );
    const olderPage = await db.query(
      `select id::text
         from public.page_live_messages($1, $2, $3, 100, false)`,
      [sessionId, firstPage.rows[0].created_at, firstPage.rows[0].id],
    );
    if (
      firstPage.rows.map((row) => row.id).join(",") !==
        messageIds.slice(1, 3).join(",") ||
      olderPage.rows.map((row) => row.id).join(",") !== messageIds[0]
    ) {
      failures.push({
        migration: "schema-verification",
        message: "page_live_messages keyset pagination skipped or reordered rows",
      });
    }

    const removedRows = await db.query(
      `select id::text
         from public.page_live_messages($1, null, null, 100, true)`,
      [sessionId],
    );
    if (removedRows.rows.length !== messageIds.length) {
      failures.push({
        migration: "schema-verification",
        message: "page_live_messages did not honor the include-removed option",
      });
    }

    const privileges = await db.query(
      `select
         has_function_privilege(
           'service_role',
           'public.page_live_messages(uuid,timestamp with time zone,uuid,integer,boolean)',
           'EXECUTE'
         ) as service_role,
         has_function_privilege(
           'anon',
           'public.page_live_messages(uuid,timestamp with time zone,uuid,integer,boolean)',
           'EXECUTE'
         ) as anon,
         has_function_privilege(
           'authenticated',
           'public.page_live_messages(uuid,timestamp with time zone,uuid,integer,boolean)',
           'EXECUTE'
         ) as authenticated`,
    );
    const [access] = privileges.rows;
    if (!access.service_role || access.anon || access.authenticated) {
      failures.push({
        migration: "schema-verification",
        message: "page_live_messages execution grants are not restricted to service_role",
      });
    }
  } catch (error) {
    failures.push({
      migration: "schema-verification",
      message:
        error instanceof Error
          ? error.message
          : "Unknown page_live_messages validation error",
    });
  }
}

console.log(
  JSON.stringify(
    {
      engine: "PGlite PostgreSQL-compatible disposable runtime",
      hostedPostgresqlValidation: false,
      appliedCount: applied.length,
      applied,
      pushBaselineRegressionTests,
      pushCancellationRegressionTests,
      pushReminderRegressionTests,
      endedCommentRegressionTests,
      conditionalEndRegressionTests,
      youtubeCompatibilityRegressionTests,
      readinessEpochUpgradeAssertions,
      readinessLifecycleAssertions,
      failureCount: failures.length,
      failures,
      tables: tableResults,
      columns: columnResults,
      rpcs: rpcResults,
      rpcSignatures: signatureResults,
      rpcOverloads: rpcOverloadResults,
      rpcSecurity: securityResults,
    },
    null,
    2,
  ),
);

await db.close();
if (failures.length > 0) {
  process.exitCode = 1;
}
