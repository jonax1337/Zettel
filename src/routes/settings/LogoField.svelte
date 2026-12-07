<script lang="ts">
  import { untrack } from "svelte";
  import { errorMessage } from "$lib/utils/error-message";
  import { keptLogo, pickFile } from "$lib/device/upload";
  import { Button, Input, Label, toast } from "$lib/ui";
  import { Image, X } from "$lib/brand-icons";

  type Props = { path: string | null };
  let { path = $bindable() }: Props = $props();

  // The logo the settings hold now; a new pick keeps it until the settings are saved.
  const saved = untrack(() => path);
  let uploading = $state(false);

  async function pickLogo() {
    try {
      const picked = await pickFile({ filters: [{ name: "Bilder", extensions: ["png", "jpg", "jpeg", "svg"] }] });
      if (!picked) return;
      uploading = true;
      path = await keptLogo(picked, saved);
    } catch (e) {
      toast.error("Logo konnte nicht gewählt werden", errorMessage(e));
    } finally {
      uploading = false;
    }
  }
</script>

<div class="flex flex-col gap-1.5">
  <Label class="font-bold">Logo-Datei</Label>
  <div class="flex items-center gap-2">
    <Input bind:value={path} placeholder="Kein Logo ausgewählt" class="flex-1" readonly />
    <Button type="button" variant="outline" onclick={pickLogo} disabled={uploading}>
      <Image />
      Wählen…
    </Button>
    {#if path}
      <Button
        type="button"
        variant="ghost"
        size="icon"
        onclick={() => (path = null)}
        aria-label="Logo entfernen"
      >
        <X />
      </Button>
    {/if}
  </div>
  <p class="text-[12.5px] text-muted-foreground">PNG, JPG oder SVG.</p>
</div>
