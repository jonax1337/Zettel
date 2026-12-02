<script lang="ts">
  import { untrack } from "svelte";
  import { errorMessage } from "$lib/utils/error-message";
  import { Badge, Button, ConfirmDialog, DatePicker, Dialog, Field, Input, Segmented, StatusBadge, toast } from "$lib/ui";
  import { Check, Plus, Trash2 } from "$lib/brand-icons";
  import type { Expense, ExpenseDiscount, ExpensePayment, PaymentMethod } from "$lib/db/schema";
  import { addExpensePayment, deleteExpensePayment, expenseOpenCent, payExpenseInFull } from "$lib/db/expense-payments";
  import { deleteExpenseDiscount } from "$lib/db/expense-discounts";
  import { PAYMENT_METHOD_LABELS } from "$lib/transactions/rules";
  import { formatDate, fromIsoDate, nowUnix, toIsoDate } from "$lib/utils/date";
  import { centsToEur, eurStringToCents } from "$lib/utils/money";
  import { centsToPriceText } from "../entity/format";
  import { paidDateWarning } from "../../invoice/date-warnings";
  import { EXPENSE_STATUS } from "./expense-status";
  import ExpenseDiscountDialog from "./ExpenseDiscountDialog.svelte";

  type Props = {
    expense: Expense;
    payments: ExpensePayment[];
    /** The Skonto that closed the expense; while it exists the payments stay as they are. */
    discount: ExpenseDiscount | null;
    /** Opens the Skonto dialog right away, for a rest the bank reconciliation left open. */
    offerDiscount?: boolean;
    /** Saves pending edits first, since a payment closes the expense for editing; false stops the payment. */
    beforeAdd: () => Promise<boolean>;
    /** Called after a payment was added or removed, so the editor can reload. */
    onChanged: () => Promise<void>;
  };
  let { expense, payments, discount, offerDiscount = false, beforeAdd, onChanged }: Props = $props();

  const methodItems = Object.entries(PAYMENT_METHOD_LABELS).map(([value, label]) => ({ value, label }));

  let dialogOpen = $state(false);
  let paidAtIso = $state(toIsoDate(nowUnix()));
  let amountText = $state("");
  let method = $state<PaymentMethod>("bank");
  let notes = $state("");
  let busy = $state(false);
  let paymentToRemove = $state<ExpensePayment | null>(null);
  let removeOpen = $state(false);
  let discountOpen = $state(untrack(() => offerDiscount && expense.status === "partial"));
  let removeDiscountOpen = $state(false);

  const paidCent = $derived(payments.reduce((sum, p) => sum + p.amountCent, 0));
  const openCent = $derived(discount ? 0 : expenseOpenCent(expense.total, paidCent));
  /** A partly paid expense may close its rest as a Skonto; the dialog says when it cannot. */
  const canDiscount = $derived(expense.status === "partial" && discount === null);
  const lastPaidAt = $derived(payments.at(-1)?.paidAt ?? nowUnix());
  const canAdd = $derived(expense.status !== "cancelled" && openCent > 0);
  /** An expense of 0,00 € has nothing to pay; marking it paid records one payment of 0. */
  const canMarkZeroPaid = $derived(expense.status !== "cancelled" && expense.total === 0 && payments.length === 0);
  const amountCent = $derived(eurStringToCents(amountText));
  const amountError = $derived(
    amountCent <= 0 ? "Bitte einen positiven Betrag eintragen." : amountCent > openCent ? "Mehr als offen." : null,
  );
  const dateWarning = $derived(
    paidAtIso ? paidDateWarning(fromIsoDate(paidAtIso), { sentAt: null, issueDate: expense.issueDate }, nowUnix()) : null,
  );

  async function openDialog() {
    if (!(await beforeAdd())) return;
    if (!canAdd) {
      toast.warning("Nichts mehr offen", "Nach dem Speichern ist der Betrag der Ausgabe schon bezahlt.");
      return;
    }
    paidAtIso = toIsoDate(nowUnix());
    amountText = centsToPriceText(openCent);
    method = "bank";
    notes = "";
    dialogOpen = true;
  }

  async function confirmAdd() {
    if (busy || amountError) return;
    busy = true;
    try {
      await addExpensePayment({
        expenseId: expense.id,
        paidAt: fromIsoDate(paidAtIso),
        amountCent,
        paymentMethod: method,
        notes: notes.trim() || null,
      });
      dialogOpen = false;
      await onChanged();
      toast.success("Zahlung erfasst");
    } catch (e) {
      toast.error("Erfassen fehlgeschlagen", errorMessage(e));
    } finally {
      busy = false;
    }
  }

  async function markZeroPaid() {
    if (busy || !(await beforeAdd())) return;
    busy = true;
    try {
      await payExpenseInFull(expense.id, nowUnix());
      await onChanged();
      toast.success("Als bezahlt markiert");
    } catch (e) {
      toast.error("Markieren fehlgeschlagen", errorMessage(e));
    } finally {
      busy = false;
    }
  }

  function askToRemove(payment: ExpensePayment) {
    paymentToRemove = payment;
    removeOpen = true;
  }

  async function confirmRemoveDiscount() {
    if (!discount || busy) return;
    busy = true;
    try {
      await deleteExpenseDiscount(expense.id);
      await onChanged();
      toast.success("Skonto entfernt");
    } catch (e) {
      toast.error("Entfernen fehlgeschlagen", errorMessage(e));
    } finally {
      busy = false;
    }
  }

  async function confirmRemove() {
    const payment = paymentToRemove;
    if (!payment || busy) return;
    busy = true;
    try {
      await deleteExpensePayment(payment.id);
      await onChanged();
      toast.success("Zahlung entfernt");
    } catch (e) {
      toast.error("Entfernen fehlgeschlagen", errorMessage(e));
    } finally {
      busy = false;
    }
  }
