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
    onBack: () => void;
    onNext: () => void;
  };
  let { port = $bindable(), address = $bindable(), onBack, onNext }: Props = $props();

  let adapters = $state<SetupAdapter[] | null>(null);
  let failure = $state<string | null>(null);

  onMount(async () => {
    try {
      adapters = await listSetupAdapters();
    } catch (e) {
      failure = errorMessage(e);
    }
  });

  const problem = $derived(portProblem(port));
  const networkHint = $derived(publicNetworkHint(adapterOfAddress(address, adapters ?? [])?.profile ?? null));
</script>

<FormSection
  level={3}
  title="Adresse"
  description="Unter dieser Adresse erreichen Handys und andere Geräte den Server. Gewählt ist das Netzwerk, in dem dein Router hängt; VPN und virtuelle Adapter sind gekennzeichnet, sie erreichen andere Geräte im Heimnetz meist nicht."
>
  {#if failure}
    <p class="text-sm text-destructive" role="alert">{failure}</p>
  {:else if adapters === null}
    <p class="text-sm text-muted-foreground">Lese die Netzwerke dieses PCs…</p>
  {:else}
    <div class="space-y-4">
      <AddressPicker {adapters} port={problem === null ? Number(port) : 0} current={address} bind:address />
      {#if networkHint}
        <PublicNetworkHint text={networkHint} />
      {/if}
      <Field label="Port" required error={problem} hint="Auf diesem Port hört der Server. Die Standardeinstellung passt, wenn nichts anderes auf dem PC ihn belegt.">
        <Input bind:value={port} inputmode="numeric" class="w-28" autocomplete="off" />
      </Field>
    </div>
  {/if}
</FormSection>

<StepButtons {onBack}>
  <Button type="button" disabled={address === null || problem !== null} onclick={onNext}>
    Weiter
    <ArrowRight class="size-4" />
  </Button>
</StepButtons>
