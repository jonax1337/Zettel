<script lang="ts">
  import { onMount } from "svelte";
  import { nextConnectionMode, type ConnectionMode } from "$lib/device/connection-mode";
  import { SERVER_SETUP_PAGE } from "$lib/navigation";
  import { changeServerSetup, readServerSetup } from "$lib/device/server-admin";
  import {
    isUnsupportedSystem,
    listSetupAdapters,
    readServerSetupState,
    removeServer,
  } from "$lib/device/server-install";
  import type { ServerSetupInfo, SetupAdapter, SetupState } from "$lib/device/server-setup";
  import { errorMessage } from "$lib/utils/error-message";
  import { Button, ConfirmDialog, Dialog, FormSection, toast } from "$lib/ui";
  import AddressPicker from "./server-setup/AddressPicker.svelte";
  import PublicNetworkHint from "./server-setup/PublicNetworkHint.svelte";
  import UnsupportedHint from "./server-setup/UnsupportedHint.svelte";
  import {
    canRemoveServer,
    hasServerSetup,
    publicNetworkHint,
    removalBlock,
    serverPcFacts,
    setupPending,
    storedAddressIsStale,
  } from "./server-setup-state";

  type Props = {
    /** This app's pairing (from the key store), `null` while it has none or is not read yet. */
    pairedAddress: string | null;
    runningMode: ConnectionMode;
  };
  let { pairedAddress, runningMode }: Props = $props();

  let install = $state<SetupState | null>(null);
  let server = $state<ServerSetupInfo | null>(null);
  let adapters = $state<SetupAdapter[]>([]);
  let nextMode = $state<ConnectionMode>("local");
  let unsupported = $state(false);
  let failure = $state<string | null>(null);
  let busy = $state(false);
  let removeOpen = $state(false);
  let addressOpen = $state(false);
  let newAddress = $state<string | null>(null);

  const facts = $derived(install ? { install, server, pairedAddress } : null);
  const context = $derived(install ? { install, pairedAddress, runningMode, nextMode } : null);
  const block = $derived(context ? removalBlock(context) : null);
  const stale = $derived(server !== null && storedAddressIsStale(server.address, adapters));
  const networkHint = $derived(install ? publicNetworkHint(install.homeProfile) : null);

  onMount(load);

  // Unpairing sets the next start local: read it again when the pairing changes.
  $effect(() => {
    void pairedAddress;
    loadNextMode();
  });

  async function loadNextMode() {
    try {
      nextMode = await nextConnectionMode();
    } catch (e) {
      failure = errorMessage(e);
    }
  }

  async function load() {
    busy = true;
    failure = null;
    try {
      install = await readServerSetupState();
      server = install.setup === null ? null : await readServerSetup().catch(() => null);
      adapters = await listSetupAdapters().catch(() => []);
    } catch (e) {
      if (isUnsupportedSystem(e)) unsupported = true;
      else failure = errorMessage(e);
    } finally {
      busy = false;
    }
  }

  async function remove() {
    try {
      install = await removeServer();
      server = null;
      toast.success("Server entfernt", "Aufgabe und Firewall-Regel sind weg, die Daten bleiben im Datenordner.");
    } catch (e) {
      toast.error("Server konnte nicht entfernt werden", errorMessage(e));
      throw e;
    }
  }

  async function saveAddress() {
    if (newAddress === null) return;
    try {
      server = await changeServerSetup({ address: newAddress });
      addressOpen = false;
      toast.success("Adresse geändert", "Gekoppelte Handys behalten die alte Adresse und müssen neu gekoppelt werden.");
    } catch (e) {
      toast.error("Adresse konnte nicht geändert werden", errorMessage(e));
    }
  }
</script>

<FormSection
  level={3}
  title="Server auf diesem PC"
  description="Dieser PC kann den Zettel Server selbst betreiben, damit auch das Handy mit denselben Daten arbeitet."
>
  {#if unsupported}
    <UnsupportedHint />
  {:else if failure}
    <p class="text-sm text-destructive" role="alert">{failure}</p>
  {:else if install === null}
    <p class="text-sm text-muted-foreground">Lese den Zustand dieses PCs…</p>
  {:else if !hasServerSetup(install)}
    <Button type="button" variant="outline" href={SERVER_SETUP_PAGE.href}>{SERVER_SETUP_PAGE.label}</Button>
  {:else}
    <div class="space-y-3 text-sm">
      <dl class="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5">
        {#each serverPcFacts(install) as fact (fact.label)}
          <dt class="text-muted-foreground">{fact.label}</dt>
          <dd class={fact.warn ? "font-semibold text-status-warn" : "font-semibold"}>{fact.value}</dd>
        {/each}
        {#if server}
          <dt class="text-muted-foreground">Adresse</dt>
          <dd class="font-semibold [overflow-wrap:anywhere]">{server.effectiveAddress}</dd>
        {/if}
      </dl>
      {#if stale}
        <p class="text-status-warn">
          Die gespeicherte Adresse {server?.address} gehört keinem Netzwerkadapter dieses PCs mehr, etwa weil der Router eine andere vergeben hat. Neue Kopplungen tragen sie, bis du sie änderst.
        </p>
      {/if}
      {#if networkHint}
        <PublicNetworkHint text={networkHint} />
      {/if}
      {#if facts && setupPending(facts)}
        <p class="text-muted-foreground">Die Einrichtung ist nicht abgeschlossen.</p>
      {/if}
      {#if block}
        <p class="text-muted-foreground">{block}</p>
      {/if}
    </div>
    <div class="mt-3 flex flex-wrap gap-2">
      {#if facts && setupPending(facts)}
        <Button type="button" variant="outline" href={SERVER_SETUP_PAGE.href}>Einrichtung fortsetzen</Button>
      {/if}
      {#if server}
        <Button type="button" variant="outline" onclick={() => (addressOpen = true)}>Adresse ändern</Button>
      {/if}
      <Button type="button" variant="outline" disabled={busy} onclick={load}>Zustand aktualisieren</Button>
      {#if context && canRemoveServer(context)}
        <Button type="button" variant="outline" onclick={() => (removeOpen = true)}>Entfernen</Button>
      {/if}
    </div>
  {/if}
</FormSection>

<Dialog bind:open={addressOpen} title="Adresse ändern" description="Unter dieser Adresse erreichen Geräte den Server. Gekoppelte Handys behalten die alte Adresse und werden neu gekoppelt.">
  {#if addressOpen && server}
    <AddressPicker {adapters} port={install?.setup?.port ?? 0} current={server.address} bind:address={newAddress} />
  {/if}
  {#snippet footer()}
    <Button type="button" variant="outline" onclick={() => (addressOpen = false)}>Abbrechen</Button>
    <Button type="button" disabled={newAddress === null} onclick={saveAddress}>Speichern</Button>
  {/snippet}
</Dialog>

<ConfirmDialog
  bind:open={removeOpen}
  title="Server auf diesem PC entfernen?"
  description={`Zettel beendet den Server und entfernt die Aufgabe „Zettel Server“ und die Firewall-Regel; Windows fragt einmal nach. Die Daten bleiben im Ordner ${install?.setup?.dataDir ?? "des Servers"}.${pairedAddress ? " Die Kopplung dieser App bleibt eingetragen; entferne sie oben unter Kopplung, wenn du sie nicht mehr brauchst." : ""}`}
  confirmLabel="Entfernen"
  destructive
  onConfirm={remove}
/>
