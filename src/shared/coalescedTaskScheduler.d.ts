export function createCoalescedTaskScheduler(
  task: () => void | Promise<void>,
  options?: {
    delayMs?: number;
    setTimeoutImpl?: typeof globalThis.setTimeout;
    clearTimeoutImpl?: typeof globalThis.clearTimeout;
  },
): {
  schedule: () => void;
  dispose: () => void;
};
