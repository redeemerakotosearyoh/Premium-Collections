import assert from "node:assert/strict";
import test from "node:test";
import {
  getCustomerAutoEntrySessionId,
  getCustomerNotificationTarget,
  isCustomerNotificationTargetStale,
} from "../../src/features/live/customerAutoEntry.ts";
import {
  canReportLivePlaybackReadiness,
  canConfirmLiveStartFromPreview,
  isVerifiedLiveConnection,
} from "../../src/features/live/sharedYouTubeConnectionContext.ts";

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
    customerId: "customer-1",
    lastAutoJoinedSessionId: null,
    isCustomerRoute: true,
    shouldShowInstallLanding: false,
    isEditingCustomerName: false,
    sessionIsLoading: false,
    sessionError: null,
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

test("customers auto-enter from the authoritative backend session when playback is verified", () => {
  assert.equal(getEntryId(), "session-current");
  assert.equal(getEntryId({ customerId: null }), null);
  assert.equal(
    getEntryId({
      session: { ...session, playbackStatus: "checking", playbackReady: false },
    }),
    null,
  );
  assert.equal(
    getEntryId({
      session: { ...session, entryVerification: null, playbackReady: false },
    }),
    null,
  );
});

test("stable live-room invitations resolve the current verified session", () => {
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
      { ...session, videoId: "newvideo123" },
      false,
      null,
    ),
    false,
  );
  assert.equal(
    getEntryId({
      notificationTarget: target,
      session: { ...session, sessionId: "session-next", videoId: "newvideo123" },
    }),
    "session-next",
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

test("the canonical stable room link resolves a future active session", () => {
  const target = getCustomerNotificationTarget("/live", "");

  assert.deepEqual(target, {
    sessionId: null,
    videoId: null,
    invalid: false,
  });
  assert.equal(
    getEntryId({
      notificationTarget: target,
      session: { ...session, sessionId: "session-next", videoId: "newvideo123" },
    }),
    "session-next",
  );
  assert.equal(isCustomerNotificationTargetStale(target, null, false, null), false);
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
  assert.equal(
    isCustomerNotificationTargetStale(
      {
        sessionId: "session-old",
        videoId: "abcDEF_1234",
        invalid: false,
      },
      { ...session, sessionId: "session-next", videoId: "newvideo123" },
      false,
      null,
    ),
    true,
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

test("active-session verification preserves the player lease but not new-session starts", () => {
  const staleConnection = {
    videoId: session.videoId,
    status: "live",
    verifiedAt: "2020-01-01T00:00:00.000Z",
    updatedAt: "2020-01-01T00:00:00.000Z",
    updatedBy: "business-owner",
  };

  assert.equal(isVerifiedLiveConnection(staleConnection), false);
  assert.equal(isVerifiedLiveConnection(staleConnection, session), true);
  assert.equal(canReportLivePlaybackReadiness(staleConnection, session), true);
  assert.equal(
    canReportLivePlaybackReadiness(staleConnection, {
      ...session,
      entryVerification: null,
      playbackReady: false,
    }),
    true,
  );
  assert.equal(canReportLivePlaybackReadiness(staleConnection, null), false);
  assert.equal(
    canConfirmLiveStartFromPreview(staleConnection, true, true),
    false,
  );
  assert.equal(
    isVerifiedLiveConnection(staleConnection, {
      ...session,
      videoId: "newvideo123",
    }),
    false,
  );
  assert.equal(
    isVerifiedLiveConnection(staleConnection, {
      ...session,
      status: "offline",
    }),
    false,
  );
});
