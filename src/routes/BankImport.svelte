<script lang="ts">
  import { errorMessage } from "$lib/utils/error-message";
  import { link, push } from "svelte-spa-router";
  import { parseBankStatement } from "$lib/sidecar/bank";
  import {
    suggestMatches,
    suggestTemplates,
    unambiguousMatch,
    type MatchCandidate,
    type MatchSources,
    type MatchTarget,
    type TemplateCandidate,
  } from "$lib/bank/match";
  import {
    assignBookingToExpense,
    assignBookingToInvoice,
    createExpenseFromTemplate,
    getBankBookingYears,
    importBankBookings,
    linkBookingToTransaction,
    listBankAccounts,
    listBankBookings,
    loadAllBookingLinks,
    setBankBookingIgnored,
    unlinkBankBooking,
    type BankBookingFilter,
    type BankBookingRow,
    type BookingLink,
  } from "$lib/db/bank";
  import { loadAccountStatements, type AccountStatements } from "$lib/db/bank-statements";
  import { listExpenses, type ExpenseListRow } from "$lib/db/expenses";
  import { previewExpenseDiscount } from "$lib/db/expense-discounts";
  import { restLooksLikeDiscount } from "$lib/tax/expense-discount";
  import { listInvoices } from "$lib/db/invoices";
  import { listVendors } from "$lib/db/queries";
  import { listRecurringExpenses, type RecurringExpenseListRow } from "$lib/db/recurring-expenses";
  import { listTransactions } from "$lib/db/transactions";
  import type { BankAccount } from "$lib/db/schema";
  import { refreshOverdueCount } from "$lib/overdue-count.svelte";
  import { centsToEur } from "$lib/utils/money";
  import { formatDate } from "$lib/utils/date";
  import {
    Button,
    ConfirmDialog,
    DropdownItem,
    DropdownMenu,
    FormSection,
    MoreActionsTrigger,
    PageHeader,
    QueryBoundary,
    Segmented,
    Select,
    StatusBadge,
    toast,
  } from "$lib/ui";
  import { Ban, Check, FilePlus2, Plus, Undo2 } from "$lib/brand-icons";
  import { ALL, numberOrAll, yearFilterItems } from "./invoice/list-support";
  import { pluralize } from "./parts/entity/format";
  import { createListFilters } from "./parts/entity/list-filters.svelte";
  import ListEmptyState from "./parts/entity/ListEmptyState.svelte";
  import { createQueryState } from "./parts/entity/query-state.svelte";
  import SearchInput from "./parts/entity/SearchInput.svelte";
  import ListSummary from "./parts/list/ListSummary.svelte";
  import ListToolbar from "./parts/list/ListToolbar.svelte";
  import AccountsDialog from "./parts/bank/AccountsDialog.svelte";
  import AssignDialog from "./parts/bank/AssignDialog.svelte";
  import StatementDropZone from "./parts/bank/StatementDropZone.svelte";
  import StatementsPanel from "./parts/bank/StatementsPanel.svelte";
  import {
    assignableTargets,
    BOOKING_STATE,
    bookingListSummary,
    candidateNote,
    importMessage,
    linkHref,
    targetKey,
    targetParts,
    templateParts,
    vendorIbanMap,
  } from "./parts/bank/bank-view";
  import { fileNameOf, statementSummary } from "./parts/bank/statement-summary";

  type StateFilter = NonNullable<BankBookingFilter["state"]>;

  /** More suggestions than this per booking only crowd the row; the dialog lists everything. */
  const MAX_SHOWN_CANDIDATES = 3;
  const MAX_SHOWN_TEMPLATES = 2;
  /** A year's statement has well over a thousand bookings; rendering them all at once makes every change slow. */
  const PAGE_SIZE = 200;
  const FORMAT_LABEL = { camt: "CAMT.053", mt940: "MT940" } as const;

  const filters = createListFilters<{ state: StateFilter; account: string; year: string; search: string }>("bank", {
    state: "todo",
    account: ALL,
    year: ALL,
    search: "",
  });
  const f = filters.values;

  const stateItems: { value: StateFilter; label: string }[] = [
    { value: "todo", label: "Offen" },
    { value: "assigned", label: "Zugeordnet" },
    { value: "ignored", label: "Kein Betriebsvorgang" },
    { value: "all", label: "Alle" },
  ];

  let accounts = $state<BankAccount[]>([]);
  let years = $state<number[]>([]);
  let sources = $state<MatchSources>({ invoices: [], expenses: [], vendorIbans: new Map(), transactions: [] });
  let templates = $state<RecurringExpenseListRow[]>([]);
  let links = $state<Map<string, BookingLink[]>>(new Map());

  const accountItems = $derived([
    { value: ALL, label: "Alle Konten" },
    ...accounts.map((a) => ({ value: String(a.id), label: a.name })),
  ]);
  const yearItems = $derived(yearFilterItems(years));
  const filter = $derived<BankBookingFilter>({
    state: f.state,
    accountId: numberOrAll(f.account),
    year: numberOrAll(f.year),
    search: f.search,
  });
  const bookings = createQueryState<BankBookingRow[]>([], () => listBankBookings(filter));
  const statements = createQueryState<AccountStatements[]>([], () => loadAccountStatements(filter.year ?? ALL));

  $effect(() => {
    bookings.reload();
  });
  $effect(() => {
    statements.reload();
  });
  let shownCount = $state(PAGE_SIZE);
  $effect(() => {
    void filter;
    shownCount = PAGE_SIZE;
  });
  const shownBookings = $derived(bookings.data.slice(0, shownCount));
  const hiddenCount = $derived(bookings.data.length - shownBookings.length);
  $effect(() => {
    void reloadContext();
  });

  const suggestions = $derived(
    new Map(
      bookings.data
        .filter((b) => b.state === "open" || b.state === "partial")
        .map((b) => [b.id, suggestMatches(b, sources)] as const),
    ),
  );
  const templateSuggestions = $derived(
    new Map(
      bookings.data
        .filter((b) => b.state === "open" || b.state === "partial")
        .map((b) => [b.id, suggestTemplates(b, templates, sources)] as const),
    ),
  );
  const sureMatches = $derived(
    bookings.data.flatMap((booking) => {
      const candidate = unambiguousMatch(suggestions.get(booking.id) ?? []);
      return candidate ? [{ booking, candidate }] : [];
    }),
  );
  const summary = $derived(bookingListSummary(bookings.data));
  const showAccount = $derived(accounts.length > 1);
  const shownStatements = $derived(
    statements.data.filter((entry) => f.account === ALL || String(entry.account.id) === f.account),
  );

  let parsing = $state(false);
  let busy = $state(false);
  let loaded = $state<{ fileName: string; format: string; summary: string } | null>(null);
  let assignFor = $state<BankBookingRow | null>(null);
  let assignOpen = $state(false);
  let unlinkFor = $state<BankBookingRow | null>(null);
  let unlinkOpen = $state(false);
  let accountsOpen = $state(false);

  /** Everything the suggestions and the dialog choose from; reloaded after each change. */
  async function reloadContext() {
    try {
      const [invoices, expenses, vendors, transactions, loadedTemplates, loadedAccounts, loadedYears, loadedLinks] = await Promise.all([
        listInvoices({}),
        listExpenses({}, { categories: false }),
        listVendors(),
        listTransactions(),
        listRecurringExpenses(),
        listBankAccounts(),
        getBankBookingYears(),
        loadAllBookingLinks(),
      ]);
      sources = { invoices, expenses, vendorIbans: vendorIbanMap(vendors), transactions };
      templates = loadedTemplates;
      accounts = loadedAccounts;
      years = loadedYears;
      links = loadedLinks;
    } catch (e) {
      toast.error("Zuordnungen konnten nicht geladen werden", errorMessage(e));
    }
  }

  async function reloadAll() {
    await Promise.all([bookings.reload(), statements.reload(), reloadContext()]);
  }

  async function loadStatement(path: string) {
    if (parsing || busy) return;
    parsing = true;
    try {
      const result = await parseBankStatement(path, "auto");
      if (!result.success) {
        toast.error("Kontoauszug konnte nicht gelesen werden", result.error.message);
        return;
      }
      if (result.bookings.length === 0 && result.statements.length === 0) {
        toast.warning("Keine Umsätze gefunden", "Die Datei enthält keine Buchungen. Ist es der Kontoauszug im Format CAMT oder MT940?");
        return;
      }
      const imported = await importBankBookings(
        result.bookings,
        result.format === "mt940" ? "mt940" : "camt053",
        result.statements,
      );
      const message = importMessage(imported);
      loaded = {
        fileName: fileNameOf(path),
        format: FORMAT_LABEL[result.format],
        summary: `${statementSummary(result.bookings)}: ${message}`,
      };
      toast.success("Kontoauszug eingelesen", message);
      await reloadAll();
    } catch (e) {
      toast.error("Einlesen fehlgeschlagen", errorMessage(e));
    } finally {
      parsing = false;
    }
  }

  function assignTarget(booking: BankBookingRow, target: MatchTarget): Promise<unknown> {
    switch (target.kind) {
      case "invoice":
        return assignBookingToInvoice(booking.id, target.invoice.id);
      case "expense":
        return assignBookingToExpense(booking.id, target.expense.id);
      case "transaction":
        return linkBookingToTransaction(booking.id, target.transaction.id);
    }
  }

  async function runChange(action: () => Promise<unknown>, success: string | (() => Promise<void>), failure: string) {
    if (busy) return;
    busy = true;
    try {
      await action();
      if (typeof success === "string") toast.success(success);
      else await success();
    } catch (e) {
      toast.error(failure, errorMessage(e));
    } finally {
      busy = false;
      await reloadAll();
      void refreshOverdueCount();
    }
  }

  function assign(booking: BankBookingRow, target: MatchTarget) {
    assignOpen = false;
    if (target.kind === "expense") return assignExpense(booking, target.expense);
    return runChange(() => assignTarget(booking, target), "Zugeordnet", "Zuordnen fehlgeschlagen");
  }

  function assignExpense(booking: BankBookingRow, expense: ExpenseListRow) {
    return runChange(
      () => assignBookingToExpense(booking.id, expense.id),
      () => confirmAssignedExpense(expense),
      "Zuordnen fehlgeschlagen",
    );
  }

  /** A payment that leaves a Skonto-sized rest open offers to book it, on the expense page where the amounts show. */
  async function confirmAssignedExpense(expense: ExpenseListRow) {
    // The payment is booked already; without a preview there is just no offer, never a failed assignment.
    const preview = await previewExpenseDiscount(expense.id).catch(() => null);
    if (!preview || preview.rejection || !restLooksLikeDiscount(preview.amountCent, expense.total)) {
      toast.success("Zugeordnet");
      return;
    }
    toast.action(
      "Zugeordnet",
      { label: "Rest als Skonto ausbuchen", onClick: () => push(`/expenses/${expense.id}?discount=1`) },
      { variant: "success", description: `${centsToEur(preview.amountCent)} der Ausgabe bleiben offen.` },
    );
  }

  function createFromTemplate(booking: BankBookingRow, template: RecurringExpenseListRow) {
    return runChange(
      () => createExpenseFromTemplate(booking.id, template.id),
      "Ausgabe aus Vorlage angelegt und zugeordnet",
      "Anlegen fehlgeschlagen",
    );
  }

  /** Confirms every booking with exactly one sure candidate; a failure leaves that booking open. */
  async function confirmSureMatches() {
    if (busy) return;
    busy = true;
    let done = 0;
    const failures: string[] = [];
    for (const { booking, candidate } of sureMatches) {
      try {
        await assignTarget(booking, candidate.target);
        done++;
      } catch (e) {
        failures.push(`${formatDate(booking.bookedOn)} ${centsToEur(booking.amountCent)}: ${errorMessage(e)}`);
      }
    }
    busy = false;
    await reloadAll();
    void refreshOverdueCount();
    if (failures.length > 0) toast.warning(`${done} zugeordnet, ${failures.length} fehlgeschlagen`, failures.join("; "));
    else toast.success(`${done} ${pluralize(done, "Umsatz", "Umsätze")} zugeordnet`);
  }

  function openAssign(booking: BankBookingRow) {
    assignFor = booking;
    assignOpen = true;
  }

  function askUnlink(booking: BankBookingRow) {
    unlinkFor = booking;
    unlinkOpen = true;
  }

  const setIgnored = (booking: BankBookingRow, ignored: boolean) =>
    runChange(
      () => setBankBookingIgnored(booking.id, ignored),
      ignored ? "Als kein Betriebsvorgang markiert" : "Wieder offen",
      "Ändern fehlgeschlagen",
    );

  async function unlink() {
    const booking = unlinkFor;
    if (booking) await runChange(() => unlinkBankBooking(booking.id), "Zuordnung gelöst", "Lösen fehlgeschlagen");
  }

  const shownCandidates = (booking: BankBookingRow): MatchCandidate[] =>
    (suggestions.get(booking.id) ?? []).slice(0, MAX_SHOWN_CANDIDATES);
  const shownTemplates = (booking: BankBookingRow): TemplateCandidate[] =>
    (templateSuggestions.get(booking.id) ?? []).slice(0, MAX_SHOWN_TEMPLATES);
