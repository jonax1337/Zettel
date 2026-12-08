<script lang="ts">
  import { onMount } from "svelte";
  import { push } from "svelte-spa-router";
  import { Check } from "$lib/brand-icons";
  import { isConnected } from "$lib/core/transport";
  import { nextConnectionMode, type ConnectionMode } from "$lib/device/connection-mode";
  import { coreServerAddress } from "$lib/device/core-server";
  import { changeServerSetup } from "$lib/device/server-admin";
  import { isUnsupportedSystem } from "$lib/device/server-install";
  import type { FolderState } from "$lib/device/server-setup";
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
  import { readSetupFacts, type SetupFacts } from "./server-setup-run";
  import {
    DEFAULT_SERVER_PORT,
    SETUP_STEPS,
    hasForeignTask,
    isInstalled,
    nextStep,
    previousStep,
    resumeStep,
    takeOverReplacesData,
    type SetupStep,
  } from "./server-setup-state";

  const SETTINGS_SERVER = "/settings/server";
  const runningMode: ConnectionMode = isConnected() ? "connected" : "local";

  let loaded = $state<SetupFacts | null>(null);
  let unsupported = $state(false);
  let loadError = $state<string | null>(null);
  let step = $state<SetupStep>("folder");
  let folder = $state("");
  /** What the folder held when it was chosen; unknown when the assistant resumes behind that step. */
  let folderState = $state<FolderState | null>(null);
  let port = $state(String(DEFAULT_SERVER_PORT));
  let address = $state<string | null>(null);

  onMount(load);

  /** Reads what the PC says: an interrupted run goes on where task, folder and server stand. */
  async function load() {
    try {
      const facts = await readSetupFacts();
      loaded = facts;
      if (facts.install.setup !== null) {
        folder = facts.install.setup.dataDir;
        port = String(facts.install.setup.port);
      }
      address = facts.server?.address ?? null;
      step = resumeStep(facts);
    } catch (e) {
      if (isUnsupportedSystem(e)) unsupported = true;
      else loadError = errorMessage(e);
    }
  }

  const stepIndex = $derived(SETUP_STEPS.findIndex((entry) => entry.step === step));
  /** Task and rule are set up for this folder and port: they stay as they are, the assistant only goes on. */
  const settled = $derived(loaded !== null && isInstalled(loaded.install));

  function go(to: SetupStep | null) {
    if (to !== null) step = to;
  }

  const back = (from: SetupStep) => () => go(previousStep(from));
  const forward = (from: SetupStep) => () => go(nextStep(from));
  const finish = () => push(SETTINGS_SERVER);

  /** The address is given to the server right away when it runs; before the elevated step it is kept for after it. */
  async function chooseAddress(chosen: string) {
    if (!loaded) return;
    if (!settled) {
      go(nextStep("address"));
      return;
    }
    const server = await changeServerSetup({ address: chosen });
    loaded.server = server;
    address = server.address;
    go(resumeStep({ install: loaded.install, server }));
  }

  /** Pairing and a pairing's undoing change what the next start is: read both again. */
  async function readPairing() {
    if (!loaded) return;
    const [pairedAddress, nextMode] = await Promise.all([coreServerAddress(), nextConnectionMode()]);
    loaded.pairedAddress = pairedAddress;
    loaded.nextMode = nextMode;
  }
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
        onNext={(checked, state) => {
          folder = checked;
          folderState = state;
          go("address");
        }}
      />
    {:else if step === "address"}
      <AddressStep
        bind:port
        bind:address
        {settled}
        onBack={settled ? undefined : back("address")}
        onNext={chooseAddress}
      />
    {:else if step === "install"}
      <InstallStep
        install={loaded.install}
        {folder}
        port={Number(port)}
        {address}
        onBack={settled ? undefined : back("install")}
        onInstall={(install) => {
          if (loaded) loaded.install = install;
        }}
        onServer={(server) => {
          if (!loaded) return;
          loaded.server = server;
          go(resumeStep({ install: loaded.install, server }));
        }}
      />
    {:else if step === "data"}
      <DataStep
        context={{ sandbox: loaded.sandbox, connected: runningMode === "connected" }}
        replacesData={takeOverReplacesData(loaded.server, folderState)}
        onNext={forward("data")}
      />
    {:else if step === "pairing" && loaded.server}
      <PairingStep
        install={loaded.install}
        server={loaded.server}
        pairedAddress={loaded.pairedAddress}
        {runningMode}
        onPairingChanged={readPairing}
        onNext={forward("pairing")}
      />
    {:else if step === "switch"}
      <SwitchStep {runningMode} nextMode={loaded.nextMode} onFinish={finish} />
    {/if}
  {/if}
</div>
