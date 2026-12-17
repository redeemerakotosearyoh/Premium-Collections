import type {
  SharedLiveActivityEvent,
  SharedLiveReaction,
  SharedLiveViewer,
} from "./useSharedLiveOperations";

export type LiveActivitySnapshot = {
  session: { sessionId: string | null; status: "live" | "offline" };
  reactions: SharedLiveReaction[];
  activityEvents: SharedLiveActivityEvent[];
  viewers: SharedLiveViewer[];
};

export type LiveActivityCursor = {
  sessionId: string | null;
  isInitialized: boolean;
  reactionIds: Set<string>;
  activityEventIds: Set<string>;
};

export function createLiveActivityCursor(): LiveActivityCursor {
  return {
    sessionId: null,
    isInitialized: false,
    reactionIds: new Set(),
    activityEventIds: new Set(),
  };
}

export function markOwnLikeActivityEvents(
  events: SharedLiveActivityEvent[],
  ownRequestIds: ReadonlySet<string>,
) {
  return events.map((event) =>
    event.type === "like" &&
    event.requestId &&
    ownRequestIds.has(event.requestId)
      ? { ...event, isOwn: true }
      : event,
  );
}

export function collectNewLiveActivity(
  snapshot: LiveActivitySnapshot | null,
  cursor: LiveActivityCursor,
) {
  if (!snapshot || snapshot.session.status !== "live" || !snapshot.session.sessionId) {
    cursor.sessionId = null;
    cursor.isInitialized = false;
    cursor.reactionIds.clear();
    cursor.activityEventIds.clear();
    return { reactions: [], likes: [], joins: [] };
  }

  const sessionId = snapshot.session.sessionId;
  if (!cursor.isInitialized || cursor.sessionId !== sessionId) {
    cursor.sessionId = sessionId;
    cursor.isInitialized = true;
    cursor.reactionIds.clear();
    cursor.activityEventIds.clear();
    for (const reaction of snapshot.reactions) {
      cursor.reactionIds.add(reaction.id);
    }
    for (const event of snapshot.activityEvents) {
      cursor.activityEventIds.add(event.id);
    }
    return { reactions: [], likes: [], joins: [] };
  }

  const reactions = [] as SharedLiveReaction[];
  for (const reaction of snapshot.reactions) {
    if (cursor.reactionIds.has(reaction.id)) continue;
    cursor.reactionIds.add(reaction.id);
    if (reaction.emoji === "❤️" || reaction.emoji === "🌹") {
      reactions.push(reaction);
    }
  }

  const likes: SharedLiveActivityEvent[] = [];
  const joins: SharedLiveActivityEvent[] = [];
  for (const event of snapshot.activityEvents) {
    if (cursor.activityEventIds.has(event.id)) continue;
    cursor.activityEventIds.add(event.id);
    if (Date.now() - Date.parse(event.createdAt) > 3_000) continue;
    if (event.type === "like") likes.push(event);
    else joins.push(event);
  }

  trimSet(cursor.reactionIds, 500);
  trimSet(cursor.activityEventIds, 500);
  return { reactions, likes, joins };
}

function trimSet(values: Set<string>, maximumSize: number) {
  while (values.size > maximumSize) {
    const oldest = values.values().next().value;
    if (oldest === undefined) return;
    values.delete(oldest);
  }
}
