<script lang="ts">
  import { isConnected } from "$lib/core/transport";
  import { FormSection } from "$lib/ui";
  import SettingsShell from "./SettingsShell.svelte";
  import BackupSection from "./BackupSection.svelte";
  import AutoBackupSection from "./AutoBackupSection.svelte";
  import IntegritySection from "./IntegritySection.svelte";
  import ProcedureDocSection from "./ProcedureDocSection.svelte";
  import SandboxSection from "./SandboxSection.svelte";
  import CliSection from "./CliSection.svelte";

  const connected = isConnected();
</script>

<SettingsShell
  page="/settings/data"
  description={connected
    ? "Deine Daten liegen auf dem Zettel Server."
    : "Deine Daten liegen nur auf diesem Rechner. Sichere sie regelmäßig."}
>
  {#if connected}
    <FormSection
      level={3}
      title="Backup und Wiederherstellung"
      description="Verbunden sichert der Zettel Server Datenbank und Belege selbst, nicht diese App."
    >
      <p class="text-[13px] text-muted-foreground">
        Automatische Backups macht der Server nach seinem eigenen Zeitplan in seinem Backup-Ordner
        (<code>documents/Backups/</code> in seinem Datenverzeichnis). Ein Backup von Hand, die Liste und die
        Wiederherstellung laufen auf dem Server: in dessen Verwaltung im Browser unter Backups oder auf der Kommandozeile mit
        <code>zettel-server backup</code>, <code>zettel-server backups</code> und <code>zettel-server restore</code>.
      </p>
    </FormSection>
  {:else}
    <BackupSection />
    <AutoBackupSection />
  {/if}
  <IntegritySection />
  <ProcedureDocSection />
  {#if !connected}
    <SandboxSection />
  {/if}
  <CliSection />
</SettingsShell>
