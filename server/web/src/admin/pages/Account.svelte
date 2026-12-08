<script lang="ts">
  import { tick } from "svelte";
  import { Loader2 } from "$lib/brand-icons";
  import Button from "$lib/ui/Button.svelte";
  import ConfirmDialog from "$lib/ui/ConfirmDialog.svelte";
  import Field from "$lib/ui/Field.svelte";
  import { focusFirstInvalid } from "$lib/ui/field-a11y";
  import FormSection from "$lib/ui/FormSection.svelte";
  import Input from "$lib/ui/Input.svelte";
  import AdminPageHeader from "../../ui/AdminPageHeader.svelte";
  import { toast } from "$lib/ui/toast.svelte";
  import { errorMessage } from "$lib/utils/error-message";
  import { ApiError, LOGIN_FAILED_CODE } from "../../api";
  import { changeProblems, hasProblems, MIN_PASSWORD_LENGTH, type ChangeProblems } from "../../password-rules";
  import { loginProblem } from "../admin-state";
  import { adminApi, endSession, loadSession } from "../session.svelte";

  const SESSIONS_ENDED_NOTICE = "Du hast alle Sitzungen abgemeldet. Melde dich neu an.";

  let current = $state("");
  let next = $state("");
  let repeat = $state("");
  let problems = $state<ChangeProblems>({});
  let busy = $state(false);
  let confirming = $state(false);
  let form = $state<HTMLFormElement>();

  async function change(event: SubmitEvent) {
    event.preventDefault();
    problems = changeProblems(current, next, repeat);
    if (hasProblems(problems)) {
      await tick();
      return void focusFirstInvalid(form!);
    }
    busy = true;
    try {
      await adminApi.changePassword(current, next);
      current = next = repeat = "";
      // The server rotated this session: the CSRF token changed with it.
      await loadSession();
      toast.success("Passwort geändert", "Alle anderen Sitzungen sind abgemeldet.");
    } catch (e) {
      const wrongCurrent = e instanceof ApiError && e.code === LOGIN_FAILED_CODE;
      problems = wrongCurrent ? { current: "Das aktuelle Passwort stimmt nicht." } : { password: loginProblem(e) };
      await tick();
      focusFirstInvalid(form!);
    } finally {
      busy = false;
    }
  }

  async function revokeAll() {
    try {
      await adminApi.revokeSessions();
      endSession(SESSIONS_ENDED_NOTICE);
    } catch (e) {
      toast.error("Sitzungen konnten nicht abgemeldet werden", errorMessage(e));
    }
  }
</script>

<AdminPageHeader title="Konto" subtitle="Das Passwort der Verwaltung und die Sitzungen, die damit angemeldet sind." />

<div class="max-w-[640px]">
  <form bind:this={form} onsubmit={change} novalidate>
    <FormSection title="Passwort ändern" description="Nach der Änderung sind alle anderen Browser abgemeldet; dieser bleibt angemeldet.">
      <div class="space-y-4">
        <Field label="Aktuelles Passwort" required error={problems.current}>
          <Input type="password" name="current-password" autocomplete="current-password" bind:value={current} />
        </Field>
        <Field label="Neues Passwort" required error={problems.password} hint="Mindestens {MIN_PASSWORD_LENGTH} Zeichen.">
          <Input type="password" name="new-password" autocomplete="new-password" bind:value={next} />
        </Field>
        <Field label="Neues Passwort wiederholen" required error={problems.repeat}>
          <Input type="password" name="repeat-password" autocomplete="new-password" bind:value={repeat} />
        </Field>
        <Button type="submit" disabled={busy}>
          {#if busy}<Loader2 class="size-4 animate-spin" />Ändere…{:else}Passwort ändern{/if}
        </Button>
      </div>
    </FormSection>
  </form>

  <div class="mt-10">
    <FormSection title="Sitzungen" description="Meldet jeden Browser ab, der gerade bei der Verwaltung angemeldet ist, auch diesen. Danach meldest du dich neu an.">
      <Button type="button" variant="destructive" onclick={() => (confirming = true)}>Alle Sitzungen abmelden</Button>
    </FormSection>
  </div>
</div>

<ConfirmDialog
  bind:open={confirming}
  title="Alle Sitzungen abmelden?"
  description="Auch diese Sitzung endet, du meldest dich danach neu an. Alle anderen Browser sind sofort abgemeldet."
  confirmLabel="Alle abmelden"
  cancelLabel="Abbrechen"
  destructive
  onConfirm={revokeAll}
/>
