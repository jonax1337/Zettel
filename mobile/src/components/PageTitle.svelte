<script lang="ts">
  type Props = { title: string; subtitle?: string };

  let { title, subtitle }: Props = $props();
</script>

<header class="mb-5">
  <h1>{title}</h1>
  {#if subtitle}
    <p class="mt-1 text-sm text-muted-foreground">{subtitle}</p>
  {/if}
</header>
