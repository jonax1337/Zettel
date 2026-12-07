<script lang="ts">
  import { Check } from "$lib/brand-icons";
  import { installServer } from "$lib/device/server-install";
  import type { ServerSetupInfo, SetupState } from "$lib/device/server-setup";
  import { errorMessage } from "$lib/utils/error-message";
  import { Button, FormSection } from "$lib/ui";
  import { settleNewServer } from "../server-setup-run";
  import { isInstalled } from "../server-setup-state";
  import StepButtons from "./StepButtons.svelte";

  type Props = {
    install: SetupState;
    folder: string;
    port: number;
    /** What the elevated step cannot set (the server has to run first): given to the server afterwards. */
    address: string | null;
    /** Without it there is no way back: the task and the rule are set up for this folder and port already. */
    onBack?: () => void;
    /** The state right after the elevated step, before the server answers: a wait that fails then starts from it. */
    onInstall: (install: SetupState) => void;
    /** The server's description of itself, once it answers. */
    onServer: (server: ServerSetupInfo) => void;
  };
  let { install, folder, port, address, onBack, onInstall, onServer }: Props = $props();

  let busy = $state(false);
  let failure = $state<string | null>(null);

  // Task, rule and file are there already (an interrupted run): only the server's answer is missing.
  const installed = $derived(isInstalled(install));

  async function run() {
    busy = true;
    failure = null;
    try {
      if (!installed) onInstall(await installServer(folder, port));
      onServer(await settleNewServer(address));
    } catch (e) {
      failure = errorMessage(e);
    } finally {
      busy = false;
    }
  }
</script>

<FormSection
  level={3}
  title="Firewall und Autostart"
  description={installed
    ? "Aufgabe und Firewall-Regel sind eingerichtet. Der Server antwortet noch nicht; er startet gerade oder die Aufgabe läuft nicht."
    : "Zettel richtet jetzt zwei Dinge ein, die Windows nur mit Administratorrechten erlaubt. Windows fragt dafür einmal nach."}
>
  <dl class="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 text-sm">
    <dt class="text-muted-foreground">Datenordner</dt>
    <dd class="font-semibold [overflow-wrap:anywhere]">{folder}</dd>
    <dt class="text-muted-foreground">Adresse</dt>
    <dd class="font-semibold">{address ?? "noch keine"}</dd>
    <dt class="text-muted-foreground">Port</dt>
    <dd class="font-semibold">{port}</dd>
  </dl>
  {#if !installed}
    <ul class="mt-4 space-y-2 text-[13px] text-muted-foreground">
      <li>
        <span class="font-semibold text-foreground">Firewall-Regel:</span> öffnet den Port nur in privaten Netzwerken und nur für den Server von Zettel.
      </li>
      <li>
        <span class="font-semibold text-foreground">Aufgabe „Zettel Server“:</span> startet den Server mit dem PC, ohne dass jemand angemeldet ist, wenn du Administrator bist und selbst bestätigst; sonst bei deiner Anmeldung (dann läuft der Server nur, solange du angemeldet bist). Sie startet ihn auch nach einem Absturz neu. Es wird kein Windows-Kennwort gespeichert.
      </li>
    </ul>
  {/if}
  {#if failure}
    <p class="mt-4 text-sm text-destructive" role="alert">{failure}</p>
  {/if}
</FormSection>

<StepButtons {onBack} disabled={busy}>
  <Button type="button" disabled={busy} onclick={run}>
    {#if busy}
      {installed ? "Warte auf den Server…" : "Warte auf Windows…"}
    {:else if installed}
      Erneut prüfen
    {:else}
      Einrichten
      <Check class="size-4" />
    {/if}
  </Button>
</StepButtons>
