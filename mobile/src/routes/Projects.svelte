<script lang="ts">
  import EmptyState from "$lib/ui/EmptyState.svelte";
  import { centsToEur } from "$lib/utils/money";
  import type { Project } from "../api";
  import BackLink from "../components/BackLink.svelte";
  import Freshness from "../components/Freshness.svelte";
  import PageTitle from "../components/PageTitle.svelte";
  import RequiresPairing from "../components/RequiresPairing.svelte";
  import { loadWhilePaired, Reading } from "../reading.svelte";

  const projects = new Reading<{ projects: Project[] }>({ kind: "projects" });
  loadWhilePaired(() => projects);
</script>

<BackLink href="/uebersicht" label="Übersicht" />
<PageTitle title="Projekte" />
<RequiresPairing message="Projekte erscheinen hier, sobald die App mit einem Zettel Server gekoppelt ist.">
  <Freshness reading={projects} />
  {#if projects.data}
    {#if projects.data.projects.length === 0}
      <EmptyState message="Keine aktiven Projekte." />
    {:else}
      <ul class="divide-y rounded-xl bg-surface">
        {#each projects.data.projects as project (project.id)}
          <li class="flex items-start justify-between gap-3 px-4 py-3">
            <div class="min-w-0">
              <p class="font-bold">{project.name}</p>
              {#if project.customerName}
                <p class="truncate text-sm text-muted-foreground">{project.customerName}</p>
              {/if}
            </div>
            {#if project.hourlyRateCent !== null}
              <span class="shrink-0 text-sm text-muted-foreground tabular-nums">{centsToEur(project.hourlyRateCent)} / Std.</span>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  {/if}
</RequiresPairing>
