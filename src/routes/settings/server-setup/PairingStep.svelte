<script lang="ts">
  import { ArrowRight, Check, QrCode } from "$lib/brand-icons";
  import { coreServerAddress, unpairCoreServer } from "$lib/device/core-server";
  import type { ConnectionMode } from "$lib/device/connection-mode";
  import { issuePhoneCode, pairThisAppWithLocalServer } from "$lib/device/server-admin";
  import type { ServerPairingCode, ServerSetupInfo, SetupState } from "$lib/device/server-setup";
  import { errorMessage } from "$lib/utils/error-message";
  import { Button, ConfirmDialog, FormSection, toast } from "$lib/ui";
  import { desktopDeviceName, pairingStatus, publicNetworkHint } from "../server-setup-state";
  import PhoneCode from "./PhoneCode.svelte";
  import PublicNetworkHint from "./PublicNetworkHint.svelte";
  import StepButtons from "./StepButtons.svelte";

  type Props = {
    install: SetupState;
    server: ServerSetupInfo;
    pairedAddress: string | null;
    runningMode: ConnectionMode;
    /** This app's pairing changed (paired, or unpaired from another server). */
    onPairingChanged: (address: string | null) => void;
    onNext: () => void;
  };
  let { install, server, pairedAddress, runningMode, onPairingChanged, onNext }: Props = $props();

  const status = $derived(pairingStatus(pairedAddress, install.setup, runningMode));
  const networkHint = $derived(publicNetworkHint(install.homeProfile));

  let busy = $state(false);
  let failure = $state<string | null>(null);
  let unpairOpen = $state(false);
  let phoneCode = $state<ServerPairingCode | null>(null);
  let phoneFailure = $state<string | null>(null);

  async function pairThisApp() {
    busy = true;
    failure = null;
    try {
      await pairThisAppWithLocalServer(desktopDeviceName(server.name));
      onPairingChanged(await coreServerAddress());
    } catch (e) {
      failure = errorMessage(e);
    } finally {
      busy = false;
    }
  }

  async function unpair() {
    try {
      await unpairCoreServer();
      onPairingChanged(null);
      toast.success("Kopplung entfernt", "Am anderen Server lässt sich das Gerät in der Geräteverwaltung sperren.");
    } catch (e) {
      toast.error("Kopplung konnte nicht entfernt werden", errorMessage(e));
    }
  }

  async function showPhoneCode() {
    phoneFailure = null;
    try {
      phoneCode = await issuePhoneCode();
    } catch (e) {
      phoneFailure = errorMessage(e);
    }
  }
</script>

<FormSection level={3} title="Diese App koppeln" description="Zettel koppelt sich selbst mit dem Server auf diesem PC, über die Adresse 127.0.0.1: Ändert sich die Adresse des PCs im Netzwerk, bleibt die Kopplung.">
  {#if status.kind === "this"}
    <p class="flex items-center gap-2 text-sm font-semibold"><Check class="size-4 text-status-ok" /> Diese App ist mit dem Server gekoppelt.</p>
  {:else if status.kind === "other"}
    <div class="space-y-3 text-sm">
      <p>
        Diese App ist schon mit einem anderen Zettel Server gekoppelt: <code class="[overflow-wrap:anywhere]">{status.address}</code>. Zettel löst eine Kopplung nie von selbst.
      </p>
      {#if status.canUnpair}
        <Button type="button" variant="outline" onclick={() => (unpairOpen = true)}>Kopplung mit dem anderen Server lösen…</Button>
      {:else}
        <p class="text-muted-foreground">
          Die App arbeitet gerade mit diesem Server. Stelle unter Einstellungen → Zettel Server auf „Lokal“ um und starte Zettel neu, dann lässt sich die Kopplung lösen.
        </p>
      {/if}
    </div>
  {:else}
    <Button type="button" disabled={busy} onclick={pairThisApp}>{busy ? "Kopple…" : "Diese App koppeln"}</Button>
  {/if}
  {#if failure}
    <p class="mt-3 text-sm text-destructive" role="alert">{failure}</p>
  {/if}
</FormSection>

<FormSection level={3} title="Handy koppeln" description="Optional. Jedes Handy braucht einen eigenen Code; du kannst weitere später in den Einstellungen unter Zettel Server ausstellen.">
  {#if networkHint}
    <div class="mb-3"><PublicNetworkHint text={networkHint} /></div>
  {/if}
  {#if phoneCode}
    <PhoneCode code={phoneCode} />
  {/if}
  <div class={phoneCode ? "mt-3" : undefined}>
    <Button type="button" variant="outline" onclick={showPhoneCode}>
      <QrCode class="size-4" />
      {phoneCode ? "Neuen Code anzeigen" : "Code für das Handy anzeigen"}
    </Button>
  </div>
  {#if phoneFailure}
    <p class="mt-3 text-sm text-destructive" role="alert">{phoneFailure}</p>
  {/if}
</FormSection>

<!-- The filled button of the view is the pairing until this app is paired, then the way on. -->
<StepButtons>
  {#if status.kind === "this"}
    <Button type="button" onclick={onNext}>
      Weiter
      <ArrowRight class="size-4" />
    </Button>
  {/if}
</StepButtons>

<ConfirmDialog
  bind:open={unpairOpen}
  title="Kopplung mit dem anderen Server lösen?"
  description={`Diese App vergisst die Kopplung mit ${status.kind === "other" ? status.address : "dem anderen Server"}. Dort bleibt das Gerät eingetragen, bis du es in der Geräteverwaltung sperrst. Danach koppelt sie sich mit dem Server auf diesem PC.`}
  confirmLabel="Kopplung lösen"
  destructive
  onConfirm={unpair}
/>
