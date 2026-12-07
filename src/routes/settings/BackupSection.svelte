<script lang="ts">
  import { errorMessage } from "$lib/utils/error-message";
  import { open, save } from "$lib/device/dialog";
  import {
    applyPendingPartialRestore,
    discardPendingRestore,
    stageRestore as stageBackup,
    writeBackupZip,
    writeSafetyBackup,
  } from "$lib/utils/backup";
  import { relaunchApp } from "$lib/device/relaunch";
  import { Button, Input, Label, Card, ConfirmDialog, toast, PERSISTENT_TOAST, FormSection, CheckField, Field, Segmented } from "$lib/ui";
  import { Download, Upload } from "$lib/brand-icons";
  import {
    BACKUP_PASSWORD_MIN_LENGTH,
    backupPasswordProblem,
    defaultBackupFilename,
    isPasswordRequiredError,
    RESTORE_SCOPE_ITEMS,
    restoreSections,
    type RestoreScope,
  } from "./backup-form";

  type RestoreOutcome = "done" | "needsPassword" | "failed";

  const BACKUP_FILE_FILTER = [{ name: "Zettel Backup", extensions: ["zip"] }];
  const SAFETY_BACKUP_PREFIX = "pre-restore";

  let backupBusy = $state(false);
  let backupEncrypt = $state(false);
  let backupPassword = $state("");
  let backupPasswordConfirm = $state("");

  let restoreBusy = $state(false);
  let confirmFullRestoreOpen = $state(false);
  let confirmPartialRestoreOpen = $state(false);
  let restartPending = $state(false);
  let pendingRestoreZip = $state<string | null>(null);
  let restoreScope = $state<RestoreScope>("all");
  let restorePassword = $state("");
  let restoreNeedsPassword = $state(false);

  async function onBackup() {
    if (backupEncrypt) {
      const problem = backupPasswordProblem(backupPassword, backupPasswordConfirm);
      if (problem) {
        toast.error(problem.title, problem.description);
        return;
      }
    }
    backupBusy = true;
    try {
      const target = await save({
        defaultPath: defaultBackupFilename(new Date()),
        filters: BACKUP_FILE_FILTER,
      });
      if (!target) return;
      await writeBackupZip(target, backupEncrypt ? backupPassword : null);
      toast.success("Backup gespeichert", target);
      backupPassword = "";
      backupPasswordConfirm = "";
    } catch (e) {
      toast.error("Backup fehlgeschlagen", errorMessage(e));
    } finally {
      backupBusy = false;
    }
  }

  async function onPickRestore() {
    const picked = await open({ multiple: false, filters: BACKUP_FILE_FILTER });
    if (typeof picked !== "string") return;
    pendingRestoreZip = picked;
    restoreScope = "all";
    restoreNeedsPassword = false;
    restorePassword = "";
  }

  function stageRestore(sourceZip: string) {
    return stageBackup(sourceZip, restoreSections(restoreScope), restorePassword || null);
  }

  async function attemptRestore(restore: () => Promise<void>): Promise<RestoreOutcome> {
    restoreBusy = true;
    try {
      await restore();
      pendingRestoreZip = null;
      restorePassword = "";
      restoreNeedsPassword = false;
      return "done";
    } catch (e) {
      if (isPasswordRequiredError(e)) {
        restoreNeedsPassword = true;
        toast.error("Passwort erforderlich", "Dieses Backup ist verschlüsselt.");
        return "needsPassword";
      }
      toast.error("Wiederherstellung fehlgeschlagen", errorMessage(e));
      return "failed";
    } finally {
      restoreBusy = false;
    }
  }

  async function onRunRestore() {
    if (!pendingRestoreZip) return;
    if (restoreScope === "all") {
      confirmFullRestoreOpen = true;
    } else {
      confirmPartialRestoreOpen = true;
    }
  }

  async function onConfirmPartialRestore() {
    if (!pendingRestoreZip) return;
    const sourceZip = pendingRestoreZip;
    let safetyBackup = "";
    const outcome = await attemptRestore(async () => {
      // Staging first: it rejects a wrong or missing password before any
      // safety backup gets written.
      await stageRestore(sourceZip);
      try {
        safetyBackup = await writeSafetyBackup(SAFETY_BACKUP_PREFIX);
      } catch (e) {
        await discardPendingRestore();
        throw new Error(`Sicherheits-Backup fehlgeschlagen, nichts wurde verändert: ${errorMessage(e)}`);
      }
      await applyPendingPartialRestore();
    });
    if (outcome === "done") {
      toast.success(
        "Kunden wiederhergestellt",
        `Die Kunden stammen jetzt aus dem Backup. Der vorherige Stand liegt in ${safetyBackup}.`,
      );
    }
  }

  async function onConfirmFullRestore() {
    if (!pendingRestoreZip) return;
    const sourceZip = pendingRestoreZip;
    const outcome = await attemptRestore(async () => {
      await stageRestore(sourceZip);
    });
    if (outcome === "done") {
      restartPending = true;
      toast.action(
        "Wiederherstellung vorbereitet",
        { label: "Jetzt neu starten", onClick: restartNow },
        {
          description: "Das Backup wird beim nächsten Start der App eingespielt.",
          duration: PERSISTENT_TOAST,
        },
      );
    } else if (outcome === "failed") {
      pendingRestoreZip = null;
    }
  }

  async function restartNow() {
    try {
      await relaunchApp();
    } catch (e) {
      toast.error("Neustart fehlgeschlagen", `Bitte die App von Hand neu starten. ${errorMessage(e)}`);
    }
  }
</script>

