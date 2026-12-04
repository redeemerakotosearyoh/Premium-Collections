export const MAX_TIKTOK_NAME_LENGTH = 80;

export type CustomerEntryDetails = {
  tiktokName: string;
};

export const MAX_LIVE_COMMENT_LENGTH = 280;

export type LiveComment = {
  id: string;
  tiktokName: string;
  message: string;
  createdAt: number;
  isOwn: boolean;
};

export const REACTION_OPTIONS = [
  { emoji: "❤️", label: "heart" },
  { emoji: "👏", label: "clap" },
  { emoji: "🔥", label: "fire" },
  { emoji: "😍", label: "love" },
  { emoji: "🌹", label: "rose" },
] as const;

export type ReactionEmoji = (typeof REACTION_OPTIONS)[number]["emoji"];

export type LiveReaction = {
  id: string;
  tiktokName: string;
  emoji: ReactionEmoji;
  createdAt: number;
  isOwn: boolean;
};

export type LiveAnnouncement = {
  id: string;
  title: string;
  message: string;
  isDemo: boolean;
};
