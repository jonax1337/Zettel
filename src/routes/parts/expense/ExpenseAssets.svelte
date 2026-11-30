<script lang="ts">
  import { errorMessage } from "$lib/utils/error-message";
  import { link, push } from "svelte-spa-router";
  import { listAssetsOfExpense, type AssetRecord } from "$lib/db/assets";
  import { assetReference } from "$lib/assets/rules";
  import { Button, FormSection, toast } from "$lib/ui";
  import { Plus } from "$lib/brand-icons";
  import { centsToEur } from "$lib/utils/money";

  type Props = {
    expenseId: number;
    /** A position of the expense is in a category for fixed assets. */
    hasAssetItems: boolean;
  };
  let { expenseId, hasAssetItems }: Props = $props();

  let assets = $state<AssetRecord[]>([]);

  $effect(() => {
    listAssetsOfExpense(expenseId)
      .then((loaded) => (assets = loaded))
      .catch((e) => toast.error("Anlagen konnten nicht geladen werden", errorMessage(e)));
  });
</script>

{#if hasAssetItems || assets.length > 0}
  <FormSection
    title="Anlagevermögen"
    description={assets.length
      ? "Diese Ausgabe hat Anlagegüter gekauft; sie wirken über die AfA, nicht als Betriebsausgabe."
      : "Positionen der Kategorie Anlagegut zählen nicht als Betriebsausgabe. Erfasse sie im Anlageverzeichnis, sonst fehlt die AfA."}
  >
    {#snippet actions()}
      <Button type="button" variant="outline" onclick={() => push(`/assets/new?expense=${expenseId}`)}>
        <Plus />
        Anlagegut erfassen
      </Button>
    {/snippet}
    {#if assets.length}
      <ul class="space-y-1 text-sm">
        {#each assets as asset (asset.id)}
          <li>
            <a href={`/assets/${asset.id}`} use:link class="font-semibold hover:underline focus-visible:underline">
              {assetReference(asset.id)}
            </a>
            <span>{asset.name}</span>
            <span class="text-muted-foreground tabular-nums">· {centsToEur(asset.costCent)}</span>
          </li>
        {/each}
      </ul>
    {/if}
  </FormSection>
{/if}
