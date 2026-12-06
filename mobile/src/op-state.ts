import type { StatusTable } from "$lib/ui/status-meta";
import type { OpState } from "./api";

/** How the outbox names the state of an operation. */
export const OP_STATES: StatusTable<OpState> = {
  waiting: { label: "Wartet", variant: "open" },
  sending: { label: "Wird gesendet", variant: "calm" },
  sent: { label: "Gesendet", variant: "paid" },
  rejected: { label: "Abgelehnt", variant: "late" },
};
