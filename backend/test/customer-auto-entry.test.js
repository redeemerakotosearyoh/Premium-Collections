import assert from "node:assert/strict";
import test from "node:test";
import {
  getCustomerAutoEntrySessionId,
  getCustomerNotificationTarget,
  getCustomerSessionEntryState,
  isCustomerNotificationTargetStale,
} from "../../src/features/live/customerAutoEntry.ts";
import {
  canReportLivePlaybackReadiness,
  canConfirmLiveStartFromPreview,
  isVerifiedLiveConnection,
} from "../../src/features/live/sharedYouTubeConnectionContext.ts";
import { isSessionSnapshotAtLeastAsCurrent } from "../../src/features/live/sharedLiveSessionContext.ts";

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
    isCustomerRoute: true,
    shouldShowInstallLanding: false,
    isEditingCustomerName: false,
    sessionIsLoading: false,
    sessionError: null,
    ...overrides,
  });
}

test("notification links resolve the current app session without a video ID", () => {
  const target = getCustomerNotificationTarget(
    "/live",
    "?sessionId=session-current",
  );

  assert.deepEqual(target, {
    sessionId: "session-current",
    videoId: null,
    invalid: false,
  });
  assert.equal(getEntryId({ notificationTarget: target }), "session-current");
});

test("the active app session admits viewers regardless of YouTube readiness", () => {
  assert.equal(getEntryId(), "session-current");
  assert.equal(getEntryId({ customerId: null }), null);
  assert.equal(
    getEntryId({
      session: { ...session, playbackStatus: "checking", playbackReady: false },
    }),
    "session-current",
  );
  assert.equal(
    getEntryId({
      session: { ...session, entryVerification: null, playbackReady: false },
    }),
    "session-current",
  );
  assert.equal(
    getEntryId({
      session: {
        ...session,
        videoId: null,
        playbackStatus: "error",
        playbackReady: false,
        entryVerification: null,
      },
    }),
    "session-current",
  );
  assert.equal(
    getEntryId({
      session: { ...session, playbackStatus: "ended", playbackReady: false },
      sessionError: "The player is unavailable.",
    }),
    "session-current",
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

test("stable live-room invitations remain reusable after repeated room entry", () => {
  const target = getCustomerNotificationTarget("/live/abcDEF_1234", "");

  const options = { notificationTarget: target };
  assert.equal(getEntryId(options), "session-current");
  assert.equal(getEntryId(options), "session-current");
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

test("an older notification does not hide a newer active app session", () => {
  const target = getCustomerNotificationTarget(
    "/live/abcDEF_1234",
    "?sessionId=session-old",
  );

  assert.equal(getEntryId({ notificationTarget: target }), "session-current");
  assert.equal(
    getEntryId({
      notificationTarget: {
        sessionId: "session-current",
        videoId: "wrongVideo_1",
        invalid: false,
      },
    }),
    "session-current",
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

test("invalid and ended notification targets do not block active-session discovery", () => {
  const invalidTarget = getCustomerNotificationTarget(
    "/live/not-a-video-id",
    "?sessionId=session-current",
  );
  const endedSession = { ...session, status: "offline" };

  assert.equal(invalidTarget.invalid, true);
  assert.equal(
    getEntryId({ notificationTarget: invalidTarget }),
    "session-current",
  );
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

test("notification targets never gate session admission on playback readiness", () => {
  assert.equal(
    getEntryId({
      notificationTarget: {
        sessionId: session.sessionId,
        videoId: session.videoId,
        invalid: false,
      },
      session: { ...session, playbackReady: false },
    }),
    session.sessionId,
  );
  assert.equal(
    getEntryId({ session: { ...session, isPaused: true } }),
    session.sessionId,
  );
});

test("customer entry states retain session, playback, and leave/rejoin independently", () => {
  const options = {
    session: {
      ...session,
      videoId: null,
      playbackReady: false,
      playbackStatus: "buffering",
      entryVerification: null,
    },
    customerId: "customer-1",
    isCustomerRoute: true,
    shouldShowInstallLanding: false,
    isEditingCustomerName: false,
    sessionIsLoading: false,
    sessionError: null,
  };

  assert.deepEqual(getCustomerSessionEntryState({
    ...options,
    joinedSessionId: null,
  }), { status: "available", sessionId: "session-current" });
  assert.deepEqual(getCustomerSessionEntryState({
    ...options,
    joinedSessionId: "session-current",
    sessionError: "A playback check failed.",
  }), { status: "joined", sessionId: "session-current" });
  assert.deepEqual(getCustomerSessionEntryState({
    ...options,
    joinedSessionId: null,
  }), { status: "available", sessionId: "session-current" });
  assert.deepEqual(getCustomerSessionEntryState({
    ...options,
    session: {
      ...options.session,
      status: "offline",
      endedAt: "2026-01-01T01:00:00.000Z",
    },
    joinedSessionId: "session-current",
  }), { status: "ended", sessionId: "session-current" });
  assert.deepEqual(getCustomerSessionEntryState({
    ...options,
    session: { ...options.session, status: "offline", endedAt: null },
    joinedSessionId: null,
  }), { status: "offline" });
  assert.deepEqual(getCustomerSessionEntryState({
    ...options,
    session: null,
    joinedSessionId: null,
    sessionIsLoading: true,
  }), { status: "checking" });
  assert.deepEqual(getCustomerSessionEntryState({
    ...options,
    session: null,
    joinedSessionId: null,
    sessionError: "The status request failed.",
  }), { status: "reconnecting" });
});

test("stale session snapshots cannot replace a newer live session", () => {
  const ended = {
    ...session,
    sessionId: "session-ended",
    status: "offline",
    readinessEpoch: 2,
    endedAt: "2026-01-01T01:00:00.123400Z",
    updatedAt: "2026-01-01T01:00:00.123400Z",
  };
  const nextLive = {
    ...session,
    sessionId: "session-next",
    readinessEpoch: 2,
    startedAt: "2026-01-01T01:00:00.123500Z",
    updatedAt: "2026-01-01T01:00:00.123500Z",
  };

  assert.equal(isSessionSnapshotAtLeastAsCurrent(nextLive, ended), true);
  assert.equal(isSessionSnapshotAtLeastAsCurrent(ended, nextLive), false);
  assert.equal(
    isSessionSnapshotAtLeastAsCurrent(
      { ...session, readinessEpoch: 1 },
      nextLive,
    ),
    false,
  );
  assert.equal(
    isSessionSnapshotAtLeastAsCurrent(
      {
        ...nextLive,
        status: "offline",
        sessionId: "session-ended",
        endedAt: "2026-01-01T01:00:00.123450Z",
      },
      nextLive,
    ),
    false,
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
