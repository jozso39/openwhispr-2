const POLL_INTERVAL_MS = 500;

/**
 * Stops a server nobody needs any more, but only once it is idle: the dictation route can
 * change (a mode with another engine) while a meeting, upload or note still decodes on it.
 * `cancel` withdraws the stop when the route comes back.
 */
function createDeferredServerStop({ isBusy, stop, pollIntervalMs = POLL_INTERVAL_MS }) {
  let timer = null;

  const cancel = () => {
    clearTimeout(timer);
    timer = null;
  };

  const request = () => {
    cancel();
    if (!isBusy()) {
      stop();
      return;
    }
    timer = setTimeout(request, pollIntervalMs);
    timer.unref?.();
  };

  return { request, cancel };
}

module.exports = { createDeferredServerStop };
