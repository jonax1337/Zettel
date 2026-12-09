<script lang="ts">
  import { errorMessage } from "$lib/utils/error-message";
  import SettingsShell from "./SettingsShell.svelte";
  import { Button, toast, PERSISTENT_TOAST, CheckField } from "$lib/ui";
  import { RefreshCw } from "$lib/brand-icons";
  import { version as appVersion } from "../../../package.json";
  import { checkForUpdate, currentUpdateTarget, getUpdateChannel, setUpdateChannel } from "$lib/device/updater";
  import { updateTarget } from "$lib/device/update-gate";
  import { runningConnectionMode } from "$lib/device/connection-mode";
  import { connectionWatch } from "$lib/device/connection-watch.svelte";
  import { versionLabel } from "$lib/utils/version-order";
  import { cn } from "$lib/utils";
  import { untrack } from "svelte";

  let updateChecking = $state(false);
  let betaUpdates = $state(getUpdateChannel() === "beta");
  // The last check in this session: undefined = not checked yet, null = up to date, otherwise the version found.
  let latestVersion = $state<string | null | undefined>(undefined);

  // Why a connected app takes no update (or only the server's version); the last check can say more.
  let heldBack = $state<string | null>(null);

  const connectedToServer = runningConnectionMode() === "connected";
  const view = $derived(connectionWatch.view);

  // A reason found by the last check belongs to the state it was found in: once the link changes (the
  // server was updated, say), the live reason below stands in for it.
  $effect(() => {
    void view.state;
    untrack(() => (heldBack = null));
  });
  const serverVersion = $derived(
    view.state === "connected" ? view.info.version : view.state === "versionMismatch" ? view.serverVersion : null,
  );
  const target = $derived(updateTarget(runningConnectionMode(), view, appVersion));
  const gateReason = $derived(target.kind === "hold" || target.kind === "inform" ? target.reason : null);

  const status = $derived(
    latestVersion === undefined
      ? "noch nicht geprüft"
      : latestVersion === null
        ? heldBack
          ? "kein Update möglich"
          : "aktuell"
        : `${versionLabel(latestVersion)} verfügbar`,
  );

  function onBetaUpdatesChange(enabled: boolean) {
    try {
      setUpdateChannel(enabled ? "beta" : "stable");
    } catch (e) {
      betaUpdates = !enabled;
      toast.error("Einstellung nicht gespeichert", errorMessage(e));
      return;
    }
    if (enabled) void onCheckUpdate();
  }

  async function onCheckUpdate() {
    updateChecking = true;
    try {
      const result = await checkForUpdate(await currentUpdateTarget());
      heldBack = result.notice;
      if (result.available) {
        latestVersion = result.version;
        const { install } = result;
        if (install) {
          toast.action(
            `Update ${versionLabel(result.version)} verfügbar`,
            { label: "Installieren", onClick: () => install() },
            { description: "Klick zum Herunterladen und Neustarten.", duration: PERSISTENT_TOAST },
          );
        } else {
          toast.show(`${versionLabel(result.version)} verfügbar: zuerst den Zettel Server aktualisieren`);
        }
      } else {
        latestVersion = null;
        if (result.notice) toast.show("Kein Update installiert", { description: result.notice });
        else toast.success("Bereits aktuell.", `Installierte Version: v${appVersion}`);
      }
    } catch (e) {
      toast.error("Update-Prüfung fehlgeschlagen", errorMessage(e));
    } finally {
      updateChecking = false;
    }
  }
</script>

<SettingsShell
  page="/settings/updates"
  description="Zettel prüft beim Start, ob es eine neue Version gibt."
>
  <dl class="mb-5 grid max-w-sm grid-cols-[auto_1fr] gap-x-[18px] gap-y-1.5">
    <dt class="text-muted-foreground">Installiert</dt>
    <dd class="m-0 text-right font-semibold tabular-nums">v{appVersion}</dd>
    {#if connectedToServer}
      <dt class="text-muted-foreground">Zettel Server</dt>
      <dd class="m-0 text-right font-semibold tabular-nums">{serverVersion ? `v${serverVersion}` : "unbekannt"}</dd>
    {/if}
    <dt class="text-muted-foreground">Stand</dt>
    <dd class="m-0 text-right font-semibold">{status}</dd>
  </dl>
  {#if connectedToServer && (heldBack ?? gateReason)}
    <p class="mb-5 max-w-md text-[13px] text-muted-foreground">{heldBack ?? gateReason}</p>
  {/if}

  <Button type="button" variant="outline" onclick={onCheckUpdate} disabled={updateChecking}>
    <RefreshCw class={cn("size-4", updateChecking && "animate-spin")} />
    {updateChecking ? "Prüfe…" : "Nach Updates suchen"}
  </Button>

  <div class="mt-6 border-t pt-5">
    <CheckField
      bind:checked={betaUpdates}
      onCheckedChange={onBetaUpdatesChange}
      disabled={updateChecking}
      label="Beta-Updates erhalten"
      hint="Release Candidates vor dem offiziellen Release erhalten. Beim Abschalten bleibt die installierte Version, bis eine neuere stabile Version erscheint."
    />
  </div>
</SettingsShell>
