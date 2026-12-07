<script lang="ts">
  import { onMount } from "svelte";
  import { push } from "svelte-spa-router";
  import { Check } from "$lib/brand-icons";
  import { isConnected } from "$lib/core/transport";
  import { nextConnectionMode, type ConnectionMode } from "$lib/device/connection-mode";
  import { coreServerAddress } from "$lib/device/core-server";
  import { isSandboxActive } from "$lib/device/data-set";
  import { readServerSetup } from "$lib/device/server-admin";
  import { isUnsupportedSystem, readServerSetupState } from "$lib/device/server-install";
  import type { ServerSetupInfo, SetupState } from "$lib/device/server-setup";
  import { cn } from "$lib/utils";
  import { errorMessage } from "$lib/utils/error-message";
  import { PageHeader } from "$lib/ui";
  import AddressStep from "./server-setup/AddressStep.svelte";
  import DataStep from "./server-setup/DataStep.svelte";
  import FolderStep from "./server-setup/FolderStep.svelte";
  import InstallStep from "./server-setup/InstallStep.svelte";
  import PairingStep from "./server-setup/PairingStep.svelte";
  import SwitchStep from "./server-setup/SwitchStep.svelte";
  import UnsupportedHint from "./server-setup/UnsupportedHint.svelte";
  import {
    DEFAULT_SERVER_PORT,
    SETUP_STEPS,
    hasForeignTask,
    nextStep,
    previousStep,
    resumeStep,
    type SetupStep,
  } from "./server-setup-state";

  type Loaded = {
    install: SetupState;
    server: ServerSetupInfo | null;
    pairedAddress: string | null;
    nextMode: ConnectionMode;
    sandbox: boolean;
  };

  const SETTINGS_SERVER = "/settings/server";
  const runningMode: ConnectionMode = isConnected() ? "connected" : "local";

  let loaded = $state<Loaded | null>(null);
  let unsupported = $state(false);
  let loadError = $state<string | null>(null);
  let step = $state<SetupStep>("folder");
  let folder = $state("");
  let port = $state(String(DEFAULT_SERVER_PORT));
  let address = $state<string | null>(null);

  onMount(load);

  /** Reads what the PC says: an interrupted run goes on where task, folder and server stand. */
  async function load() {
    try {
      const install = await readServerSetupState();
      const [server, pairedAddress, nextMode, sandbox] = await Promise.all([
        // The admin API needs the file of the setup, which names where the server's key is.
        install.setup === null ? null : readServerSetup().catch(() => null),
        coreServerAddress(),
        nextConnectionMode(),
        isSandboxActive(),
      ]);
      loaded = { install, server, pairedAddress, nextMode, sandbox };
      if (install.setup !== null) {
        folder = install.setup.dataDir;
        port = String(install.setup.port);
      }
      address = server?.address ?? null;
      step = resumeStep({ install, server, pairedAddress });
    } catch (e) {
      if (isUnsupportedSystem(e)) unsupported = true;
      else loadError = errorMessage(e);
    }
  }

  const stepIndex = $derived(SETUP_STEPS.findIndex((entry) => entry.step === step));

  function go(to: SetupStep | null) {
    if (to !== null) step = to;
  }

  const back = (from: SetupStep) => () => go(previousStep(from));
  const forward = (from: SetupStep) => () => go(nextStep(from));
  const finish = () => push(SETTINGS_SERVER);
</script>

<PageHeader
  title="Diesen PC zum Server machen"
  subtitle="Zettel richtet den Zettel Server auf diesem PC ein, damit auch dein Handy mit denselben Daten arbeitet."
  back={{ href: SETTINGS_SERVER, label: "Zettel Server" }}
/>

<div class="max-w-[45rem]">
  {#if unsupported}
    <UnsupportedHint />
  {:else if loadError}
    <p class="text-sm text-destructive" role="alert">{loadError}</p>
  {:else if loaded === null}
    <p class="text-sm text-muted-foreground">Lese den Zustand dieses PCs…</p>
  {:else if hasForeignTask(loaded.install)}
    <p class="text-sm text-destructive" role="alert">
      In der Aufgabenplanung liegt schon eine Aufgabe „Zettel Server“, die nicht zu dieser Zettel-Installation gehört oder nicht als dein Benutzer läuft. Zettel ändert und entfernt keine fremde Aufgabe. Lösche oder verschiebe sie in der Aufgabenplanung, wenn sie nicht gebraucht wird.
    </p>
  {:else}
    <ol class="mb-6 flex flex-wrap gap-x-5 gap-y-1.5 text-[13px]" aria-label="Schritte">
      {#each SETUP_STEPS as entry, index (entry.step)}
        <li
          class={cn("flex items-center gap-1.5", index === stepIndex ? "font-bold text-foreground" : "text-muted-foreground")}
          aria-current={index === stepIndex ? "step" : undefined}
        >
          {#if index < stepIndex}
            <Check class="size-3.5 text-status-ok" />
          {:else}
            <span class="tabular-nums">{index + 1}.</span>
          {/if}
          {entry.label}
        </li>
      {/each}
    </ol>

    {#if step === "folder"}
      <FolderStep
        bind:folder
        onNext={(checked) => {
          folder = checked;
          go("address");
        }}
      />
    {:else if step === "address"}
      <AddressStep bind:port bind:address onBack={back("address")} onNext={forward("address")} />
    {:else if step === "install"}
      <InstallStep
        install={loaded.install}
        {folder}
        port={Number(port)}
        {address}
        onBack={back("install")}
        onInstall={(install) => {
          if (loaded) loaded.install = install;
        }}
        onServer={(server) => {
          if (!loaded) return;
          loaded.server = server;
          go(resumeStep({ install: loaded.install, server, pairedAddress: loaded.pairedAddress }));
        }}
      />
    {:else if step === "data"}
      <DataStep context={{ sandbox: loaded.sandbox, connected: runningMode === "connected" }} onNext={forward("data")} />
    {:else if step === "pairing" && loaded.server}
      <PairingStep
        install={loaded.install}
        server={loaded.server}
        pairedAddress={loaded.pairedAddress}
        {runningMode}
        onPairingChanged={(paired) => {
          if (loaded) loaded.pairedAddress = paired;
        }}
        onNext={forward("pairing")}
      />
    {:else if step === "switch"}
      <SwitchStep {runningMode} nextMode={loaded.nextMode} onFinish={finish} />
    {/if}
  {/if}
</div>
