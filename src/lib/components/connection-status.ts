import type { StatusTable } from "$lib/ui";
import type { ConnectionView } from "$lib/device/connection-state";

/** The tones of the connection state in the sidebar (the vocabulary of `StatusBadge`). */
export const CONNECTION_STATUS: StatusTable<ConnectionView["state"]> = {
  checking: { label: "Prüfe…", variant: "draft" },
  connected: { label: "Verbunden", variant: "paid" },
  unreachable: { label: "Nicht erreichbar", variant: "open" },
  refused: { label: "Gestört", variant: "open" },
  versionMismatch: { label: "Andere Version", variant: "open" },
  locked: { label: "Gesperrt", variant: "late" },
  unpaired: { label: "Nicht gekoppelt", variant: "late" },
};
