import assert from "node:assert/strict";
import test from "node:test";
import {
  getCustomerAutoEntrySessionId,
  getCustomerNotificationTarget,
  isCustomerNotificationTargetStale,
} from "../../src/features/live/customerAutoEntry.ts";

const session = {
  sessionId: "session-current",
  videoId: "abcDEF_1234",
  status: "live",
  readinessEpoch: 1,
  entryVerification: "youtube-confirmed",
  playbackStatus: "playing",
  playbackReady: true,
  startedAt: "2026-01-01T00:00:00.000Z",
  endedAt: null,
  updatedAt: "2026-01-01T00:00:00.000Z",
  updatedBy: "business-owner",
};

function getEntryId(overrides = {}) {
  return getCustomerAutoEntrySessionId({
    session,
    connection: {
      status: "live",
      videoId: session.videoId,
      verifiedAt: new Date().toISOString(),
    },
    customerId: "customer-1",
    lastAutoJoinedSessionId: null,
    isCustomerRoute: true,
    shouldShowInstallLanding: false,
    isEditingCustomerName: false,
    sessionIsLoading: false,
    sessionError: null,
    connectionIsLoading: false,
    connectionError: null,
    ...overrides,
  });
}

test("notification links auto-enter only the matching verified session and video", () => {
  const target = getCustomerNotificationTarget(
    "/live/abcDEF_1234",
    "?sessionId=session-current",
  );

  assert.deepEqual(target, {
    sessionId: "session-current",
    videoId: "abcDEF_1234",
    invalid: false,
  });
  assert.equal(getEntryId({ notificationTarget: target }), "session-current");
});

test("customers already on the waiting interface auto-enter when the session is ready", () => {
  assert.equal(getEntryId(), "session-current");
  assert.equal(getEntryId({ customerId: null }), null);
  assert.equal(
    getEntryId({
      session: { ...session, playbackStatus: "checking", playbackReady: false },
    }),
    null,
  );
});

test("stable live-room invitations resolve the current active session", () => {
  const target = getCustomerNotificationTarget("/live/abcDEF_1234", "");

  assert.deepEqual(target, {
    sessionId: null,
    videoId: "abcDEF_1234",
    invalid: false,
  });
  assert.equal(getEntryId({ notificationTarget: target }), "session-current");
  assert.equal(
    isCustomerNotificationTargetStale(
      target,
      { ...session, videoId: "different_123" },
      false,
      null,
    ),
    true,
  );
});

test("stable live-room invitations remain reusable after leaving", () => {
  const target = getCustomerNotificationTarget("/live/abcDEF_1234", "");

  assert.equal(
    getEntryId({
      notificationTarget: target,
      lastAutoJoinedSessionId: "session-current",
    }),
    null,
  );
  assert.equal(
    getEntryId({
      notificationTarget: target,
      lastAutoJoinedSessionId: null,
    }),
    "session-current",
  );
});

test("notification links cannot auto-enter a different session or broadcast", () => {
  const target = getCustomerNotificationTarget(
    "/live/abcDEF_1234",
    "?sessionId=session-old",
  );

  assert.equal(getEntryId({ notificationTarget: target }), null);
  assert.equal(
    getEntryId({
      notificationTarget: {
        sessionId: "session-current",
        videoId: "wrongVideo_1",
        invalid: false,
      },
    }),
    null,
  );
});

test("invalid and ended notification targets stay in the waiting flow", () => {
  const invalidTarget = getCustomerNotificationTarget(
    "/live/not-a-video-id",
    "?sessionId=session-current",
  );
  const endedSession = { ...session, status: "offline" };

  assert.equal(invalidTarget.invalid, true);
  assert.equal(getEntryId({ notificationTarget: invalidTarget }), null);
  assert.equal(
    isCustomerNotificationTargetStale(
      invalidTarget,
      session,
      false,
      null,
    ),
    true,
  );
  assert.equal(
    isCustomerNotificationTargetStale(
      { sessionId: "session-old", videoId: session.videoId, invalid: false },
      endedSession,
      false,
      null,
    ),
    true,
  );
});

test("notification target parsing ignores ordinary and admin routes", () => {
  assert.equal(getCustomerNotificationTarget("/", ""), null);
  assert.equal(
    getCustomerNotificationTarget("/live/room", "?role=business-owner"),
    null,
  );
});

test("notification target does not weaken verified playback readiness", () => {
  assert.equal(
    getEntryId({
      notificationTarget: {
        sessionId: session.sessionId,
        videoId: session.videoId,
        invalid: false,
      },
      session: { ...session, playbackReady: false },
    }),
    null,
  );
  assert.equal(
    getEntryId({ session: { ...session, isPaused: true } }),
    session.sessionId,
  );
});
