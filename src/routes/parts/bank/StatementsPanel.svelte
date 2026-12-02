<script lang="ts">
  import { describeStatementIssue, statementCheckState, statementRange } from "$lib/bank/statement-check";
  import type { AccountStatements } from "$lib/db/bank-statements";
  import { ArrowRight } from "$lib/brand-icons";
  import { formatMoney } from "$lib/utils/currency";
  import { Button, Panel, StatusBadge } from "$lib/ui";
  import { pluralize } from "../entity/format";
  import { STATEMENT_CHECK_STATE } from "./bank-view";

  type Props = { entry: AccountStatements };
  let { entry }: Props = $props();

  /** A year of daily statements is a long list; the newest come first. */
  const PAGE_SIZE = 12;

  let shownCount = $state(PAGE_SIZE);
  const checkState = $derived(entry.statements.length === 0 ? "none" : statementCheckState(entry.issues));
  const newestFirst = $derived([...entry.statements].reverse());
  const shown = $derived(newestFirst.slice(0, shownCount));
  const hiddenCount = $derived(newestFirst.length - shown.length);
</script>

<Panel title={entry.account.name}>
  {#snippet aside()}
    <StatusBadge status={checkState} table={STATEMENT_CHECK_STATE} />
  {/snippet}
  {#if entry.statements.length === 0}
    <p class="text-[13px] text-muted-foreground">
      Keine Kontoauszug-Salden eingelesen. Ohne sie lässt sich nicht prüfen, ob ein Auszug fehlt; lies den Auszug als CAMT.053- oder MT940-Datei ein.
    </p>
  {:else}
    {#each entry.issues as issue, i (i)}
      <p class="text-[13px] text-status-warn">{describeStatementIssue(issue)}</p>
    {/each}
    {#if entry.uncoveredBookingCount > 0}
      <p class="text-[13px] text-muted-foreground">
        {entry.uncoveredBookingCount} {pluralize(entry.uncoveredBookingCount, "Umsatz", "Umsätze")} ohne Kontoauszug-Saldo: Sie liegen außerhalb der eingelesenen Auszüge.
      </p>
    {/if}
    <ul class="flex flex-col gap-1 text-[13px] tabular-nums">
      {#each shown as statement (statement.id)}
        <li class="group flex items-baseline gap-3">
          <span class="text-muted-foreground">{statementRange(statement)}</span>
          {#if statement.statementRef}
            <span class="min-w-0 truncate text-[12px] text-muted-foreground" title={statement.statementRef}>{statement.statementRef}</span>
          {/if}
          <span class="ml-auto flex items-center gap-1.5 whitespace-nowrap">
            {formatMoney(statement.openingCent, statement.currency)}
            <ArrowRight class="size-3 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
            {formatMoney(statement.closingCent, statement.currency)}
          </span>
        </li>
      {/each}
    </ul>
    {#if hiddenCount > 0}
      <div class="flex justify-center">
        <Button variant="outline" size="sm" onclick={() => (shownCount += PAGE_SIZE)}>
          {Math.min(hiddenCount, PAGE_SIZE)} weitere anzeigen
        </Button>
      </div>
    {/if}
  {/if}
</Panel>