</script>

<div class="flex flex-wrap items-center gap-3 text-sm">
  <StatusBadge status={expense.status} table={EXPENSE_STATUS} />
  {#if expense.status === "paid" && expense.paidDate}
    <span class="text-muted-foreground">Bezahlt am {formatDate(expense.paidDate)}{discount ? ", Rest als Skonto" : ""}</span>
  {:else if openCent > 0 && expense.status !== "cancelled"}
    <span class="tabular-nums text-muted-foreground">
      {centsToEur(openCent)} offen{expense.dueDate ? `, fällig am ${formatDate(expense.dueDate)}` : ""}
    </span>
  {/if}
  {#if canAdd}
    <div class="ml-auto flex flex-wrap gap-2">
      {#if canDiscount}
        <Button type="button" variant="ghost" onclick={() => (discountOpen = true)} disabled={busy}>
          Rest als Skonto ausbuchen
        </Button>
      {/if}
      <Button type="button" variant="outline" onclick={openDialog} disabled={busy}>
        <Plus />
        Zahlung erfassen
      </Button>
    </div>
  {:else if canMarkZeroPaid}
    <Button type="button" variant="outline" class="ml-auto" onclick={markZeroPaid} disabled={busy}>
      <Check />
      Als bezahlt markieren
    </Button>
  {/if}
</div>

{#if payments.length > 0}
  <ul class="mt-3 grid max-w-2xl grid-cols-1 gap-2 border-t border-border pt-3">
    {#each payments as p (p.id)}
      <li class="flex items-center justify-between gap-3 text-sm">
        <div class="flex min-w-0 items-center gap-2.5">
          <time class="text-xs text-muted-foreground tabular-nums">{formatDate(p.paidAt)}</time>
          <span class="font-bold tabular-nums">{centsToEur(Math.abs(p.amountCent))}</span>
          {#if p.paymentMethod === "cash"}
            <Badge variant="calm" class="h-[18px] px-2 text-[11px]">{PAYMENT_METHOD_LABELS.cash}</Badge>
          {/if}
          {#if p.bankTransactionId}
            <Badge variant="calm" class="h-[18px] px-2 text-[11px]">Kontoauszug</Badge>
          {/if}
          {#if p.notes}
            <span class="truncate text-xs text-muted-foreground" title={p.notes}>{p.notes}</span>
          {/if}
        </div>
        <button
          type="button"
          onclick={() => askToRemove(p)}
          disabled={busy || discount !== null}
          class="cursor-pointer text-muted-foreground transition-colors hover:text-destructive disabled:pointer-events-none disabled:opacity-50"
          aria-label="Zahlung vom {formatDate(p.paidAt)} über {centsToEur(Math.abs(p.amountCent))} entfernen"
        >
          <Trash2 class="size-3.5" />
        </button>
      </li>
    {/each}
    {#if discount}
      <li class="flex items-center justify-between gap-3 text-sm">
        <div class="flex min-w-0 items-center gap-2.5">
          <time class="text-xs text-muted-foreground tabular-nums">{formatDate(discount.discountedAt)}</time>
          <span class="font-bold tabular-nums">{centsToEur(discount.amountCent)}</span>
          <Badge variant="calm" class="h-[18px] px-2 text-[11px]">Skonto</Badge>
        </div>
        <button
          type="button"
          onclick={() => (removeDiscountOpen = true)}
          disabled={busy}
          class="cursor-pointer text-muted-foreground transition-colors hover:text-destructive disabled:pointer-events-none disabled:opacity-50"
          aria-label="Skonto vom {formatDate(discount.discountedAt)} über {centsToEur(discount.amountCent)} entfernen"
        >
          <Trash2 class="size-3.5" />
        </button>
      </li>
    {/if}
  </ul>
  {#if discount}
    <p class="mt-2 text-[13px] text-muted-foreground">
      Die Zahlungen lassen sich erst ändern, wenn der Skonto entfernt ist.
    </p>
  {/if}
{/if}

<ExpenseDiscountDialog bind:open={discountOpen} {expense} defaultDate={lastPaidAt} onBooked={onChanged} />

<ConfirmDialog
  bind:open={removeDiscountOpen}
  title="Skonto entfernen?"
  description={discount
    ? `Der Skonto über ${centsToEur(discount.amountCent)} vom ${formatDate(discount.discountedAt)} wird entfernt. Die Ausgabe ist danach wieder teilbezahlt, die Vorsteuer-Korrektur entfällt.`
    : undefined}
  confirmLabel="Entfernen"
  destructive
  onConfirm={confirmRemoveDiscount}
/>

<ConfirmDialog
  bind:open={removeOpen}
  title="Zahlung entfernen?"
  description={paymentToRemove
    ? `Die Zahlung über ${centsToEur(Math.abs(paymentToRemove.amountCent))} vom ${formatDate(paymentToRemove.paidAt)} wird entfernt.${paymentToRemove.bankTransactionId ? " Der Kontoumsatz ist danach wieder offen." : ""}`
    : undefined}
  confirmLabel="Entfernen"
  destructive
  onConfirm={confirmRemove}
/>

<Dialog
  bind:open={dialogOpen}
  title="Zahlung erfassen"
  description="Die Anlage EÜR zählt jede Zahlung an ihrem Tag. Ist alles bezahlt, steht die Ausgabe auf „Bezahlt“."
>
  <div class="flex flex-col gap-3">
    <Field label="Zahldatum" hint={dateWarning ?? undefined}>
      <DatePicker bind:value={paidAtIso} />
    </Field>
    <Field label="Betrag (€)" error={amountText ? amountError : null} hint={`Offen: ${centsToEur(openCent)}`}>
      <Input type="text" inputmode="decimal" bind:value={amountText} />
    </Field>
    <Field label="Zahlungsart">
      <Segmented bind:value={() => method, (v) => (method = v as PaymentMethod)} items={methodItems} ariaLabel="Zahlungsart" />
    </Field>
    <Field label="Notiz (optional)">
      <Input bind:value={notes} placeholder="z. B. Anzahlung" />
    </Field>
  </div>
  {#snippet footer()}
    <Button variant="outline" onclick={() => (dialogOpen = false)} disabled={busy}>Abbrechen</Button>
    <Button onclick={confirmAdd} disabled={busy || amountError !== null}>{busy ? "Erfasse…" : "Erfassen"}</Button>
  {/snippet}
</Dialog>
