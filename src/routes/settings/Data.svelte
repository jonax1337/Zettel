<script lang="ts">
  import { isConnected } from "$lib/core/transport";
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
  <BackupSection />
  <AutoBackupSection />
  <IntegritySection />
  <ProcedureDocSection />
  {#if !connected}
    <SandboxSection />
  {/if}
  <CliSection />
</SettingsShell>
