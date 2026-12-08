const expiryGraceMs = 1_000;
const retryDelayMs = 5_000;

export function createYouTubeReadinessExpiryScheduler(
  onExpiry,
  {
    now = Date.now,
    setTimeoutImpl = setTimeout,
    clearTimeoutImpl = clearTimeout,
    onError,
  } = {},
) {
  let activeTask = null;
  let disposed = false;

  const clearActiveTask = () => {
    if (!activeTask) {
      return;
    }
    clearTimeoutImpl(activeTask.timer);
    activeTask = null;
  };

  const arm = (task, delayMs) => {
    task.timer = setTimeoutImpl(async () => {
      if (disposed || activeTask !== task) {
        return;
      }

      try {
        const stillReady = await onExpiry(task.lease);
        if (disposed || activeTask !== task) {
          return;
        }
        if (stillReady) {
          arm(task, retryDelayMs);
          return;
        }
        activeTask = null;
      } catch (error) {
        if (activeTask === task) {
          activeTask = null;
        }
        if (typeof onError === "function") {
          onError(error);
        } else {
          throw error;
        }
      }
    }, delayMs);
    if (task.timer && typeof task.timer.unref === "function") {
      task.timer.unref();
    }
  };

  return {
    schedule(lease, expiresAt) {
      const expiry = Date.parse(expiresAt ?? "");
      if (!Number.isFinite(expiry)) {
        throw new Error("The YouTube readiness lease expiry is invalid.");
      }
      clearActiveTask();
      const task = { lease, timer: null };
      activeTask = task;
      arm(task, Math.max(0, expiry + expiryGraceMs - now()));
    },
    dispose() {
      disposed = true;
      clearActiveTask();
    },
  };
}
