<script lang="ts">
  import { onMount } from "svelte";
  import AdminPageHeader from "../../ui/AdminPageHeader.svelte";
  import { createLoader } from "../../loader.svelte";
  import LoadBoundary from "../../ui/LoadBoundary.svelte";
  import { adminApi } from "../session.svelte";
  import SettingsForm from "./SettingsForm.svelte";

  const setup = createLoader(adminApi.setup);
  onMount(setup.load);
</script>

<AdminPageHeader title="Einstellungen" subtitle="Name und Adresse, unter denen deine Geräte den Server finden." />

<LoadBoundary loader={setup} what="Die Einstellungen">
  {#snippet children(current)}
    <SettingsForm {current} onSaved={(saved) => (setup.data = saved)} />
  {/snippet}
</LoadBoundary>
