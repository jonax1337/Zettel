<script lang="ts">
  import EmptyState from "$lib/ui/EmptyState.svelte";
  import PageTitle from "../components/PageTitle.svelte";

  const today = new Intl.DateTimeFormat("de-DE", { weekday: "long", day: "numeric", month: "long" }).format(new Date());
</script>

<PageTitle title="Heute" subtitle={today} />
<EmptyState message="Timer und Zeiteinträge von heute erscheinen hier, sobald die App mit einem Zettel Server gekoppelt ist." />
