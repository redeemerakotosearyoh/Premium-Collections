import assert from "node:assert/strict";
import test from "node:test";
import {
  collectNewLiveActivity,
  createLiveActivityCursor,
  markOwnLikeActivityEvents,
} from "../../src/features/live/sharedLiveActivity.ts";
import {
  getSessionStartBlockedReason,
  isVerifiedLiveConnection,
} from "../../src/features/live/sharedYouTubeConnectionContext.ts";

const sessionId = "61109029-4046-42fb-8447-3900856a8c1e";

function youtubeConnection(status, verifiedAt = null) {
  return {
    videoId: "abcdefghijk",
    status,
    verifiedAt,
    updatedAt: "2026-12-03T10:00:00.000Z",
    updatedBy: "business-owner",
  };
}

test("session start requires a verified live YouTube connection", () => {
  const now = new Date().toISOString();
  const verifiedLive = youtubeConnection(
    "live",
    now,
  );

  assert.equal(isVerifiedLiveConnection(verifiedLive), true);
  assert.equal(getSessionStartBlockedReason(verifiedLive), null);
  assert.match(
    getSessionStartBlockedReason(youtubeConnection("unverified")),
    /has not verified/i,
  );
  assert.match(
    getSessionStartBlockedReason(youtubeConnection("not_live")),
    /not live/i,
  );
  assert.match(
    getSessionStartBlockedReason(youtubeConnection("upcoming")),
    /waiting to start/i,
  );
  assert.match(
    getSessionStartBlockedReason(youtubeConnection("ended")),
    /broadcast ended/i,
  );
  assert.match(
    getSessionStartBlockedReason(youtubeConnection("unavailable")),
    /available to embed/i,
  );
  assert.match(
    getSessionStartBlockedReason(youtubeConnection("reconnecting")),
    /reconnecting/i,
  );
  assert.match(
    getSessionStartBlockedReason(youtubeConnection("live", "invalid-date")),
    /has not verified/i,
  );
  assert.match(getSessionStartBlockedReason(null), /connect a YouTube video/i);
});

function snapshot({
  id = sessionId,
  status = "live",
  reactions = [],
  activityEvents = [],
  viewers = [],
} = {}) {
  return {
    session: { sessionId: id, status },
    reactions,
    activityEvents,
    viewers,
  };
}

function reaction(id, emoji = "❤️", actorRole = "customer", authorName = "@Ama") {
  return {
    id,
    sessionId,
    customerId: `customer-${authorName}`,
    authorName,
    actorRole,
    emoji,
    createdAt: "2026-12-02T10:00:00.000Z",
  };
}

function viewer(displayName, joinedAt, lastSeenAt = joinedAt) {
  return {
    rank: 1,
    actorRole: "customer",
    displayName,
    likeCount: 0,
    joinedAt,
    lastSeenAt,
  };
}

function activityEvent(id, type, displayName, requestId) {
  return {
    id,
    sessionId,
    type,
    displayName,
    createdAt: new Date().toISOString(),
    ...(requestId ? { requestId } : {}),
  };
}

test("local like ownership follows the request ID, not a display name", () => {
  const events = [
    activityEvent("own-like", "like", "@SameName", "own-request"),
    activityEvent("other-like", "like", "@SameName", "other-request"),
    activityEvent("join", "join", "@SameName"),
  ];

  const marked = markOwnLikeActivityEvents(
    events,
    new Set(["own-request"]),
  );

  assert.deepEqual(marked.map((event) => event.isOwn ?? false), [
    true,
    false,
    false,
  ]);
});

test("activity snapshots baseline current room state without replaying old activity", () => {
  const cursor = createLiveActivityCursor();
  const current = snapshot({
    reactions: [reaction("existing-heart")],
    viewers: [viewer("@Ama", "2026-12-02T09:59:00.000Z")],
  });

  assert.deepEqual(collectNewLiveActivity(current, cursor), {
    reactions: [],
    likes: [],
    joins: [],
  });
  assert.deepEqual(collectNewLiveActivity(current, cursor), {
    reactions: [],
    likes: [],
    joins: [],
  });
});

