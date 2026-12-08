<script lang="ts">
  import { untrack } from "svelte";
  import {
    addressOptions,
    hostProblem,
    preselectedAddress,
    serverAddress,
  } from "../server-setup-state";
  import type { SetupAdapter } from "$lib/device/server-setup";
  import { Field, Input } from "$lib/ui";

  type Props = {
    adapters: readonly SetupAdapter[];
    port: number;
    /** The address that is stored at the server now, if any: it is chosen first when an adapter has it or it is a name. */
    current?: string | null;
    /** The chosen address (`https://<host>:<port>`); `null` while the choice is not complete. */
    address: string | null;
  };
  let { adapters, port, current = null, address = $bindable() }: Props = $props();

  const CUSTOM = "custom";

  const options = $derived(addressOptions(adapters));

  function hostOf(origin: string | null): string | null {
    try {
      return origin === null ? null : new URL(origin).hostname;
    } catch {
      return null;
    }
  }

  let choice = $state<string | null>(null);
  let customHost = $state("");
  let touched = $state(false);

  // The opening choice: the stored address, else the home network; a stored name stays a name.
  $effect.pre(() => {
    if (choice !== null) return;
    const currentHost = hostOf(untrack(() => current));
    if (currentHost !== null) {
      const known = options.some((option) => option.address === currentHost);
      choice = known ? currentHost : CUSTOM;
      if (!known) customHost = currentHost;
      return;
    }
    choice = preselectedAddress(options);
  });

  const customProblem = $derived(choice === CUSTOM ? hostProblem(customHost) : null);

  $effect(() => {
    if (choice === null) address = null;
    else if (choice === CUSTOM) address = customProblem === null ? serverAddress(customHost, port) : null;
    else address = serverAddress(choice, port);
  });
</script>

<fieldset class="space-y-2">
  <legend class="sr-only">Adresse dieses PCs im Netzwerk</legend>
  {#each options as option (option.address)}
    <label class="flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-sm select-none has-[:checked]:border-primary">
      <input type="radio" name="server-address" class="mt-1 accent-primary" value={option.address} bind:group={choice} />
      <span class="min-w-0">
        <span class="block font-semibold">{option.address}</span>
        <span class="block text-[12.5px] text-muted-foreground">
          {option.adapter.name}{option.adapter.description ? ` · ${option.adapter.description}` : ""}
        </span>
        {#if option.note}
          <span class="mt-0.5 block text-[12.5px] text-status-warn">{option.note}</span>
        {/if}
      </span>
    </label>
  {/each}
  <label class="flex cursor-pointer items-start gap-2.5 rounded-lg border p-3 text-sm select-none has-[:checked]:border-primary">
    <input type="radio" name="server-address" class="mt-1 accent-primary" value={CUSTOM} bind:group={choice} />
    <span class="min-w-0 flex-1">
      <span class="block font-semibold">Eigener Name oder eigene Adresse</span>
      <span class="block text-[12.5px] text-muted-foreground">
        Etwa ein Name im Heimnetz, den dein Router vergibt. Zettel prüft ihn nicht.
      </span>
    </span>
  </label>
  {#if choice === CUSTOM}
    <Field label="Name oder Adresse" required error={touched ? customProblem : null}>
      <Input bind:value={customHost} placeholder="zettel.heim" autocomplete="off" spellcheck={false} onblur={() => (touched = true)} />
    </Field>
  {/if}
</fieldset>
