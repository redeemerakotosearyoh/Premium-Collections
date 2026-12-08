export function parseRetryAfterMs(value, now = Date.now()) {
  if (typeof value !== "string" || !value.trim()) {
    return null;
  }

  const trimmed = value.trim();
  const seconds = Number(trimmed);
  const retryAt = Number.isFinite(seconds)
    ? now + Math.max(0, seconds) * 1_000
    : Date.parse(trimmed);
  if (!Number.isFinite(retryAt)) {
    return null;
  }

  return Math.max(0, retryAt - now);
}

export function getBackoffDelayMs(
  attempt,
  {
    baseDelayMs = 1_000,
    maxDelayMs = 60_000,
    retryAfterMs = null,
    random = Math.random,
  } = {},
) {
  const normalizedAttempt =
    Number.isInteger(attempt) && attempt > 0 ? Math.min(attempt, 30) : 0;
  const normalizedBase =
    Number.isFinite(baseDelayMs) && baseDelayMs > 0 ? baseDelayMs : 1_000;
  const normalizedMax =
    Number.isFinite(maxDelayMs) && maxDelayMs >= normalizedBase
      ? maxDelayMs
      : normalizedBase;
  const randomSample = random();
  const normalizedRandom = Number.isFinite(randomSample)
    ? Math.min(1, Math.max(0, randomSample))
    : 0.5;
  const ceiling = Math.min(
    normalizedMax,
    normalizedBase * 2 ** normalizedAttempt,
  );
  const jitteredDelay = Math.round(
    ceiling * (0.5 + normalizedRandom * 0.5),
  );

  return Math.max(
    jitteredDelay,
    Number.isFinite(retryAfterMs) && retryAfterMs > 0 ? retryAfterMs : 0,
  );
}

export function isRetryableHttpStatus(status) {
  return (
    status === null ||
    status === undefined ||
    status === 408 ||
    status === 425 ||
    status === 429 ||
    (Number.isInteger(status) && status >= 500 && status <= 599)
  );
}

export function createBackoffPoller(
  poll,
  {
    baseDelayMs = 8_000,
    maxDelayMs = 60_000,
    random = Math.random,
    onTerminal = () => {},
    onError = (error) => {
      console.error(
        "Background polling failed.",
        error instanceof Error ? error.name : "UnknownError",
      );
    },
    setTimeoutImpl = setTimeout,
    clearTimeoutImpl = clearTimeout,
  } = {},
) {
  if (typeof poll !== "function") {
    throw new TypeError("A polling callback is required.");
  }

  let running = false;
  let inFlight = false;
  let attempts = 0;
  let timer = null;

  const stop = () => {
    running = false;
    attempts = 0;
    if (timer !== null) {
      clearTimeoutImpl(timer);
      timer = null;
    }
  };

  const run = async () => {
    if (!running || inFlight) {
      return;
    }
    inFlight = true;
    let result;
    try {
      result = await poll();
    } catch (error) {
      inFlight = false;
      stop();
      onError(error);
      return;
    }
    inFlight = false;
    if (!running) {
      return;
    }
    if (result?.retryable === false) {
      stop();
      onTerminal(result);
      return;
    }

    const succeeded = result?.success === true;
    const delay = getBackoffDelayMs(succeeded ? 0 : attempts, {
      baseDelayMs,
      maxDelayMs,
      retryAfterMs: result?.retryAfterMs,
      random,
    });
    attempts = succeeded ? 0 : Math.min(attempts + 1, 30);
    timer = setTimeoutImpl(() => {
      timer = null;
      void run();
    }, delay);
  };

  return {
    start() {
      if (running) {
        return;
      }
      running = true;
      void run();
    },
    stop,
  };
}