test("new participant reactions and customer joins are emitted once across SSE and polling snapshots", () => {
  const cursor = createLiveActivityCursor();
  collectNewLiveActivity(snapshot(), cursor);

  const update = snapshot({
    reactions: [
      reaction("heart-1", "❤️", "customer", "@Ama"),
      reaction("rose-1", "🌹", "customer", "@Kofi"),
      reaction("owner-heart", "❤️", "business-owner", "Premium Collections"),
      reaction("developer-heart", "❤️", "developer", "Developer"),
    ],
    activityEvents: [
      activityEvent("like-1", "like", "@Ama", "request-1"),
      activityEvent("join-1", "join", "@Ama"),
      activityEvent("join-2", "join", "@Kofi"),
    ],
    viewers: [
      viewer("@Ama", "2026-12-02T10:00:01.000Z"),
      viewer("@Kofi", "2026-12-02T10:00:02.000Z"),
    ],
  });

  const incoming = collectNewLiveActivity(update, cursor);
  assert.deepEqual(incoming.reactions.map(({ id, authorName, emoji }) => ({
    id,
    authorName,
    emoji,
  })), [
    { id: "heart-1", authorName: "@Ama", emoji: "❤️" },
    { id: "rose-1", authorName: "@Kofi", emoji: "🌹" },
    {
      id: "owner-heart",
      authorName: "Premium Collections",
      emoji: "❤️",
    },
    { id: "developer-heart", authorName: "Developer", emoji: "❤️" },
  ]);
  assert.deepEqual(incoming.likes.map(({ displayName }) => displayName), ["@Ama"]);
  assert.deepEqual(incoming.joins.map(({ displayName }) => displayName), ["@Ama", "@Kofi"]);
  assert.deepEqual(collectNewLiveActivity(update, cursor), {
    reactions: [],
    likes: [],
    joins: [],
  });
});

test("backend activity events emit each join once, including a return after expiry", () => {
  const cursor = createLiveActivityCursor();
  const joinedAt = "2026-12-02T10:00:00.000Z";
  const firstJoin = snapshot({
    viewers: [viewer("@Ama", joinedAt)],
    activityEvents: [activityEvent("join-1", "join", "@Ama")],
  });
  assert.equal(collectNewLiveActivity(firstJoin, cursor).joins.length, 0);

  const heartbeat = snapshot({
    viewers: [viewer("@Ama", joinedAt, "2026-12-02T10:00:15.000Z")],
    activityEvents: firstJoin.activityEvents,
  });
  assert.deepEqual(collectNewLiveActivity(heartbeat, cursor).joins, []);

  collectNewLiveActivity(snapshot(), cursor);
  const rejoin = snapshot({
    viewers: [viewer("@Ama", "2026-12-02T10:01:00.000Z")],
    activityEvents: [activityEvent("join-2", "join", "@Ama")],
  });
  assert.deepEqual(
    collectNewLiveActivity(rejoin, cursor).joins.map(({ displayName }) => displayName),
    ["@Ama"],
  );
});

test("duplicate display names remain separate joins and a new room is baselined", () => {
  const cursor = createLiveActivityCursor();
  collectNewLiveActivity(snapshot(), cursor);
  const duplicateNames = snapshot({
    activityEvents: [
      activityEvent("join-same-1", "join", "@SameName"),
      activityEvent("join-same-2", "join", "@SameName"),
    ],
    viewers: [
      viewer("@SameName", "2026-12-02T10:00:00.000Z"),
      viewer("@SameName", "2026-12-02T10:00:00.001Z"),
    ],
  });
  assert.equal(collectNewLiveActivity(duplicateNames, cursor).joins.length, 2);

  const nextRoom = snapshot({
    id: "8d10726d-7413-4d4b-a744-080f2bc34144",
    reactions: [reaction("old-room-reaction")],
    activityEvents: [activityEvent("old-room-join", "join", "@Existing")],
    viewers: [viewer("@Existing", "2026-12-02T10:01:00.000Z")],
  });
  assert.deepEqual(collectNewLiveActivity(nextRoom, cursor), {
    reactions: [],
    likes: [],
    joins: [],
  });
});

test("offline and reconnect snapshots do not replay the room history", () => {
  const cursor = createLiveActivityCursor();
  const current = snapshot({ reactions: [reaction("already-seen")] });
  collectNewLiveActivity(current, cursor);
  collectNewLiveActivity(snapshot({ status: "offline", id: null }), cursor);
  collectNewLiveActivity(current, cursor);
  assert.deepEqual(collectNewLiveActivity(current, cursor), {
    reactions: [],
    likes: [],
    joins: [],
  });
});
