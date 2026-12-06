<script lang="ts">
  import { errorMessage } from "$lib/utils/error-message";
  import { isConnected } from "$lib/core/transport";
  import { open } from "$lib/device/dialog";
  import { pathForCore } from "$lib/device/upload";
  import { Button, Input, Label, toast } from "$lib/ui";
  import { Image, X } from "$lib/brand-icons";

  type Props = { path: string | null };
  let { path = $bindable() }: Props = $props();

  // Connected, the path is one of the server (the copy of the picked file); a typed path of this computer would mean nothing there.
  const connected = isConnected();
  let uploading = $state(false);

  async function pickLogo() {
    try {
      const picked = await open({
        multiple: false,
        filters: [{ name: "Bilder", extensions: ["png", "jpg", "jpeg", "svg"] }],
      });
      if (typeof picked !== "string") return;
      uploading = true;
      path = await pathForCore(picked, "logo");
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
    <Input bind:value={path} placeholder="Kein Logo ausgewählt" class="flex-1" readonly={connected} />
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
