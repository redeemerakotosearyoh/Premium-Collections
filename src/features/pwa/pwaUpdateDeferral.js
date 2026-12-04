const updateDeferralSources = new Set();
const safetyChangeListeners = new Set();
let deferralSequence = 0;

export function isPwaUpdateDeferred() {
  return updateDeferralSources.size > 0;
}

export function subscribeToPwaUpdateSafetyChanges(listener) {
  safetyChangeListeners.add(listener);
  return () => safetyChangeListeners.delete(listener);
}

export function setPwaUpdateDeferred(source, deferred) {
  const changed = deferred
    ? !updateDeferralSources.has(source)
    : updateDeferralSources.has(source);
  if (!changed) {
    return;
  }

  if (deferred) {
    updateDeferralSources.add(source);
  } else {
    updateDeferralSources.delete(source);
  }

  for (const listener of safetyChangeListeners) {
    listener();
  }
}

export function beginPwaUpdateDeferral(source) {
  const uniqueSource = `${source}:${++deferralSequence}`;
  setPwaUpdateDeferred(uniqueSource, true);
  let released = false;

  return () => {
    if (released) {
      return;
    }
    released = true;
    setPwaUpdateDeferred(uniqueSource, false);
  };
}
