<script lang="ts">
  import { link, router } from "svelte-spa-router";
  import { cn } from "$lib/utils";
  import { TABS } from "../tabs";

  // A tab stays marked on its sub-pages (/einstellungen/koppeln under /einstellungen); "/" is only the start page.
  const isCurrent = (path: string) =>
    router.location === path || (path !== "/" && router.location.startsWith(`${path}/`));
</script>

<nav
  aria-label="Bereiche"
  class="grid shrink-0 grid-cols-4 border-t bg-background pb-(--inset-bottom)"
>
  {#each TABS as tab (tab.path)}
    {@const current = isCurrent(tab.path)}
    {@const count = tab.count?.() ?? 0}
    <a
      href={tab.path}
      use:link
      aria-current={current ? "page" : undefined}
      class={cn(
        "flex h-14 flex-col items-center justify-center gap-0.5 text-[11.5px] font-bold transition-colors",
        current ? "text-primary" : "text-muted-foreground",
      )}
    >
      <span class="relative">
        <tab.icon size={24} filled={current} />
        {#if count > 0}
          <span
            class="absolute -top-1 -right-2.5 min-w-4 rounded-full bg-primary px-1 text-center text-[10.5px] leading-4 text-primary-foreground tabular-nums"
            aria-label={`${count} im Ausgangskorb`}
          >
            {count}
          </span>
        {/if}
      </span>
      {tab.label}
    </a>
  {/each}
</nav>
