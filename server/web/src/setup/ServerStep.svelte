<script lang="ts">
  import { tick, untrack } from "svelte";
  import { ArrowRight, Loader2 } from "$lib/brand-icons";
  import Button from "$lib/ui/Button.svelte";
  import CheckField from "$lib/ui/CheckField.svelte";
  import Field from "$lib/ui/Field.svelte";
  import { focusFirstInvalid } from "$lib/ui/field-a11y";
  import FormSection from "$lib/ui/FormSection.svelte";
  import Input from "$lib/ui/Input.svelte";
  import type { SetupApi } from "../api";
  import type { SetupInfo } from "../contract";
  import CopyButton from "../ui/CopyButton.svelte";
  import Notice from "../ui/Notice.svelte";
  import StepActions from "../ui/StepActions.svelte";
  import { addressMode, addressProblem, certificateHint, LOCALHOST_WARNING, pointsToThisMachine, proposedAddress } from "./setup-flow";

  type Props = {
    api: SetupApi;
    info: SetupInfo;
    onDone: (info: SetupInfo) => void;
    onBack: () => void;
    fail: (e: unknown) => string | null;
  };
  let { api, info, onDone, onBack, fail }: Props = $props();

  const NAME_MAX_LENGTH = 64;
  const mode = $derived(addressMode(info));
  const ADDRESS_HINTS = {
    "public-url": "Die Adresse ist beim Start festgelegt (--public-url).",
    locked: "Ein Gerät ist schon gekoppelt, die Adresse bleibt, wie sie ist. Ändern geht in der Verwaltung des Servers.",
    free: "So erreichen deine Geräte den Server. Vorgeschlagen ist die Adresse, unter der du diese Seite gerade geöffnet hast; im Heimnetz ist ein Name oder eine feste Adresse besser als eine, die der Router neu vergibt.",
  };

  // The fields start from what the server has; they are the user's from then on.
  let name = $state(untrack(() => info.name));
  let address = $state(untrack(() => proposedAddress(info, location.origin)));
  let nameProblem = $state<string | null>(null);
  let addressError = $state<string | null>(null);
  let updateCheck = $state(untrack(() => info.updateCheck));
  let formError = $state<string | null>(null);
  let busy = $state(false);
  let form = $state<HTMLFormElement>();

  const warnAboutAddress = $derived(mode === "free" && pointsToThisMachine(address));

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    formError = null;
    nameProblem = name.trim() === "" ? "Gib dem Server einen Namen, an dem du ihn auf deinen Geräten erkennst." : null;
    addressError = mode === "free" ? addressProblem(address) : null;
    if (nameProblem || addressError) {
      await tick();
      focusFirstInvalid(form!);
      return;
    }
    busy = true;
    try {
      let saved = await api.change({ name: name.trim(), ...(mode === "free" ? { address: address.trim() } : {}) });
      if (updateCheck !== saved.updateCheck) saved = await api.setUpdateCheck(updateCheck);
      onDone(saved);
    } catch (e) {
      formError = fail(e);
    } finally {
      busy = false;
    }
  }
</script>

<form bind:this={form} onsubmit={submit} novalidate>
  <FormSection title="Server" description="Name und Adresse, unter denen deine Geräte den Server finden.">
    <div class="space-y-4">
      <Field label="Name des Servers" required error={nameProblem} hint="Erscheint in den Apps und in der Verwaltung.">
        <Input name="server-name" autocomplete="off" maxlength={NAME_MAX_LENGTH} bind:value={name} />
      </Field>
      <Field label="Adresse für Geräte" required={mode === "free"} error={addressError} hint={ADDRESS_HINTS[mode]}>
        <Input name="server-address" inputmode="url" autocomplete="off" spellcheck={false} readonly={mode !== "free"} class={mode !== "free" ? "bg-surface" : undefined} bind:value={address} />
      </Field>
      {#if warnAboutAddress}<Notice tone="warning">{LOCALHOST_WARNING}</Notice>{/if}
    </div>
  </FormSection>

  <FormSection title="Updates" description="Der Server kann nachsehen, ob es eine neuere Version von ihm gibt, damit du ihn vor den Desktop-Apps aktualisieren kannst.">
    <CheckField
      bind:checked={updateCheck}
      label="Nach neuen Versionen suchen"
      hint="Dafür lädt der Server einmal am Tag eine kleine, signierte Datei von github.com, ohne Kennung; GitHub sieht nur die Adresse deines Servers im Netz. Ohne Haken schickt er nichts. Du kannst das später in der Verwaltung unter Updates ändern."
    />
  </FormSection>

  <FormSection title="Zertifikat" description={certificateHint(info.fingerprint)}>
    {#if info.fingerprint}
      <div class="flex items-center gap-2.5 rounded-lg border bg-surface py-2 pr-2 pl-3.5">
        <div class="min-w-0 flex-1">
          <p class="text-xs text-muted-foreground">Fingerabdruck (SHA-256)</p>
          <p class="mono select-all">{info.fingerprint}</p>
        </div>
        <CopyButton text={info.fingerprint} ariaLabel="Fingerabdruck kopieren" />
      </div>
    {/if}
  </FormSection>

  {#if formError}<Notice tone="bad" class="mt-5">{formError}</Notice>{/if}

  <StepActions back={onBack} {busy}>
    <Button type="submit" disabled={busy} class="group">
      {#if busy}<Loader2 class="size-4 animate-spin" />Speichere…{:else}Speichern und weiter<ArrowRight class="size-4 transition-transform group-hover:translate-x-0.5" />{/if}
    </Button>
  </StepActions>
</form>
