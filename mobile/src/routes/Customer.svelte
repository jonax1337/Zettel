<script lang="ts">
  import Button from "$lib/ui/Button.svelte";
  import { errorMessage } from "$lib/utils/error-message";
  import type { CustomerDetail } from "../api";
  import BackLink from "../components/BackLink.svelte";
  import Freshness from "../components/Freshness.svelte";
  import InvoiceRow from "../components/InvoiceRow.svelte";
  import PageTitle from "../components/PageTitle.svelte";
  import RequiresPairing from "../components/RequiresPairing.svelte";
  import { call } from "../connection.svelte";
  import { loadWhilePaired, Reading } from "../reading.svelte";

  type Props = { params: { id: string } };

  let { params }: Props = $props();

  type Contact = { kind: "call"; phone: string } | { kind: "mail"; address: string } | { kind: "route"; address: string };

  const reading = $derived(new Reading<CustomerDetail>({ kind: "customer", id: Number(params.id) }));
  loadWhilePaired(() => reading);

  const customer = $derived(reading.data?.customer);
  const postalAddress = $derived.by(() => {
    if (!customer) return "";
    const { street, postalCode, city } = customer.address;
    return [street, [postalCode, city].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  });

  let contactError = $state<string | null>(null);

  async function open(contact: Contact) {
    contactError = null;
    try {
      await call("open_contact", { contact });
    } catch (e) {
      contactError = errorMessage(e);
    }
  }
</script>

<BackLink href="/uebersicht/kunden" label="Kunden" />
<PageTitle title={customer?.name ?? "Kunde"} subtitle={customer?.number} />
<RequiresPairing message="Kunden erscheinen hier, sobald die App mit einem Zettel Server gekoppelt ist.">
  <Freshness {reading} />
  {#if customer && reading.data}
    <section class="mb-4 divide-y rounded-xl bg-surface" aria-label="Kontakt">
      {#if customer.contactPerson}
        <div class="px-4 py-3">
          <p class="text-sm text-muted-foreground">Ansprechpartner</p>
          <p>{customer.contactPerson}</p>
        </div>
      {/if}
      {#if customer.phone}
        <div class="flex items-center justify-between gap-3 px-4 py-3">
          <div class="min-w-0">
            <p class="text-sm text-muted-foreground">Telefon</p>
            <p class="truncate tabular-nums">{customer.phone}</p>
          </div>
          <Button variant="outline" onclick={() => open({ kind: "call", phone: customer.phone ?? "" })}>Anrufen</Button>
        </div>
      {/if}
      {#if customer.email}
        <div class="flex items-center justify-between gap-3 px-4 py-3">
          <div class="min-w-0">
            <p class="text-sm text-muted-foreground">E-Mail</p>
            <p class="truncate">{customer.email}</p>
          </div>
          <Button variant="outline" onclick={() => open({ kind: "mail", address: customer.email ?? "" })}>Schreiben</Button>
        </div>
      {/if}
      {#if postalAddress}
        <div class="flex items-center justify-between gap-3 px-4 py-3">
          <div class="min-w-0">
            <p class="text-sm text-muted-foreground">Adresse</p>
            <p>{customer.address.street}</p>
            <p>{[customer.address.postalCode, customer.address.city].filter(Boolean).join(" ")}</p>
          </div>
          <Button variant="outline" onclick={() => open({ kind: "route", address: postalAddress })}>Route</Button>
        </div>
      {/if}
    </section>
    {#if contactError}
      <p class="mb-4 text-sm text-destructive" role="alert">{contactError}</p>
    {/if}

    <h2 class="mb-2 text-base font-bold">Offene Rechnungen</h2>
    {#if reading.data.openInvoices.length === 0}
      <p class="text-sm text-muted-foreground">Keine offenen Rechnungen.</p>
    {:else}
      <ul class="divide-y rounded-xl bg-surface">
        {#each reading.data.openInvoices as invoice (invoice.id)}
          <InvoiceRow {invoice} showCustomer={false} />
        {/each}
      </ul>
    {/if}
  {/if}
</RequiresPairing>
