export function refreshOnForeground(
  refresh: () => unknown,
  options?: {
    delayMs?: number;
    setTimeoutImpl?: typeof globalThis.setTimeout;
    clearTimeoutImpl?: typeof globalThis.clearTimeout;
  },
): () => void;
