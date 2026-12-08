import { createCoalescedTaskScheduler } from "./coalescedTaskScheduler.js";

export function refreshOnForeground(refresh, options = {}) {
  const scheduler = createCoalescedTaskScheduler(refresh, {
    delayMs: 100,
    ...options,
  });
  const refreshIfVisible = () => {
    if (document.visibilityState === "visible") {
      scheduler.schedule();
    }
  };

  window.addEventListener("focus", refreshIfVisible);
  window.addEventListener("pageshow", refreshIfVisible);
  document.addEventListener("visibilitychange", refreshIfVisible);

  return () => {
    window.removeEventListener("focus", refreshIfVisible);
    window.removeEventListener("pageshow", refreshIfVisible);
    document.removeEventListener("visibilitychange", refreshIfVisible);
    scheduler.dispose();
  };
}
