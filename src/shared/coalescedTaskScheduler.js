export function createCoalescedTaskScheduler(task, {
  delayMs = 100,
  setTimeoutImpl = globalThis.setTimeout,
  clearTimeoutImpl = globalThis.clearTimeout,
} = {}) {
  let timer = null;
  let disposed = false;

  return {
    schedule() {
      if (disposed || timer !== null) {
        return;
      }

      timer = setTimeoutImpl(() => {
        timer = null;
        if (!disposed) {
          void task();
        }
      }, delayMs);
    },
    dispose() {
      disposed = true;
      if (timer !== null) {
        clearTimeoutImpl(timer);
        timer = null;
      }
    },
  };
}
