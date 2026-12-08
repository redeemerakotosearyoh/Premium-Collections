export function parseRetryAfterMs(
  value: string | null,
  now?: number,
): number | null;

export function getBackoffDelayMs(
  attempt: number,
  options?: {
    baseDelayMs?: number;
    maxDelayMs?: number;
    retryAfterMs?: number | null;
    random?: () => number;
  },
): number;

export function isRetryableHttpStatus(
  status: number | null | undefined,
): boolean;

export type BackoffPollResult = {
  success: boolean;
  retryable: boolean;
  retryAfterMs?: number | null;
};

export function createBackoffPoller(
  poll: () => Promise<BackoffPollResult>,
  options?: {
    baseDelayMs?: number;
    maxDelayMs?: number;
    random?: () => number;
    onTerminal?: (result: BackoffPollResult) => void;
    onError?: (error: unknown) => void;
    setTimeoutImpl?: typeof setTimeout;
    clearTimeoutImpl?: typeof clearTimeout;
  },
): {
  start: () => void;
  stop: () => void;
};
