<script lang="ts">
  import { openUrl } from "$lib/device/opener";
  import { errorMessage } from "$lib/utils/error-message";
  import { Button, toast } from "$lib/ui";

  let { text }: { text: string } = $props();

  async function openNetworkSettings() {
    try {
      await openUrl("ms-settings:network-status");
    } catch (e) {
      toast.error("Die Windows-Einstellungen ließen sich nicht öffnen", errorMessage(e));
    }
  }
</script>

<div class="space-y-2 rounded-lg border border-status-warn p-3 text-[13px]" role="note">
  <p>{text}</p>
  <Button type="button" variant="outline" size="sm" onclick={openNetworkSettings}>Netzwerkeinstellungen öffnen</Button>
</div>
