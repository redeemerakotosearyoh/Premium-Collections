import { useState } from "react";
import type {
  LiveComment,
  LiveReaction,
  ReactionEmoji,
} from "../types";

export function useLocalLiveInteractions(tiktokName: string) {
  const [comments, setComments] = useState<LiveComment[]>([]);
  const [reactions, setReactions] = useState<LiveReaction[]>([]);

  function addComment(message: string) {
    const trimmedMessage = message.trim();

    if (!trimmedMessage) {
      return false;
    }

    setComments((currentComments) => [
      ...currentComments,
      {
        id: crypto.randomUUID(),
        tiktokName,
        message: trimmedMessage,
        createdAt: Date.now(),
        isOwn: true,
      },
    ]);

    return true;
  }

  function addReaction(emoji: ReactionEmoji) {
    setReactions((currentReactions) => [
      ...currentReactions,
      {
        id: crypto.randomUUID(),
        tiktokName,
        emoji,
        createdAt: Date.now(),
        isOwn: true,
      },
    ]);
  }

  return {
    comments,
    reactions,
    addComment,
    addReaction,
  };
}
