<script lang="ts">
  import { onMount, tick } from "svelte";
  import { Download, Loader2 } from "$lib/brand-icons";
  import Button, { buttonVariants } from "$lib/ui/Button.svelte";
  import ConfirmDialog from "$lib/ui/ConfirmDialog.svelte";
  import EmptyState from "$lib/ui/EmptyState.svelte";
  import Field from "$lib/ui/Field.svelte";
  import { focusFirstInvalid } from "$lib/ui/field-a11y";
  import FormSection from "$lib/ui/FormSection.svelte";
  import Input from "$lib/ui/Input.svelte";
  import AdminPageHeader from "../../ui/AdminPageHeader.svelte";
  import Segmented from "$lib/ui/Segmented.svelte";
  import Select from "$lib/ui/Select.svelte";
  import StatusBadge from "$lib/ui/StatusBadge.svelte";
  import { toast } from "$lib/ui/toast.svelte";
  import { errorMessage } from "$lib/utils/error-message";
  import { ApiError, LOGIN_FAILED_CODE } from "../../api";
  import type { BackupInfo, RestoreReport } from "../../contract";
  import { warnBeforeLeaving } from "../../leave-warning";
  import { createLoader } from "../../loader.svelte";
  import { formatBytes, formatDateTime } from "../../format";
  import ListSummary from "../../ui/ListSummary.svelte";
  import LoadBoundary from "../../ui/LoadBoundary.svelte";
  import Notice from "../../ui/Notice.svelte";
  import { BACKUP_MAX_BYTES, backupLimits, backupProblem, ENCRYPTED_MAGIC, isEncryptedBackup, restoreFailureText } from "../../setup/setup-flow";
  import { BACKUP_KIND_STATUS } from "../admin-state";
  import { adminApi } from "../session.svelte";

  type Source = "list" | "upload";
  const SOURCES = [
    { value: "list", label: "Aus der Liste" },
    { value: "upload", label: "ZIP-Datei hochladen" },
  ];

  const backups = createLoader(async () => [...(await adminApi.backups())].sort((a, b) => b.modified.localeCompare(a.modified)));
  onMount(backups.load);

  let creating = $state(false);
  let source = $state<Source>("list");
  let chosen = $state<string | undefined>();
  let file = $state<File | null>(null);
  /** The first bytes of the file, what the checks before the upload read. */
  let head = $state("");
  let encrypted = $state(false);
  /** The upload that a wrong password at the restore left on the server: the next try restores it instead of sending the file again. */
  let uploaded = $state<string | null>(null);
  let backupPassword = $state("");
  let adminPassword = $state("");
  let problems = $state<{ source?: string; backupPassword?: string; adminPassword?: string }>({});
  let confirming = $state(false);
  let phase = $state<"idle" | "uploading" | "restoring">("idle");
  let sent = $state(0);
  let report = $state<RestoreReport | null>(null);
  let failure = $state<string | null>(null);
  let restoreForm = $state<HTMLFormElement>();

  const busy = $derived(phase !== "idle");
  $effect(() => (busy ? warnBeforeLeaving() : undefined));
  const percent = $derived(file && file.size > 0 ? Math.min(100, Math.floor((sent / file.size) * 100)) : 0);
  const items = $derived((backups.data ?? []).map((b) => ({ value: b.name, label: `${b.name} (${formatBytes(b.size)}, ${formatDateTime(b.modified)})` })));
  const target = $derived(source === "list" ? chosen : file?.name);

  async function create() {
    creating = true;
    try {
      const backup = await adminApi.createBackup();
      backups.data = [backup, ...(backups.data ?? [])];
      toast.success("Backup erstellt", `${backup.name}, ${formatBytes(backup.size)}`);
    } catch (e) {
      toast.error("Backup konnte nicht erstellt werden", errorMessage(e));
    } finally {
      creating = false;
    }
  }

  async function pickFile(event: Event) {
    file = (event.currentTarget as HTMLInputElement).files?.[0] ?? null;
    uploaded = null;
    head = file ? await file.slice(0, ENCRYPTED_MAGIC.length).text() : "";
    encrypted = isEncryptedBackup(head);
  }

  /** What the server would refuse after the first bytes or at its room check, asked before the upload costs minutes. */
  async function uploadProblem(chosen: File): Promise<string | null> {
    const overview = await adminApi.overview().catch(() => null);
    const unknownRoom = { backupMaxBytes: BACKUP_MAX_BYTES, backupFitsBytes: BACKUP_MAX_BYTES, backupFreeBytes: BACKUP_MAX_BYTES };
    return backupProblem(chosen, head, overview ? backupLimits(overview.storage.free) : unknownRoom);
  }

  async function ask(event: SubmitEvent) {
    event.preventDefault();
    failure = null;
    problems = {
      ...(target ? {} : { source: source === "list" ? "Wähle das Backup, das eingespielt werden soll." : "Wähle die ZIP-Datei eines Backups." }),
      ...(source === "upload" && encrypted && backupPassword === "" ? { backupPassword: "Das Backup ist verschlüsselt: Gib sein Passwort ein." } : {}),
      ...(adminPassword === "" ? { adminPassword: "Gib dein Passwort für die Verwaltung ein." } : {}),
    };
    if (!problems.source && source === "upload" && file && !uploaded) {
      const refused = await uploadProblem(file);
      if (refused) problems = { ...problems, source: refused };
    }
    if (Object.keys(problems).length > 0) {
      await tick();
      return void focusFirstInvalid(restoreForm!);
    }
    confirming = true;
  }

  /** Runs from the confirmation, which has closed by then: the progress is on the page, not behind a dialog that looks as if it could cancel. */
  async function restore() {
    const fromList = source === "list";
    const encryptedUpload = !fromList && encrypted;
    report = null;
    failure = null;
    try {
      let name = fromList ? chosen! : uploaded;
      if (!name) {
        phase = "uploading";
        sent = 0;
        name = (await adminApi.uploadBackup(file!, (loaded) => (sent = loaded))).name;
        uploaded = name;
      }
      phase = "restoring";
      report = await adminApi.restore({ name, password: encryptedUpload ? backupPassword : null, adminPassword });
      uploaded = null;
      adminPassword = "";
      backupPassword = "";
      await backups.load();
    } catch (e) {
      // Idle first: the fields are disabled while it runs, and the focus goes to one of them.
      phase = "idle";
      await failed(e, fromList);
    } finally {
      phase = "idle";
    }
  }

  async function failed(e: unknown, fromList: boolean) {
    if (e instanceof ApiError && e.code === LOGIN_FAILED_CODE && !e.removed) {
      // The server kept the upload: only the password is asked for again.
      problems = { adminPassword: "Das Passwort stimmt nicht." };
      adminPassword = "";
      if (fromList) uploaded = null;
      await tick();
      return void focusFirstInvalid(restoreForm!);
    }
    uploaded = null;
    failure = e instanceof ApiError ? restoreFailureText(e) : errorMessage(e);
  }
