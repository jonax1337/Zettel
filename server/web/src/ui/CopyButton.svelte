<script lang="ts">
  import { Check, Copy } from "$lib/brand-icons";
  import Button from "$lib/ui/Button.svelte";
  import { toast } from "$lib/ui/toast.svelte";
  import { COPY_FAILED, copyText } from "../clipboard";

  type Props = { text: string; label?: string; ariaLabel?: string };
  let { text, label = "Kopieren", ariaLabel }: Props = $props();

  const CONFIRMATION_MS = 2000;
  let copied = $state(false);

  async function copy() {
    if (!(await copyText(text))) return toast.error(COPY_FAILED);
    copied = true;
    setTimeout(() => (copied = false), CONFIRMATION_MS);
  }
</script>

<Button type="button" variant="outline" size="sm" onclick={copy} aria-label={ariaLabel}>
  {#if copied}<Check class="size-4" />Kopiert{:else}<Copy class="size-4" />{label}{/if}
</Button>
