import { useEffect, useRef, useState } from "react";
import roseReactionImage from "../../assets/premium-rose-reaction.png";
import type { SharedLiveViewer } from "./useSharedLiveOperations";
import type { LiveActivitySnapshot } from "./sharedLiveActivity";
import {
  collectNewLiveActivity,
  createLiveActivityCursor,
} from "./sharedLiveActivity";

type ActivityItem =
  | {
      kind: "reaction";
      id: string;
      sessionId: string;
      name: string;
      emoji: "❤️" | "🌹";
      lane: number;
    }
  | {
      kind: "like";
      id: string;
      sessionId: string;
      name: string;
      isOwn: boolean;
      lane: number;
    }
  | {
      kind: "join";
      id: string;
      sessionId: string;
      name: string;
    }
  | {
      kind: "leave";
      id: string;
      sessionId: string;
      name: string;
    };

export function SharedLiveActivityOverlay({
  snapshot,
}: {
  snapshot: LiveActivitySnapshot | null;
}) {
  const cursor = useRef(createLiveActivityCursor());
  const presenceCursor = useRef<{
    sessionId: string | null;
    viewers: Map<string, string>;
  }>({ sessionId: null, viewers: new Map() });
  const nextLane = useRef(0);
  const [items, setItems] = useState<ActivityItem[]>([]);

  useEffect(() => {
    const activity = collectNewLiveActivity(snapshot, cursor.current);
    if (
      snapshot?.session.status !== "live" ||
      !snapshot.session.sessionId
    ) {
      presenceCursor.current = { sessionId: null, viewers: new Map() };
      return;
    }

    const sessionId = snapshot.session.sessionId;
    const activeViewers = new Map(
      snapshot.viewers.map((viewer) => [getViewerKey(viewer), viewer.displayName]),
    );
    let leaves: string[] = [];
    if (presenceCursor.current.sessionId === sessionId) {
      leaves = [...presenceCursor.current.viewers.entries()]
        .filter(([key]) => !activeViewers.has(key))
        .map(([, displayName]) => displayName);
    }
    presenceCursor.current = { sessionId, viewers: activeViewers };

    if (
      activity.reactions.length === 0 &&
      activity.likes.length === 0 &&
      activity.joins.length === 0 &&
      leaves.length === 0
    ) return;

    const nextItems: ActivityItem[] = [
      ...activity.joins.map((viewer) => ({
        kind: "join" as const,
        id: `join:${viewer.id}`,
        sessionId,
        name: viewer.displayName,
      })),
      ...activity.likes.map((like) => ({
        kind: "like" as const,
        id: `like:${like.id}`,
        sessionId,
        name: like.displayName,
        isOwn: like.isOwn === true,
        lane: nextLane.current++ % 4,
      })),
      ...leaves.map((name, index) => ({
        kind: "leave" as const,
        id: `leave:${sessionId}:${Date.now()}:${index}:${name}`,
        sessionId,
        name,
      })),
      ...activity.reactions.map((reaction) => ({
        kind: "reaction" as const,
        id: `reaction:${reaction.id}`,
        sessionId: snapshot.session.sessionId!,
        name: reaction.authorName,
        emoji: reaction.emoji as "❤️" | "🌹",
        lane: nextLane.current++ % 4,
      })),
    ];
    setItems((current) => [...current, ...nextItems].slice(-8));
  }, [snapshot]);

  function dismiss(id: string) {
    setItems((current) => current.filter((item) => item.id !== id));
  }

  const activeSessionId =
    snapshot?.session.status === "live" ? snapshot.session.sessionId : null;
  const visibleItems = items.filter((item) => item.sessionId === activeSessionId);

  return (
    <div className="shared-live-activity" aria-live="polite" aria-relevant="additions">
      {visibleItems.map((item) => {
        if (item.kind === "join" || item.kind === "leave") {
          return (
            <div
              className={`shared-live-activity__join shared-live-activity__${item.kind}`}
              key={item.id}
              onAnimationEnd={() => dismiss(item.id)}
            >
              <span aria-hidden="true" className="shared-live-activity__avatar">
                {item.name.slice(0, 1).toUpperCase()}
              </span>
              <span className="shared-live-activity__join-copy">
                <strong>{item.name}</strong>{" "}
                {item.kind === "join" ? "joined" : "left"} the live
              </span>
            </div>
          );
        }

        const emoji = item.kind === "like" ? "❤️" : item.emoji;
        const description =
          item.kind === "like"
            ? "liked the live"
            : item.emoji === "🌹"
              ? "sent a rose"
              : "reacted";
        const likeClass =
          item.kind === "like"
            ? `shared-live-activity__reaction--like${
                item.isOwn ? " shared-live-activity__reaction--own" : ""
              }`
            : "";
        return (
          <div
            className={`shared-live-activity__reaction ${likeClass} shared-live-activity__reaction--${item.lane}`}
            key={item.id}
            onAnimationEnd={(event) => {
              if (event.target === event.currentTarget) dismiss(item.id);
            }}
          >
            {item.kind === "reaction" && item.emoji === "🌹" ? (
              <img alt="" className="shared-live-activity__rose" height="28" src={roseReactionImage} width="28" />
            ) : (
              <span aria-hidden="true" className="shared-live-activity__heart-burst">
                {Array.from({ length: 6 }, (_, index) => (
                  <span
                    className={`shared-live-activity__heart shared-live-activity__heart--${index}`}
                    key={`${item.id}-${index}`}
                  >
                    {emoji}
                  </span>
                ))}
              </span>
            )}
            <span className="shared-live-activity__sender">
              {item.name} {description}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function getViewerKey(viewer: SharedLiveViewer) {
  return `${viewer.joinedAt}\u0000${viewer.displayName}`;
}