</script>

<AdminPageHeader title="Backups" subtitle="Sicherungen des ganzen Datenbestands. Die Backups, die der Server selbst erstellt, sind nicht verschlüsselt: Bewahre sie so auf wie die Daten.">
  {#snippet actions()}
    <Button disabled={creating} onclick={create}>
      {#if creating}<Loader2 class="size-4 animate-spin" />Erstelle…{:else}Backup jetzt erstellen{/if}
    </Button>
  {/snippet}
</AdminPageHeader>

{#snippet download(backup: BackupInfo)}
  <a href={adminApi.downloadHref(backup.name)} download={backup.name} class={buttonVariants({ variant: "outline", size: "sm", class: "max-md:min-h-11" })}><Download class="size-4" />Herunterladen</a>
{/snippet}

<LoadBoundary loader={backups} what="Die Backups">
  {#snippet children(list)}
    {#if list.length === 0}
      <EmptyState message="Noch kein Backup vorhanden. Der Server sichert automatisch; mit „Backup jetzt erstellen“ legst du sofort eins an." />
    {:else}
      {@const total = list.reduce((sum: number, b: BackupInfo) => sum + b.size, 0)}
      <table class="data-list hidden md:table">
        <thead><tr><th>Name</th><th>Art</th><th class="text-right">Größe</th><th>Datum</th><th><span class="sr-only">Herunterladen</span></th></tr></thead>
        <tbody>
          {#each list as backup (backup.name)}
            <tr>
              <td class="font-semibold [overflow-wrap:anywhere]">{backup.name}</td>
              <td><StatusBadge status={backup.kind} table={BACKUP_KIND_STATUS} /></td>
              <td class="text-right whitespace-nowrap tabular-nums">{formatBytes(backup.size)}</td>
              <td class="whitespace-nowrap tabular-nums">{formatDateTime(backup.modified)}</td>
              <td class="text-right">
                {@render download(backup)}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
      <ul class="divide-y border-y md:hidden">
        {#each list as backup (backup.name)}
          <li class="space-y-2 py-3 text-sm">
            <div class="flex flex-wrap items-center gap-x-3 gap-y-1.5">
              <p class="font-semibold [overflow-wrap:anywhere]">{backup.name}</p>
              <StatusBadge status={backup.kind} table={BACKUP_KIND_STATUS} />
            </div>
            <p class="text-[13px] text-muted-foreground tabular-nums">{formatBytes(backup.size)} · {formatDateTime(backup.modified)}</p>
            {@render download(backup)}
          </li>
        {/each}
      </ul>
      <ListSummary segments={[{ label: "Backups", value: String(list.length) }, { label: "Zusammen", value: formatBytes(total) }]} />
    {/if}
  {/snippet}
</LoadBoundary>

<form bind:this={restoreForm} onsubmit={ask} novalidate class="mt-10 max-w-[640px]">
  <FormSection
    title="Wiederherstellen"
    description="Spielt ein Backup ein und ersetzt den ganzen Datenbestand des Servers. Der aktuelle Datenbestand bleibt als Backup „pre-restore-…“ erhalten."
  >
    <div class="space-y-4">
      <Segmented bind:value={() => source, (value) => ((source = value as Source), ((problems = {}), (uploaded = null)))} items={SOURCES} ariaLabel="Quelle des Backups" />
      {#if source === "list"}
        <Field label="Backup" required error={problems.source}>
          <Select items={items} bind:value={chosen} placeholder="Backup wählen…" aria-label="Backup" />
        </Field>
      {:else}
        <Field label="Backup (ZIP-Datei)" required error={problems.source} hint="Die Datei wird zum Server hochgeladen und dort wie ein Backup der Liste eingespielt.">
          <Input type="file" accept=".zip,application/zip" autocomplete="off" disabled={busy} onchange={pickFile} />
        </Field>
        {#if encrypted}
          <Field label="Passwort des Backups" required error={problems.backupPassword} hint="Das Backup ist verschlüsselt (ZETTEL-ENC-1).">
            <Input type="password" name="backup-password" autocomplete="off" disabled={busy} bind:value={backupPassword} />
          </Field>
        {/if}
      {/if}
      <Field label="Dein Passwort für die Verwaltung" required error={problems.adminPassword} hint="Zur Sicherheit fragt die Wiederherstellung noch einmal danach.">
        <Input type="password" name="admin-password" autocomplete="current-password" disabled={busy} bind:value={adminPassword} />
      </Field>

      {#if phase === "uploading"}
        <div role="status" class="space-y-1.5 text-[13px]">
          <p>Das Backup wird hochgeladen, {percent} %. Lass die Seite offen.</p>
          <progress class="block h-2 w-full accent-primary" max={file?.size} value={sent} aria-label="Fortschritt des Hochladens"></progress>
        </div>
      {:else if phase === "restoring"}
        <p role="status" class="flex items-center gap-2 text-[13px]"><Loader2 class="size-4 animate-spin" />Das Backup wird eingespielt. Lass die Seite offen.</p>
      {/if}
      {#if uploaded && !busy}
        <Notice>Das Backup „{uploaded}“ liegt schon auf dem Server und wird nicht noch einmal hochgeladen. Gib dein Passwort ein und starte die Wiederherstellung erneut.</Notice>
      {/if}
      {#if failure}<Notice tone="bad">{failure}</Notice>{/if}
      {#if report}
        <div class="space-y-3">
          <Notice tone="ok">Das Backup ist eingespielt. Der vorherige Datenbestand liegt als {report.safetyBackup} im Ordner Backups.</Notice>
          <pre class="mono rounded-lg border bg-surface p-3.5 whitespace-pre-wrap" aria-label="Bericht der Wiederherstellung">{report.text}</pre>
        </div>
      {/if}

      <Button type="submit" variant="destructive" disabled={busy}>Wiederherstellen…</Button>
    </div>
  </FormSection>
</form>

<ConfirmDialog
  bind:open={confirming}
  title="Gesamten Datenbestand ersetzen?"
  description={`Der Datenbestand dieses Servers wird durch „${target ?? ""}“ ersetzt. Alles, was seit diesem Backup geändert wurde, fehlt danach. Der aktuelle Datenbestand bleibt als Backup „pre-restore-…“ erhalten.`}
  confirmLabel="Datenbestand ersetzen"
  cancelLabel="Abbrechen"
  destructive
  onConfirm={() => void restore()}
/>
