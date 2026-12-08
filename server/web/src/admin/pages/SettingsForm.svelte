<script lang="ts">
  import { tick, untrack } from "svelte";
  import { Loader2 } from "$lib/brand-icons";
  import Button from "$lib/ui/Button.svelte";
  import Field from "$lib/ui/Field.svelte";
  import { focusFirstInvalid } from "$lib/ui/field-a11y";
  import FormSection from "$lib/ui/FormSection.svelte";
  import Input from "$lib/ui/Input.svelte";
  import SaveBar from "$lib/ui/SaveBar.svelte";
  import { toast } from "$lib/ui/toast.svelte";
  import { errorMessage } from "$lib/utils/error-message";
  import type { SetupDescription } from "../../contract";
  import Notice from "../../ui/Notice.svelte";
  import { addressProblem, LOCALHOST_WARNING, pointsToThisMachine } from "../../setup/setup-flow";
  import { settingsChange } from "../admin-state";
  import { adminApi, session } from "../session.svelte";

  type Props = { current: SetupDescription; onSaved: (saved: SetupDescription) => void };
  let { current, onSaved }: Props = $props();

  const NAME_MAX_LENGTH = 64;
  // The fields start from what the server has; they are the user's from then on.
  let name = $state(untrack(() => current.name));
  let address = $state(untrack(() => current.address ?? current.effectiveAddress));
  // What the field started with, then what the server last saved: only a change is sent, so that saving the name alone leaves an address the server works out itself (and one --public-url overrides) as it is.
  let savedAddress = $state(untrack(() => current.address ?? current.effectiveAddress));
  let nameProblem = $state<string | null>(null);
  let addressError = $state<string | null>(null);
  let busy = $state(false);
  let form = $state<HTMLFormElement>();

  const warnAboutAddress = $derived(pointsToThisMachine(address));

  async function save(event: SubmitEvent) {
    event.preventDefault();
    nameProblem = name.trim() === "" ? "Gib dem Server einen Namen, an dem du ihn auf deinen Geräten erkennst." : null;
    const change = settingsChange({ name, address }, savedAddress);
    addressError = change.address === undefined ? null : addressProblem(address);
    if (nameProblem || addressError) {
      await tick();
      return void focusFirstInvalid(form!);
    }
    busy = true;
    try {
      const saved = await adminApi.changeSetup(change);
      savedAddress = saved.address ?? saved.effectiveAddress;
      session.serverName = saved.name;
      onSaved(saved);
      toast.success("Einstellungen gespeichert");
    } catch (e) {
      addressError = errorMessage(e);
      await tick();
      focusFirstInvalid(form!);
    } finally {
      busy = false;
    }
  }
</script>

<form bind:this={form} onsubmit={save} novalidate class="max-w-[45rem]">
  <FormSection title="Server">
    <div class="space-y-4">
      <Field label="Name des Servers" required error={nameProblem} hint="Erscheint in den Apps und in der Verwaltung.">
        <Input name="server-name" autocomplete="off" maxlength={NAME_MAX_LENGTH} bind:value={name} />
      </Field>
      <Field label="Adresse für Geräte" required error={addressError} hint="Die Adresse, die neue Kopplungscodes tragen.">
        <Input name="server-address" inputmode="url" autocomplete="off" spellcheck={false} bind:value={address} />
      </Field>
      {#if warnAboutAddress}<Notice tone="warning">{LOCALHOST_WARNING}</Notice>{/if}
      {#if current.addressOverridden}
        <Notice>Beim Start ist mit --public-url eine andere Adresse festgelegt: <b class="mono">{current.effectiveAddress}</b>. Sie gilt in neuen Kopplungscodes, solange der Server so läuft; die gespeicherte Adresse greift erst ohne diese Option.</Notice>
      {/if}
      <Notice tone="warning">Handys, die schon gekoppelt sind, behalten die alte Adresse. Ändert sich die Adresse des Servers, müssen sie neu gekoppelt werden.</Notice>
    </div>
  </FormSection>

  <SaveBar>
    <Button type="submit" disabled={busy}>
      {#if busy}<Loader2 class="size-4 animate-spin" />Speichere…{:else}Speichern{/if}
    </Button>
  </SaveBar>
</form>
