<script lang="ts">
  import { onMount } from "svelte";
  import { link } from "svelte-spa-router";
  import Button from "$lib/ui/Button.svelte";
  import FormSection from "$lib/ui/FormSection.svelte";
  import AdminPageHeader from "../../ui/AdminPageHeader.svelte";
  import Stat from "$lib/ui/Stat.svelte";
  import StatRow from "$lib/ui/StatRow.svelte";
  import { createLoader } from "../../loader.svelte";
  import DetailList from "../../ui/DetailList.svelte";
  import LoadBoundary from "../../ui/LoadBoundary.svelte";
  import Notice from "../../ui/Notice.svelte";
  import { overviewStats, serverDetails, storageDetails } from "../admin-state";
  import { adminApi } from "../session.svelte";

  const overview = createLoader(adminApi.overview);
  onMount(overview.load);

  const now = new Date();
</script>

<AdminPageHeader title="Übersicht" subtitle={overview.data ? `${overview.data.name}, Version ${overview.data.version}` : "Dein Zettel Server auf einen Blick."}>
  {#snippet actions()}
    <Button variant="outline" href="/pair">Gerät koppeln</Button>
  {/snippet}
</AdminPageHeader>

<LoadBoundary loader={overview} what="Die Übersicht">
  {#snippet children(data)}
    {@const stats = overviewStats(data, now)}
    {#if data.setupState === "open"}
      <Notice tone="warning" class="mb-5">Die Einrichtung ist noch offen. Solange sie offen ist, lässt der Einrichtungslink aus dem Protokoll noch Änderungen zu: schließe sie mit „Fertig“ ab.</Notice>
    {/if}

    {#if data.update}
      <Notice class="mb-5">Version <b>{data.update.version}</b> ist verfügbar, installiert ist {data.version}. <a href="/updates" use:link class="font-semibold underline underline-offset-4">Zu den Updates</a></Notice>
    {/if}

    <div class="hidden min-[560px]:block">
      <StatRow>{#each stats as stat (stat.label)}<Stat {...stat} />{/each}</StatRow>
    </div>
    <div class="min-[560px]:hidden">
      <StatRow>{#each stats.slice(0, 2) as stat (stat.label)}<Stat {...stat} />{/each}</StatRow>
      <StatRow>{#each stats.slice(2) as stat (stat.label)}<Stat {...stat} />{/each}</StatRow>
    </div>

    <div class="max-w-[45rem]">
      <FormSection title="Server"><DetailList rows={serverDetails(data, now)} /></FormSection>
      <FormSection title="Speicher"><DetailList rows={storageDetails(data)} /></FormSection>
    </div>
  {/snippet}
</LoadBoundary>
