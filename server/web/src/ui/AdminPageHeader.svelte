<script lang="ts">
  import type { Snippet } from "svelte";
  import PageHeader from "$lib/ui/PageHeader.svelte";

  type Props = { title: string; subtitle?: string; actions?: Snippet };
  let { title, subtitle, actions }: Props = $props();
</script>

<!-- Beside each other the description gets a column of one or two words on a phone: below md the actions go under it. -->
<div class="max-md:[&>header]:flex-col max-md:[&>header]:gap-3 max-md:[&>header>div:last-child]:ml-0">
  <PageHeader {title} {subtitle} {actions} />
</div>
