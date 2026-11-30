<script lang="ts">
  import { Button, Dialog, Field, Select } from "$lib/ui";
  import type { BankBookingRow } from "$lib/db/bank";
  import type { MatchTarget } from "$lib/bank/match";
  import { centsToEur } from "$lib/utils/money";
  import { targetKey, targetLabel } from "./bank-view";

  type Props = {
    open: boolean;
    booking: BankBookingRow | null;
    /** What the booking can still pay or refund: open invoices and expenses or unlinked Vorgänge in its direction. */
    targets: MatchTarget[];
    busy: boolean;
    onAssign: (target: MatchTarget) => void;
  };
  let { open = $bindable(), booking, targets, busy, onAssign }: Props = $props();

  let picked = $state("");
  const items = $derived(targets.map((target) => ({ value: targetKey(target), label: targetLabel(target) })));
  const pickedTarget = $derived(targets.find((target) => targetKey(target) === picked) ?? null);

  $effect(() => {
    if (open) picked = "";
  });
</script>

<Dialog
  bind:open
  title="Selbst zuordnen"
  description={booking
    ? `${booking.partyName || "Umsatz"} über ${centsToEur(Math.abs(booking.openCent))}. Zugeordnet wird höchstens, was noch offen ist; der Rest bleibt für eine weitere Zuordnung.`
    : undefined}
>
  {#if items.length === 0}
    <p class="text-sm text-muted-foreground">
      {booking && booking.openCent > 0
        ? "Keine offene Rechnung, keine Gutschrift eines Lieferanten und kein freier Vorgang passt zu diesem Geldeingang."
        : "Keine offene Ausgabe, keine Stornorechnung und kein freier Vorgang passt zu diesem Geldausgang."}
    </p>
  {:else}
    <Field label="Beleg oder Vorgang">
      <Select bind:value={picked} {items} placeholder="Wählen…" />
    </Field>
  {/if}
  {#snippet footer()}
    <Button variant="outline" onclick={() => (open = false)} disabled={busy}>Abbrechen</Button>
    <Button onclick={() => pickedTarget && onAssign(pickedTarget)} disabled={busy || pickedTarget === null}>Zuordnen</Button>
  {/snippet}
</Dialog>
