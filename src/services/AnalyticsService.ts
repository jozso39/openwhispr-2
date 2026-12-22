/** Runs `refresh` now and after every local analytics change, one run at a time. */
export function subscribeToAnalyticsRefresh(refresh: () => void | Promise<void>): () => void {
  let disposed = false;
  let running = false;
  let trailing = false;
  const run = async (): Promise<void> => {
    if (disposed) return;
    if (running) {
      trailing = true;
      return;
    }
    running = true;
    try {
      await refresh();
    } catch (error) {
      console.error("Refreshing analytics failed:", error);
    } finally {
      running = false;
      if (trailing) {
        trailing = false;
        void run();
      }
    }
  };

  const unsubscribe = window.electronAPI.onAnalyticsChanged?.(() => void run());
  void run();
  return () => {
    disposed = true;
    unsubscribe?.();
  };
}
