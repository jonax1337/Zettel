<script lang="ts">
  import { tick } from "svelte";
  import { ArrowRight, Loader2 } from "$lib/brand-icons";
  import Button from "$lib/ui/Button.svelte";
  import Field from "$lib/ui/Field.svelte";
  import { focusFirstInvalid } from "$lib/ui/field-a11y";
  import FormSection from "$lib/ui/FormSection.svelte";
  import Input from "$lib/ui/Input.svelte";
  import { ApiError, NETWORK_ERROR_CODE, type SetupApi } from "../api";
  import type { RestoreReport, SetupInfo } from "../contract";
  import { formatBytes } from "../format";
  import { warnBeforeLeaving } from "../leave-warning";
  import Notice from "../ui/Notice.svelte";
  import StepActions from "../ui/StepActions.svelte";
  import { backupProblem, brokenUploadText, classifyProblem, ENCRYPTED_MAGIC, GIGABYTE, IMPORT_LOCKED, isEncryptedBackup, restoreFailureText } from "./setup-flow";

  type Props = {
    api: SetupApi;
    info: SetupInfo;
    /** Whether a backup was restored already (the page remembers it across steps). */
    imported: RestoreReport | null;
    onImported: (report: RestoreReport) => void;
    onInfo: (info: SetupInfo) => void;
    onNext: () => void;
    onBack: () => void;
    fail: (e: unknown) => string | null;
  };
  let { api, info, imported, onImported, onInfo, onNext, onBack, fail }: Props = $props();

  type Phase = "idle" | "uploading" | "restoring";

  let file = $state<File | null>(null);
  let encrypted = $state(false);
  let backupPassword = $state("");
  let fileError = $state<string | null>(null);
  let passwordError = $state<string | null>(null);
  let formError = $state<string | null>(null);
  let phase = $state<Phase>("idle");
  let sent = $state(0);
  let form = $state<HTMLFormElement>();

  const busy = $derived(phase !== "idle");
  $effect(() => (busy ? warnBeforeLeaving() : undefined));
  const percent = $derived(file && file.size > 0 ? Math.min(100, Math.floor((sent / file.size) * 100)) : 0);

  async function choose(event: Event) {
    file = (event.currentTarget as HTMLInputElement).files?.[0] ?? null;
    fileError = null;
    // The password is asked for before the upload: a wrong one costs the upload, the server keeps nothing of a refused backup.
    encrypted = file !== null && isEncryptedBackup(await file.slice(0, ENCRYPTED_MAGIC.length).text());
  }

  async function checked(): Promise<File | null> {
    fileError = file ? null : "Wähle zuerst die ZIP-Datei eines Backups.";
    passwordError = file && encrypted && backupPassword === "" ? "Das Backup ist verschlüsselt: Gib sein Passwort ein." : null;
    if (file && !passwordError) fileError = backupProblem(file, await file.slice(0, ENCRYPTED_MAGIC.length).text(), info);
    if (fileError || passwordError) {
      await tick();
      focusFirstInvalid(form!);
      return null;
    }
    return file;
  }

  async function upload(chosen: File): Promise<string | null> {
    phase = "uploading";
    sent = 0;
    try {
      return (await api.upload(chosen, (loaded) => (sent = loaded))).name;
    } catch (e) {
      // A server that refuses an upload before it reads it closes the connection: what the setup allows now says whether the cause was the lock.
      if (e instanceof ApiError && e.code === NETWORK_ERROR_CODE) {
        const current = await api.info().catch(() => null);
        if (current) onInfo(current);
        formError = current ? brokenUploadText(current) : e.message;
      } else formError = fail(e);
      return null;
    }
  }

  async function restore(name: string) {
    phase = "restoring";
    try {
      onImported(await api.restore(name, encrypted ? backupPassword : null));
    } catch (e) {
      // A lost session, a closed setup or a missing password change the page; only the rest is this restore's own failure.
      const problem = classifyProblem(e);
      formError = problem.kind === "other" && e instanceof ApiError ? restoreFailureText(e, problem.message) : fail(e);
    }
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    formError = null;
    const chosen = await checked();
    if (!chosen) return;
    try {
      const name = await upload(chosen);
      if (name) await restore(name);
    } finally {
      phase = "idle";
    }
  }
</script>

<form bind:this={form} onsubmit={submit} novalidate>
  <FormSection
    title="Daten übernehmen"
    description="Soll dieser Server die Daten einer Desktop-App oder eines anderen Servers übernehmen, spiele das Backup ein, bevor du Geräte koppelst. Es ersetzt die leere Datenbank dieses Servers. Das ist optional: ohne Backup startest du mit einem leeren Datenbestand."
  >
    {#if imported}
      <div class="space-y-3.5">
        <Notice tone="ok">Das Backup ist eingespielt. Koppele jetzt Geräte und schließe die Einrichtung ab. Nach einem Neustart des Servers gibt es keinen Einrichtungslink mehr.</Notice>
        <pre class="mono rounded-lg border bg-surface p-3.5 whitespace-pre-wrap" aria-label="Bericht der Wiederherstellung">{imported.text}</pre>
      </div>
    {:else if !info.setupLink.import}
      <Notice tone="warning">{IMPORT_LOCKED}</Notice>
    {:else}
      <div class="space-y-4">
        <Field
          label="Backup (ZIP-Datei)"
          error={fileError}
          hint="Backups erzeugt die Desktop-App unter Einstellungen → Daten und Backup, ein Server mit „zettel-server backup“. Erlaubt sind bis zu {info.backupMaxBytes / GIGABYTE} GB; der Server braucht freien Platz für das Doppelte der Größe plus 1 GB, er hat {formatBytes(info.backupFreeBytes)} frei."
        >
          <Input type="file" accept=".zip,application/zip" autocomplete="off" disabled={busy} onchange={choose} />
        </Field>
        {#if encrypted}
          <Field label="Passwort des Backups" required error={passwordError} hint="Das Backup ist verschlüsselt (ZETTEL-ENC-1).">
            <Input type="password" name="backup-password" autocomplete="off" disabled={busy} bind:value={backupPassword} />
          </Field>
        {/if}
        {#if phase === "uploading"}
          <div role="status" class="space-y-1.5 text-[13px]">
            <p>Das Backup wird hochgeladen, {percent} %. Lass die Seite offen, das dauert bei großen Backups.</p>
            <progress class="block h-2 w-full accent-primary" max={file?.size} value={sent} aria-label="Fortschritt des Hochladens"></progress>
          </div>
        {:else if phase === "restoring"}
          <p role="status" class="flex items-center gap-2 text-[13px]"><Loader2 class="size-4 animate-spin" />Das Backup wird eingespielt. Lass die Seite offen.</p>
        {/if}
        {#if formError}<Notice tone="bad">{formError}</Notice>{/if}
      </div>
    {/if}
  </FormSection>

  <StepActions back={onBack} {busy}>
    {#if imported || !info.setupLink.import}
      <Button type="button" class="group" onclick={onNext}>Weiter<ArrowRight class="size-4 transition-transform group-hover:translate-x-0.5" /></Button>
    {:else}
      <Button type="submit" disabled={busy}>Backup einspielen</Button>
      <Button type="button" variant="outline" disabled={busy} onclick={onNext}>Überspringen</Button>
    {/if}
  </StepActions>
</form>
