<script lang="ts">
  import SettingsShell from "./SettingsShell.svelte";
  import BackupSection from "./BackupSection.svelte";
  import AutoBackupSection from "./AutoBackupSection.svelte";
  import IntegritySection from "./IntegritySection.svelte";
  import ProcedureDocSection from "./ProcedureDocSection.svelte";
  import SandboxSection from "./SandboxSection.svelte";
  import CliSection from "./CliSection.svelte";
  import { isConnected } from "$lib/core/transport";
</script>

<SettingsShell
  page="/settings/data"
  description="Deine Daten liegen nur auf diesem Rechner. Sichere sie regelmäßig."
>
  <BackupSection />
  <AutoBackupSection />
  <IntegritySection />
  <ProcedureDocSection />
  {#if !isConnected()}
    <SandboxSection />
  {/if}
  <CliSection />
</SettingsShell>
