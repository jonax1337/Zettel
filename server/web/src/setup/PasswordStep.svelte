<script lang="ts">
  import { tick } from "svelte";
  import { ArrowRight, Loader2 } from "$lib/brand-icons";
  import Button from "$lib/ui/Button.svelte";
  import Field from "$lib/ui/Field.svelte";
  import { focusFirstInvalid } from "$lib/ui/field-a11y";
  import FormSection from "$lib/ui/FormSection.svelte";
  import Input from "$lib/ui/Input.svelte";
  import type { SetupApi } from "../api";
  import type { SetupInfo } from "../contract";
  import { hasProblems, MIN_PASSWORD_LENGTH, passwordProblems, type PasswordProblems } from "../password-rules";
  import Notice from "../ui/Notice.svelte";
  import StepActions from "../ui/StepActions.svelte";

  type Props = {
    api: SetupApi;
    info: SetupInfo;
    onDone: (info: SetupInfo) => void;
    /** Turns a failed call into the message for this step, or null where the page changed instead. */
    fail: (e: unknown) => string | null;
    /** Why the page came back here: a later step found that there is no password yet. */
    notice?: string | null;
  };
  let { api, info, onDone, fail, notice = null }: Props = $props();

  let password = $state("");
  let repeat = $state("");
  let problems = $state<PasswordProblems>({});
  let formError = $state<string | null>(null);
  let busy = $state(false);
  let form = $state<HTMLFormElement>();

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    formError = null;
    // The password of a server that has one stays unless the fields are filled: "Weiter" then only goes on.
    if (info.adminPasswordSet && password === "" && repeat === "") return onDone(info);
    problems = passwordProblems(password, repeat);
    if (hasProblems(problems)) {
      await tick();
      focusFirstInvalid(form!);
      return;
    }
    busy = true;
    try {
      await api.setPassword(password);
      onDone(await api.info());
    } catch (e) {
      formError = fail(e);
    } finally {
      busy = false;
    }
  }
</script>

<form bind:this={form} onsubmit={submit} novalidate>
  <FormSection
    title="Passwort für die Verwaltung"
    description="Damit meldest du dich später im Browser unter /admin an: Geräte verwalten, Backups ziehen, den Server einstellen. Ohne dieses Passwort geht in der Einrichtung nichts weiter."
  >
    <div class="space-y-4">
      {#if notice}<Notice tone="warning">{notice}</Notice>{/if}
      {#if info.adminPasswordSet}
        <Notice>Das Passwort ist schon festgelegt. Gib hier ein neues ein, um es zu ersetzen, oder gehe einfach weiter.</Notice>
      {/if}
      <Field label="Passwort" required={!info.adminPasswordSet} hint="Mindestens {MIN_PASSWORD_LENGTH} Zeichen. Ein Satz aus mehreren Wörtern ist gut zu merken und schwer zu erraten." error={problems.password}>
        <Input type="password" name="new-password" autocomplete="new-password" bind:value={password} />
      </Field>
      <Field label="Passwort wiederholen" required={!info.adminPasswordSet} error={problems.repeat}>
        <Input type="password" name="repeat-password" autocomplete="new-password" bind:value={repeat} />
      </Field>
      {#if formError}<Notice tone="bad">{formError}</Notice>{/if}
    </div>
  </FormSection>

  <StepActions {busy}>
    <Button type="submit" disabled={busy} class="group">
      {#if busy}<Loader2 class="size-4 animate-spin" />Speichere…{:else}Weiter<ArrowRight class="size-4 transition-transform group-hover:translate-x-0.5" />{/if}
    </Button>
  </StepActions>
</form>
