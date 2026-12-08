<script lang="ts">
  import { onMount } from "svelte";
  import { ArrowRight } from "$lib/brand-icons";
  import { listSetupAdapters } from "$lib/device/server-install";
  import type { SetupAdapter } from "$lib/device/server-setup";
  import { errorMessage } from "$lib/utils/error-message";
  import { Button, Field, FormSection, Input } from "$lib/ui";
  import { adapterOfAddress, portProblem, publicNetworkHint } from "../server-setup-state";
  import AddressPicker from "./AddressPicker.svelte";
  import PublicNetworkHint from "./PublicNetworkHint.svelte";
  import StepButtons from "./StepButtons.svelte";

  type Props = {
    /** As text: it is what the field holds while it is typed. */
    port: string;
    address: string | null;
    /** The server is set up: its port is fixed, the address is stored at the server, and there is no way back. */
    settled: boolean;
    onBack?: () => void;
    /** Gets the chosen address; a failure is shown here. */
    onNext: (address: string) => void | Promise<void>;
  };
  let { port = $bindable(), address = $bindable(), settled, onBack, onNext }: Props = $props();

  let adapters = $state<SetupAdapter[] | null>(null);
  let adaptersFailure = $state<string | null>(null);
  let failure = $state<string | null>(null);
  let busy = $state(false);

  onMount(async () => {
    try {
      adapters = await listSetupAdapters();
    } catch (e) {
      adaptersFailure = errorMessage(e);
    }
  });

  const problem = $derived(settled ? null : portProblem(port));
  const networkHint = $derived(publicNetworkHint(adapterOfAddress(address, adapters ?? [])?.profile ?? null));

  async function next() {
    if (address === null) return;
    busy = true;
    failure = null;
    try {
      await onNext(address);
    } catch (e) {
      failure = errorMessage(e);
    } finally {
      busy = false;
    }
  }
</script>

<FormSection
  level={3}
  title="Adresse"
  description="Unter dieser Adresse erreichen Handys und andere Geräte den Server. Gewählt ist das Netzwerk, in dem dein Router hängt; VPN und virtuelle Adapter sind gekennzeichnet, sie erreichen andere Geräte im Heimnetz meist nicht."
>
  {#if adaptersFailure}
    <p class="text-sm text-destructive" role="alert">{adaptersFailure}</p>
  {:else if adapters === null}
    <p class="text-sm text-muted-foreground">Lese die Netzwerke dieses PCs…</p>
  {:else}
    <div class="space-y-4">
      <AddressPicker {adapters} port={problem === null ? Number(port) : 0} current={address} bind:address />
      {#if networkHint}
        <PublicNetworkHint text={networkHint} />
      {/if}
      {#if settled}
        <p class="text-sm text-muted-foreground">Der Server läuft auf Port {port}; der Port lässt sich nur ändern, wenn du den Server entfernst und neu einrichtest.</p>
      {:else}
        <Field label="Port" required error={problem} hint="Auf diesem Port hört der Server. Die Standardeinstellung passt, wenn nichts anderes auf dem PC ihn belegt.">
          <Input bind:value={port} inputmode="numeric" class="w-28" autocomplete="off" />
        </Field>
      {/if}
    </div>
    {#if failure}
      <p class="mt-4 text-sm text-destructive" role="alert">{failure}</p>
    {/if}
  {/if}
</FormSection>

<StepButtons {onBack} disabled={busy}>
  <Button type="button" disabled={busy || address === null || problem !== null} onclick={next}>
    {settled ? (busy ? "Speichere…" : "Speichern") : "Weiter"}
    {#if !settled}<ArrowRight class="size-4" />{/if}
  </Button>
</StepButtons>