</script>

<PageHeader
  title="Bank-Abgleich"
  subtitle="Kontoauszüge einlesen und jeden Umsatz einer Rechnung, Ausgabe oder einem Vorgang zuordnen. Ohne Online-Banking, alles bleibt lokal."
>
  {#snippet actions()}
    {#if sureMatches.length > 0}
      <Button onclick={confirmSureMatches} disabled={busy}>
        <Check />
        {sureMatches.length} sichere {pluralize(sureMatches.length, "Zuordnung", "Zuordnungen")} übernehmen
      </Button>
    {/if}
    {#if accounts.length > 0}
      <DropdownMenu>
        {#snippet trigger()}
          <MoreActionsTrigger />
        {/snippet}
        <DropdownItem onSelect={() => (accountsOpen = true)}>Konten benennen</DropdownItem>
      </DropdownMenu>
    {/if}
  {/snippet}
</PageHeader>

<StatementDropZone busy={parsing ? "Kontoauszug wird gelesen…" : null} {loaded} onFile={loadStatement} />

<ListToolbar>
  <SearchInput bind:value={f.search} placeholder="Umsätze durchsuchen" class="min-w-[200px] flex-1 basis-[240px] max-w-[300px]" />
  <Segmented bind:value={() => f.state, (v) => (f.state = v as StateFilter)} items={stateItems} ariaLabel="Stand" />
  {#if showAccount}
    <Select bind:value={f.account} items={accountItems} aria-label="Konto" class="w-[180px]" />
  {/if}
  <Select bind:value={f.year} items={yearItems} aria-label="Jahr" class="w-[120px]" />
</ListToolbar>

<QueryBoundary query={bookings} isEmpty={bookings.data.length === 0}>
  {#snippet empty()}
    <ListEmptyState
      filtered={filters.isFiltered}
      onResetFilters={filters.reset}
      filteredMessage={f.state === "todo" ? "Kein offener Umsatz. Alles ist zugeordnet." : "Keine Umsätze für diese Filter."}
      emptyMessage="Noch kein Kontoauszug eingelesen. Zieh eine CAMT.053- oder MT940-Datei in das Feld oben."
    />
  {/snippet}
  <table class="data-list text-sm">
    <thead>
      <tr>
        <th class="whitespace-nowrap">Datum</th>
        <th class="w-full">Umsatz</th>
        <th class="text-right whitespace-nowrap">Betrag</th>
        <th class="whitespace-nowrap">Zuordnung</th>
      </tr>
    </thead>
    <tbody>
      {#each shownBookings as booking (booking.id)}
        {@const bookingLinks = links.get(booking.bookingKey) ?? []}
        {@const candidates = shownCandidates(booking)}
        {@const templateCandidates = shownTemplates(booking)}
        {@const todo = booking.state === "open" || booking.state === "partial"}
        <tr class="align-top [&>td]:h-auto [&>td]:py-3">
          <td class="whitespace-nowrap tabular-nums text-muted-foreground">{formatDate(booking.bookedOn)}</td>
          <td class="max-w-0 min-w-40">
            <div class="truncate font-semibold" title={booking.partyName}>{booking.partyName || "Ohne Namen"}</div>
            <div class="line-clamp-2 text-[13px] text-muted-foreground" title={booking.purpose}>{booking.purpose}</div>
            {#if showAccount && booking.accountName}
              <div class="text-[13px] text-muted-foreground">{booking.accountName}</div>
            {/if}
          </td>
          <td class="whitespace-nowrap text-right font-semibold tabular-nums {booking.amountCent < 0 ? 'text-muted-foreground' : ''}">
            {booking.amountCent > 0 ? "+" : "−"}{centsToEur(Math.abs(booking.amountCent))}
          </td>
          <td class="w-[26rem] max-w-[26rem]">
            <div class="flex flex-col gap-1.5">
              <div class="flex items-center gap-2">
                <StatusBadge status={booking.state} table={BOOKING_STATE} />
                {#if booking.state === "partial"}
                  <span class="text-[13px] tabular-nums text-muted-foreground">noch {centsToEur(Math.abs(booking.openCent))} offen</span>
                {/if}
                <span class="ml-auto">
                  <DropdownMenu>
                    {#snippet trigger()}
                      <MoreActionsTrigger />
                    {/snippet}
                    {#if todo}
                      <DropdownItem onSelect={() => openAssign(booking)}>Selbst zuordnen…</DropdownItem>
                      {#if booking.openCent < 0}
                        <DropdownItem onSelect={() => push(`/expenses/new?booking=${booking.id}`)}>
                          <FilePlus2 />
                          Ausgabe anlegen
                        </DropdownItem>
                      {/if}
                      <DropdownItem onSelect={() => push(`/transactions/new?booking=${booking.id}`)}>
                        <Plus />
                        Vorgang anlegen
                      </DropdownItem>
                      {#if booking.state === "open"}
                        <DropdownItem onSelect={() => setIgnored(booking, true)}>
                          <Ban />
                          Kein Betriebsvorgang
                        </DropdownItem>
                      {/if}
                    {/if}
                    {#if booking.state === "ignored"}
                      <DropdownItem onSelect={() => setIgnored(booking, false)}>
                        <Undo2 />
                        Wieder öffnen
                      </DropdownItem>
                    {/if}
                    {#if bookingLinks.length > 0}
                      <DropdownItem destructive onSelect={() => askUnlink(booking)}>
                        <Undo2 />
                        Zuordnung lösen
                      </DropdownItem>
                    {/if}
                  </DropdownMenu>
                </span>
              </div>
              {#each bookingLinks as l (`${l.kind}-${l.id}`)}
                <a href={linkHref(l)} use:link class="flex items-center gap-2 text-[13px] hover:underline">
                  <span class="truncate font-semibold">{l.label}</span>
                  <span class="ml-auto tabular-nums text-muted-foreground">{centsToEur(Math.abs(l.amountCent))}</span>
                </a>
              {/each}
              {#if todo}
                {#each candidates as candidate (targetKey(candidate.target))}
                  {@const parts = targetParts(candidate.target)}
                  <div class="flex items-start gap-2 rounded-md bg-surface px-2 py-1.5">
                    <div class="min-w-0 flex-1">
                      <div class="truncate text-[13px] font-semibold" title={parts.title}>{parts.title}</div>
                      <div class="text-[12px] tabular-nums text-muted-foreground">{parts.amount}</div>
                      <div class="text-[12px] text-muted-foreground">{candidateNote(candidate)}</div>
                    </div>
                    <Button size="sm" variant="outline" onclick={() => assign(booking, candidate.target)} disabled={busy}>
                      Zuordnen
                    </Button>
                  </div>
                {/each}
                {#each templateCandidates as candidate (candidate.template.id)}
                  {@const parts = templateParts(candidate.template)}
                  <div class="flex items-start gap-2 rounded-md bg-surface px-2 py-1.5">
                    <div class="min-w-0 flex-1">
                      <div class="truncate text-[13px] font-semibold" title={parts.title}>{parts.title}</div>
                      <div class="text-[12px] tabular-nums text-muted-foreground">{parts.amount}</div>
                      <div class="text-[12px] text-muted-foreground">{candidateNote(candidate)}</div>
                    </div>
                    <Button size="sm" variant="outline" onclick={() => createFromTemplate(booking, candidate.template)} disabled={busy}>
                      Aus Vorlage anlegen
                    </Button>
                  </div>
                {/each}
                {#if candidates.length === 0 && templateCandidates.length === 0}
                  <span class="text-[13px] text-muted-foreground">Kein Vorschlag. Über das Menü selbst zuordnen oder anlegen.</span>
                {/if}
              {/if}
            </div>
          </td>
        </tr>
      {/each}
    </tbody>
  </table>
  {#if hiddenCount > 0}
    <div class="mt-3 flex justify-center">
      <Button variant="outline" onclick={() => (shownCount += PAGE_SIZE)}>
        {Math.min(hiddenCount, PAGE_SIZE)} weitere anzeigen
      </Button>
    </div>
  {/if}
  <ListSummary segments={summary} />
</QueryBoundary>

{#if shownStatements.length > 0}
  <div class="mt-8">
    <FormSection
      title={f.year === ALL ? "Kontoauszüge" : `Kontoauszüge ${f.year}`}
      description="Der Schlusssaldo eines Auszugs muss der Anfangssaldo des nächsten sein, sonst fehlt ein Auszug."
    >
      <div class="flex flex-col gap-3">
        {#each shownStatements as entry (entry.account.id)}
          <StatementsPanel {entry} />
        {/each}
      </div>
    </FormSection>
  </div>
{/if}

<AssignDialog
  bind:open={assignOpen}
  booking={assignFor}
  targets={assignFor ? assignableTargets(assignFor, sources) : []}
  {busy}
  onAssign={(target) => assignFor && assign(assignFor, target)}
/>

<ConfirmDialog
  bind:open={unlinkOpen}
  title="Zuordnung lösen?"
  description="Die Zahlungen aus diesem Umsatz werden von ihren Rechnungen und Ausgaben entfernt, die damit wieder offen sind. Vorgänge bleiben erhalten und verlieren nur die Verbindung zum Umsatz."
  confirmLabel="Lösen"
  destructive
  onConfirm={unlink}
/>

<AccountsDialog bind:open={accountsOpen} {accounts} onSaved={reloadAll} />
