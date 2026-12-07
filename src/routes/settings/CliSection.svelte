<script lang="ts">
  import { errorMessage } from "$lib/utils/error-message";
  import { onMount } from "svelte";
  import { isConnected } from "$lib/core/transport";
  import { cliPath as installedCliPath } from "$lib/device/cli";
  import { Button, toast, FormSection } from "$lib/ui";
  import { Copy } from "$lib/brand-icons";

  const connected = isConnected();
  let cliPath = $state<string | null>(null);

  onMount(async () => {
    cliPath = await installedCliPath().catch(() => null);
  });

  async function copyPath() {
    if (!cliPath) return;
    try {
      await navigator.clipboard.writeText(cliPath);
      toast.success("Pfad kopiert");
    } catch (e) {
      toast.error("Pfad konnte nicht kopiert werden", errorMessage(e));
    }
  }
</script>

{#if cliPath}
  <FormSection level={3}
    title="Kommandozeile"
    description={connected
      ? "Die Kommandozeile arbeitet nur mit der Datenbank dieses Rechners, nicht mit den Daten des Zettel Servers, mit denen die App jetzt arbeitet. Hilfe: zettel-cli -h."
      : "Dieselben Daten per Terminal bedienen (Rechnungen, Angebote, Mahnungen, Kunden; --json für Skripte). Hilfe: zettel-cli -h. Nicht parallel zur laufenden App schreiben."}
  >
    <div class="flex items-center gap-2">
      <code class="flex-1 truncate rounded-md bg-surface px-2.5 py-1.5 text-xs">{cliPath}</code>
      <Button variant="outline" size="sm" onclick={copyPath}>
        <Copy class="size-4" />
        Kopieren
      </Button>
    </div>
  </FormSection>
{/if}
