<script lang="ts">
  import PageHeader from "$lib/ui/PageHeader.svelte";
  import PairingPanel from "../../ui/PairingPanel.svelte";
  import { adminApi } from "../session.svelte";
</script>

<PageHeader title="Gerät koppeln" subtitle="Erzeuge einen Code für ein Handy oder eine Desktop-App; das Gerät gibt ihn einmal ein oder scannt ihn." />

<div class="max-w-[640px]"><PairingPanel primary issue={adminApi.issueCode} /></div>
