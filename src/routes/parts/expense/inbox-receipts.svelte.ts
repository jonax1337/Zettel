import { reloadOnServerChange } from "$lib/device/server-changes";
import { listInbox, type InboxFile } from "$lib/inbox";
import { toast } from "$lib/ui/toast.svelte";
import { errorMessage } from "$lib/utils/error-message";

/** The receipts waiting in the Eingang folder, which the expense list shows as "zu erfassen". */
export function createInboxReceipts() {
  let files = $state<InboxFile[]>([]);
  let unreadable = false;
  let latestRequest = 0;

  /** Only the newest listing is shown: a report and a focus can read the folder at the same time. */
  async function reload() {
    const request = ++latestRequest;
    try {
      const listed = await listInbox();
      if (request !== latestRequest) return;
      files = listed;
      unreadable = false;
    } catch (e) {
      if (request !== latestRequest) return;
      // Read again on every focus: one message per outage, not one per window switch.
      if (!unreadable) toast.error("Eingangsordner konnte nicht gelesen werden", errorMessage(e));
      unreadable = true;
    }
  }

  /**
   * Reads the folder now and again whenever receipts may have arrived from outside: on return to the
   * window (a synced phone folder) and, connected, when the Zettel Server reports a change of it (a
   * photo from the phone app). Returns the function that stops it.
   */
  function follow(): () => void {
    void reload();
    const onFocus = () => void reload();
    window.addEventListener("focus", onFocus);
    const stopFollowingServer = reloadOnServerChange("inbox", reload);
    return () => {
      window.removeEventListener("focus", onFocus);
      stopFollowingServer();
    };
  }

  return {
    get files() {
      return files;
    },
    reload,
    follow,
  };
}
