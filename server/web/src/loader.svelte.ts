import { errorMessage } from "$lib/utils/error-message";

/** One request a page shows: its result, whether it is running, and the message when it failed. */
export function createLoader<T>(fetcher: () => Promise<T>) {
  let data = $state<T | null>(null);
  let error = $state<string | null>(null);
  let loading = $state(true);

  async function load() {
    loading = true;
    error = null;
    try {
      data = await fetcher();
    } catch (e) {
      error = errorMessage(e);
    } finally {
      loading = false;
    }
  }

  return {
    get data() {
      return data;
    },
    set data(value: T | null) {
      data = value;
    },
    get error() {
      return error;
    },
    get loading() {
      return loading;
    },
    load,
  };
}

export type Loader<T> = ReturnType<typeof createLoader<T>>;
