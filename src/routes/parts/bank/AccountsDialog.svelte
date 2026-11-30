<script lang="ts">
  import { errorMessage } from "$lib/utils/error-message";
  import { Button, Dialog, Field, Input, toast } from "$lib/ui";
  import { renameBankAccount } from "$lib/db/bank";
  import type { BankAccount } from "$lib/db/schema";

  type Props = {
    open: boolean;
    accounts: BankAccount[];
    onSaved: () => Promise<void>;
  };
  let { open = $bindable(), accounts, onSaved }: Props = $props();

  let names = $state<Record<number, string>>({});
  let saving = $state(false);

  $effect(() => {
    if (open) names = Object.fromEntries(accounts.map((a) => [a.id, a.name]));
  });

  async function save() {
    if (saving) return;
    saving = true;
    try {
      for (const account of accounts) {
        if (names[account.id] !== account.name) await renameBankAccount(account.id, names[account.id]);
      }
      open = false;
      await onSaved();
      toast.success("Konten gespeichert");
    } catch (e) {
      toast.error("Speichern fehlgeschlagen", errorMessage(e));
    } finally {
      saving = false;
    }
  }
</script>

<Dialog bind:open title="Konten benennen" description="Die Namen erscheinen im Filter und an den Umsätzen.">
  <div class="flex flex-col gap-3">
    {#each accounts as account (account.id)}
      <Field label={account.iban}>
        <Input bind:value={names[account.id]} />
      </Field>
    {/each}
  </div>
  {#snippet footer()}
    <Button variant="outline" onclick={() => (open = false)} disabled={saving}>Abbrechen</Button>
    <Button onclick={save} disabled={saving}>{saving ? "Speichere…" : "Speichern"}</Button>
  {/snippet}
</Dialog>
