<script lang="ts">
  import { errorMessage } from "$lib/utils/error-message";
  import { Button, DatePicker, Dialog, Field, toast } from "$lib/ui";
  import type { Expense } from "$lib/db/schema";
  import { addExpenseDiscount, previewExpenseDiscount, type DiscountPreview } from "$lib/db/expense-discounts";
  import { fromIsoDate, toIsoDate } from "$lib/utils/date";
  import { centsToEur } from "$lib/utils/money";

  type Props = {
    open: boolean;
    expense: Expense;
    /** The day the dialog suggests: the last payment's. */
    defaultDate: number;
    onBooked: () => Promise<void>;
  };
  let { open = $bindable(), expense, defaultDate, onBooked }: Props = $props();

  let discountedAtIso = $state("");
  let preview = $state<DiscountPreview | null>(null);
  let busy = $state(false);

  $effect(() => {
    if (!open) return;
    discountedAtIso = toIsoDate(defaultDate);
    preview = null;
    previewExpenseDiscount(expense.id)
      .then((loaded) => (preview = loaded))
      .catch((e) => {
        open = false;
        toast.error("Skonto lässt sich nicht berechnen", errorMessage(e));
      });
  });

  async function confirm() {
    if (busy || !preview || preview.rejection || !discountedAtIso) return;
    busy = true;
    try {
      await addExpenseDiscount(expense.id, fromIsoDate(discountedAtIso));
      open = false;
      await onBooked();
      toast.success("Skonto ausgebucht", `${centsToEur(preview.amountCent)}, die Ausgabe ist bezahlt.`);
    } catch (e) {
      toast.error("Ausbuchen fehlgeschlagen", errorMessage(e));
    } finally {
      busy = false;
    }
  }
</script>

<Dialog
  bind:open
  title="Rest als Skonto ausbuchen"
  description="Der offene Rest gilt als Skonto des Lieferanten. Er ist keine Zahlung: Die Anlage EÜR zählt weiter nur, was bezahlt wurde."
>
  {#if preview?.rejection}
    <p class="text-sm" role="alert">{preview.rejection}</p>
  {:else if preview}
    <div class="flex flex-col gap-3">
      <Field label="Skontodatum" hint="Die Vorsteuer sinkt in der Voranmeldung des Zeitraums, in dem dieser Tag liegt.">
        <DatePicker bind:value={discountedAtIso} />
      </Field>
      <dl class="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1 text-sm">
        <dt class="text-muted-foreground">Skonto (brutto)</dt>
        <dd class="text-right font-bold tabular-nums">{centsToEur(preview.amountCent)}</dd>
        <dt class="text-muted-foreground">Vorsteuer-Korrektur (Kz 66)</dt>
        <dd class="text-right tabular-nums">{centsToEur(0 - preview.inputVatCent)}</dd>
      </dl>
      {#if preview.inputVatCent === 0}
        <p class="text-[13px] text-muted-foreground">Aus dieser Ausgabe wurde keine Vorsteuer abgezogen, also gibt es nichts zu korrigieren.</p>
      {/if}
      {#if preview.hasAsset}
        <p class="text-[13px] text-muted-foreground">
          Zu dieser Ausgabe gehört ein Anlagegut. Der Skonto mindert seine Anschaffungskosten: Zieh ihn ohne Vorsteuer
          von den Anschaffungskosten des Anlageguts ab.
        </p>
      {/if}
    </div>
  {:else}
    <p class="text-sm text-muted-foreground">Berechne…</p>
  {/if}
  {#snippet footer()}
    <Button variant="outline" onclick={() => (open = false)} disabled={busy}>Abbrechen</Button>
    {#if !preview?.rejection}
      <Button onclick={confirm} disabled={busy || !preview || !discountedAtIso}>{busy ? "Buche…" : "Ausbuchen"}</Button>
    {/if}
  {/snippet}
</Dialog>
