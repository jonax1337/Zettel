<script lang="ts">
  import { link } from "svelte-spa-router";
  import { Database } from "$lib/brand-icons";
  import { StatusBadge } from "$lib/ui";
  import { connectionWatch } from "$lib/device/connection-watch.svelte";
  import { version as appVersion } from "../../../package.json";
  import { CONNECTION_STATUS } from "./connection-status";

  const view = $derived(connectionWatch.view);
  const info = $derived(view.state === "connected" ? view.info : null);
  const name = $derived(info?.name ?? "Zettel Server");
  const title = $derived(
    `${info ? `${info.address}, Server ${info.version ?? "unbekannt"}, ` : ""}Zettel v${appVersion}. Öffnet die Einstellungen zum Zettel Server.`,
  );
</script>

<!-- Stands where the tenant switcher does: a connected app has one data set, the server's. -->
<a
  href="/settings/advanced"
  use:link
  {title}
  class="flex min-h-10 w-full min-w-0 items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-sidebar-foreground transition-colors hover:bg-sidebar-hover"
>
  <span class="grid size-6 shrink-0 place-items-center rounded-[7px] bg-coral text-[#241f23]" aria-hidden="true">
    <Database class="size-3.5" />
  </span>
  <span class="min-w-0 flex-1 space-y-1">
    <b class="block truncate text-[13px] leading-tight font-bold">{name}</b>
    <StatusBadge status={view.state} table={CONNECTION_STATUS} class="h-[18px] px-2 text-[11px]" />
  </span>
</a>