<FormSection level={3}
  title="Backup und Wiederherstellung"
  description="Sichert die Datenbank, alle PDFs und Belege (Rechnungen, Angebote, Mahnungen, Ausgaben, Eingang) und das Logo in eine ZIP-Datei. Eine vollständige Wiederherstellung wird beim nächsten App-Start eingespielt, „Nur Kunden“ sofort."
>
  {#if restartPending}
    <div class="mb-4 flex flex-wrap items-center gap-3 rounded-lg bg-status-warn-bg px-3.5 py-2.5 text-sm text-status-warn">
      <span class="flex-1">Die Wiederherstellung ist vorbereitet und wird beim nächsten Start eingespielt.</span>
      <Button type="button" onclick={restartNow}>Jetzt neu starten</Button>
    </div>
  {/if}
  <div class="mb-4 space-y-3">
    <CheckField bind:checked={backupEncrypt} label="Backup verschlüsseln (AES-256-GCM)" />
    {#if backupEncrypt}
      <div class="grid grid-cols-1 gap-x-4 gap-y-3 @xl:grid-cols-2">
        <div class="flex flex-col gap-1.5">
          <Label class="font-bold">Passwort</Label>
          <Input type="password" bind:value={backupPassword} autocomplete="new-password" />
        </div>
        <div class="flex flex-col gap-1.5">
          <Label class="font-bold">Passwort bestätigen</Label>
          <Input type="password" bind:value={backupPasswordConfirm} autocomplete="new-password" />
        </div>
        <p class="text-[12.5px] text-muted-foreground @xl:col-span-2">
          Mindestens {BACKUP_PASSWORD_MIN_LENGTH} Zeichen. Ohne dieses Passwort lässt sich das Backup nicht wiederherstellen, es wird nirgendwo gespeichert.
        </p>
      </div>
    {/if}
  </div>
  <div class="flex flex-wrap items-center gap-2">
    <Button type="button" variant="outline" onclick={onBackup} disabled={backupBusy}>
      <Download class="size-4" />
      {backupBusy ? "Sichere…" : "Backup erstellen"}
    </Button>
    <Button type="button" variant="outline" onclick={onPickRestore} disabled={restoreBusy || restartPending}>
      <Upload class="size-4" />
      Backup auswählen…
    </Button>
  </div>

  {#if pendingRestoreZip}
    <Card class="mt-4 gap-3 p-4">
      <div class="text-sm">
        <span class="text-muted-foreground">Quelle:</span>
        <code class="ml-1 break-all">{pendingRestoreZip}</code>
      </div>
      <Field
        label="Was wiederherstellen?"
        hint="Rechnungen, Ausgaben, Bankumsätze, Meldungen und Einstellungen hängen steuerlich zusammen und lassen sich deshalb nur vollständig wiederherstellen."
      >
        <Segmented
          bind:value={() => restoreScope, (scope) => (restoreScope = scope as RestoreScope)}
          items={RESTORE_SCOPE_ITEMS}
          ariaLabel="Umfang der Wiederherstellung"
        />
      </Field>
      {#if restoreNeedsPassword}
        <div class="flex flex-col gap-1.5">
          <Label class="font-bold">Passwort des Backups</Label>
          <Input type="password" bind:value={restorePassword} autocomplete="current-password" />
          <span class="text-[12.5px] text-muted-foreground">
            Dieses Backup ist verschlüsselt. Bitte Passwort eingeben und erneut wiederherstellen.
          </span>
        </div>
      {/if}
      <div class="flex flex-wrap items-center gap-2 pt-1">
        <Button
          type="button"
          variant="outline"
          onclick={onRunRestore}
          disabled={restoreBusy}
        >
          {restoreBusy ? "Stelle wieder her…" : "Wiederherstellen"}
        </Button>
        <Button
          type="button"
          variant="ghost"
          onclick={() => (pendingRestoreZip = null)}
          disabled={restoreBusy}
        >
          Abbrechen
        </Button>
        <span class="text-[12.5px] text-muted-foreground">
          {restoreScope === "all"
            ? "Volle Wiederherstellung, App-Neustart erforderlich."
            : "Nur die Kunden, wird nach einem Sicherheits-Backup sofort eingespielt."}
        </span>
      </div>
    </Card>
  {/if}

  <p class="mt-3 text-[12.5px] text-muted-foreground">
    Bei voller Wiederherstellung wird die gesamte Datenbank ersetzt (die alte DB bleibt als
    <code>zettel.db.bak</code> erhalten); „Nur Kunden“ übernimmt nur die Kundenstammdaten aus dem Backup.
  </p>
</FormSection>

<ConfirmDialog
  bind:open={confirmFullRestoreOpen}
  title="Backup wiederherstellen?"
  description={`Die aktuelle Datenbank und alle PDFs werden ersetzt. Die alte DB landet als zettel.db.bak im App-Datenverzeichnis. Die App muss anschließend neu gestartet werden.\n\nQuelle: ${pendingRestoreZip ?? ""}`}
  confirmLabel="Wiederherstellen"
  cancelLabel="Abbrechen"
  onConfirm={onConfirmFullRestore}
/>

<ConfirmDialog
  bind:open={confirmPartialRestoreOpen}
  title="Kunden wiederherstellen?"
  description={`Die Kunden werden durch den Stand aus dem Backup ersetzt — Änderungen an Kunden seit dem Backup gehen verloren, und Kunden, die nach dem Backup angelegt wurden und auf die nichts verweist, werden entfernt. Vorher wird automatisch ein Sicherheits-Backup im Backup-Ordner angelegt.\n\nQuelle: ${pendingRestoreZip ?? ""}`}
  confirmLabel="Wiederherstellen"
  cancelLabel="Abbrechen"
  onConfirm={onConfirmPartialRestore}
/>
