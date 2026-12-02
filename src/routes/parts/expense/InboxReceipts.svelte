<script lang="ts">
  import type { InboxFile } from "$lib/inbox";
  import { Button } from "$lib/ui";
  import { formatDate } from "$lib/utils/date";

  type Props = {
    files: InboxFile[];
    onCapture: (file: InboxFile) => void;
    onSetAside: (file: InboxFile) => void;
  };
  let { files, onCapture, onSetAside }: Props = $props();
</script>

{#if files.length > 0}
  <section class="mb-6" aria-labelledby="inbox-title">
    <div class="mb-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
      <h2 id="inbox-title" class="font-semibold">
        Zu erfassen <span class="ml-1 tabular-nums text-muted-foreground">{files.length}</span>
      </h2>
      <span class="text-[13px] text-muted-foreground">Belege im Eingangsordner, noch ohne Ausgabe.</span>
    </div>
    <table class="data-list">
      <tbody>
        {#each files as file (file.path)}
          <tr>
            <td class="w-full"><span class="line-clamp-1 break-all" title={file.path}>{file.name}</span></td>
            <td class="whitespace-nowrap text-muted-foreground tabular-nums">{formatDate(file.modifiedUnix)}</td>
            <td class="whitespace-nowrap text-right">
              <Button size="sm" variant="outline" onclick={() => onCapture(file)}>Erfassen</Button>
              <Button size="sm" variant="ghost" onclick={() => onSetAside(file)}>Aussortieren</Button>
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
  </section>
{/if}
