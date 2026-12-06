import { onServerChanges } from "$lib/device/server-changes";
import { errorMessage } from "$lib/utils/error-message";

/**
 * Loading/error/data state of a list or page query. Only the newest `reload()`
 * may write its outcome, so a slow earlier request (e.g. for a previous search
 * term) can never overwrite a newer result.
 *
 * Reads that `fetch` makes before its first `await` are tracked when `reload()`
 * runs inside an `$effect`, so filters used there re-trigger the query.
 *
 * Connected to a Zettel Server, the query refreshes whenever another device
 * changed data. A refresh that fails keeps what the page shows: the next report
 * tries again.
 */
export function createQueryState<T>(initial: T, fetch: () => Promise<T>) {
  let data = $state(initial);
  let loading = $state(true);
  let error = $state<string | null>(null);
  let loaded = false;
  let latestRequest = 0;

  async function load(showLoading: boolean) {
    const request = ++latestRequest;
    const isLatest = () => request === latestRequest;
    if (showLoading) loading = true;
    try {
      const result = await fetch();
      if (!isLatest()) return;
      data = result;
      error = null;
      loaded = true;
    } catch (e) {
      if (!isLatest()) return;
      if (showLoading || !loaded) error = errorMessage(e);
      else console.error("Refreshing what the page shows failed", e);
    } finally {
      if (isLatest()) loading = false;
    }
  }

  const reload = () => load(true);
  /** Loads again without "Lade…": the page keeps showing what it has until the new data is there. */
  const refresh = () => load(false);

  // Reports only arrive connected (followServerChanges); locally this never fires.
  $effect(() => onServerChanges(() => void refresh()));

  return {
    get data() {
      return data;
    },
    get loading() {
      return loading;
    },
    get error() {
      return error;
    },
    reload,
    refresh,
  };
}
