<script lang="ts">
  import { tick } from "svelte";
  import { Loader2 } from "$lib/brand-icons";
  import Button from "$lib/ui/Button.svelte";
  import Dialog from "$lib/ui/Dialog.svelte";
  import Field from "$lib/ui/Field.svelte";
  import { focusFirstInvalid } from "$lib/ui/field-a11y";
  import Input from "$lib/ui/Input.svelte";
  import { errorMessage } from "$lib/utils/error-message";
  import { ApiError, LOGIN_FAILED_CODE, UPDATE_REJECTED_CODE } from "../api";
  import type { InstallAccepted } from "../contract";
  import Notice from "../ui/Notice.svelte";
  import { adminApi } from "./session.svelte";

  type Props = {
    open?: boolean;
    /** The version the update goes to. */
    version: string;
    /** The last run failed: the password also confirms that failure, as the updater asks for. */
    confirmFailed: boolean;
    /** The run is asked for; `requestedAt` was taken before the request left. */
    onStarted: (accepted: InstallAccepted, requestedAt: number) => void;
    /** The updater's check refused the version (the feed offers another one by now): the page shows the version it offers now. */
    onRefused: () => void;
  };
  let { open = $bindable(false), version, confirmFailed, onStarted, onRefused }: Props = $props();

  let password = $state("");
  let problem = $state<string | null>(null);
  let failure = $state<string | null>(null);
  let busy = $state(false);
  let form = $state<HTMLFormElement>();

  // A dialog that is opened again starts empty: a password does not wait in the page.
  $effect(() => {
    if (!open) return;
    password = "";
    problem = null;
    failure = null;
  });

  async function start(event: SubmitEvent) {
    event.preventDefault();
    failure = null;
    problem = password === "" ? "Gib dein Passwort für die Verwaltung ein." : null;
    if (problem) {
      await tick();
      return void focusFirstInvalid(form!);
    }
    busy = true;
    const requestedAt = Date.now();
    try {
      const accepted = await adminApi.installUpdate({ version, adminPassword: password, ...(confirmFailed ? { confirmFailed: true } : {}) });
      password = "";
      open = false;
      onStarted(accepted, requestedAt);
    } catch (e) {
      if (e instanceof ApiError && e.code === LOGIN_FAILED_CODE) {
        problem = "Das Passwort stimmt nicht.";
        password = "";
        busy = false;
        await tick();
        return void focusFirstInvalid(form!);
      }
      failure = errorMessage(e);
      if (e instanceof ApiError && e.code === UPDATE_REJECTED_CODE) onRefused();
    } finally {
      busy = false;
    }
  }
</script>

<Dialog
  bind:open
  dismissible={!busy}
  title={confirmFailed ? `Fehler bestätigen und auf Version ${version} aktualisieren?` : `Auf Version ${version} aktualisieren?`}
>
  <form id="update-install-form" bind:this={form} onsubmit={start} novalidate class="space-y-4">
    <p class="text-sm text-muted-foreground">
      Der Server legt zuerst ein Backup an, geht dann in Wartung und startet mit der neuen Version neu. Handy und Desktop-App sind in dieser Zeit nicht verbunden.
      Wird die neue Version nicht gesund, rollt der Updater automatisch zurück.
    </p>
    {#if confirmFailed}
      <Notice tone="warning">Das letzte Update ist fehlgeschlagen. Mit deinem Passwort bestätigst du diesen Fehler und erlaubst einen neuen Versuch.</Notice>
    {/if}
    <Field label="Dein Passwort für die Verwaltung" required error={problem} hint="Zur Sicherheit fragt das Update noch einmal danach.">
      <Input type="password" name="admin-password" autocomplete="current-password" disabled={busy} bind:value={password} />
    </Field>
    {#if failure}<Notice tone="bad">{failure}</Notice>{/if}
  </form>
  {#snippet footer()}
    <Button variant="outline" disabled={busy} onclick={() => (open = false)}>Abbrechen</Button>
    <Button type="submit" form="update-install-form" disabled={busy}>
      {#if busy}<Loader2 class="size-4 animate-spin" />Starte…{:else}Update starten{/if}
    </Button>
  {/snippet}
</Dialog>
