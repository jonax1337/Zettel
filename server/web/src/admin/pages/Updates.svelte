<script lang="ts">
  import { onMount } from "svelte";
  import { Loader2, RefreshCw } from "$lib/brand-icons";
  import Button from "$lib/ui/Button.svelte";
  import Field from "$lib/ui/Field.svelte";
  import FormSection from "$lib/ui/FormSection.svelte";
  import Segmented from "$lib/ui/Segmented.svelte";
  import { toast } from "$lib/ui/toast.svelte";
  import { errorMessage } from "$lib/utils/error-message";
  import type { UpdateChannel } from "../../contract";
  import { formatBytes } from "../../format";
  import { createLoader } from "../../loader.svelte";
  import AdminPageHeader from "../../ui/AdminPageHeader.svelte";
  import CodeBlock from "../../ui/CodeBlock.svelte";
  import DetailList from "../../ui/DetailList.svelte";
  import LoadBoundary from "../../ui/LoadBoundary.svelte";
  import Notice from "../../ui/Notice.svelte";
  import { releaseNotesLink, UPDATE_CHANNELS, UPDATE_SWITCH, updateCommands, updateNotice, updateRows } from "../admin-state";
  import { adminApi } from "../session.svelte";

  const MANUAL_UPDATE_DOCS = "https://jonax1337.github.io/Zettel/server/aktualisieren/";

  const updates = createLoader(adminApi.updates);
  onMount(updates.load);

  let now = $state(new Date());
  let checking = $state(false);
  let saving = $state(false);
  let backingUp = $state(false);
  let backupNote = $state<string | null>(null);

  /** The check the owner asks for, also right after switching the search on: they just agreed to it. */
  async function checkNow() {
    checking = true;
    try {
      updates.data = await adminApi.checkUpdates();
      now = new Date();
    } catch (e) {
      toast.error("Die Prüfung ist nicht möglich", errorMessage(e));
    } finally {
      checking = false;
    }
  }

  async function save(change: { check?: boolean; channel?: UpdateChannel }) {
    saving = true;
    try {
      updates.data = await adminApi.changeUpdateSettings(change);
      toast.success("Einstellung gespeichert");
    } catch (e) {
      toast.error("Die Einstellung konnte nicht gespeichert werden", errorMessage(e));
      return;
    } finally {
      saving = false;
    }
    if (change.check) await checkNow();
  }

  async function backUp() {
    backingUp = true;
    try {
      const backup = await adminApi.createBackup();
      backupNote = `${backup.name}, ${formatBytes(backup.size)}`;
      toast.success("Backup erstellt", backupNote);
    } catch (e) {
      toast.error("Backup konnte nicht erstellt werden", errorMessage(e));
    } finally {
      backingUp = false;
    }
  }
</script>

<AdminPageHeader title="Updates" subtitle="Neue Versionen des Zettel Servers.">
  {#snippet actions()}
    {#if updates.data?.check}
      <Button variant="outline" disabled={checking} onclick={checkNow}>
        {#if checking}<Loader2 class="size-4 animate-spin" />Prüfe…{:else}<RefreshCw class="size-4" />Jetzt prüfen{/if}
      </Button>
    {/if}
  {/snippet}
</AdminPageHeader>

<LoadBoundary loader={updates} what="Die Updates">
  {#snippet children(status)}
    {@const notice = updateNotice(status)}
    {@const latest = status.latest}
    <div class="max-w-[45rem]">
      {#if notice}<Notice tone={notice.tone} class="mb-5">{notice.text}</Notice>{/if}
      {#if status.lastCheck && !status.lastCheck.ok}
        <Notice tone="bad" class="mb-5">
          <b>Die letzte Prüfung ist fehlgeschlagen.</b> {status.lastCheck.error}{#if latest} Angezeigt ist das Ergebnis der Prüfung davor.{/if}
        </Notice>
      {/if}

      {#if status.check}
        <FormSection title="Version">
          <DetailList rows={updateRows(status, now)} />
          {#if latest}
            {@const link = releaseNotesLink(latest.notes)}
            <p class="mt-3 text-sm [overflow-wrap:anywhere]">
              {#if link}
                <a href={link} target="_blank" rel="noopener noreferrer" class="font-semibold text-primary underline underline-offset-4">Änderungen in Version {latest.version} ansehen</a>
              {:else}
                {latest.notes}
              {/if}
            </p>
          {/if}
        </FormSection>
      {/if}

      {#if status.available && latest}
        <FormSection
          title="Auf Version {latest.version} aktualisieren"
          description="Der Server aktualisiert sich nicht selbst: Du holst die neue Compose-Datei und startest den Container neu. Daten und Passwort bleiben im Volume."
        >
          <ol class="space-y-5 text-sm">
            <li class="space-y-2">
              <p class="font-semibold">Backup anlegen</p>
              <p class="text-[13px] text-muted-foreground">Ein älterer Server startet nicht auf einer Datenbank, die ein neuerer migriert hat.</p>
              <Button disabled={backingUp} onclick={backUp}>
                {#if backingUp}<Loader2 class="size-4 animate-spin" />Erstelle…{:else}Backup jetzt erstellen{/if}
              </Button>
              {#if backupNote}<p role="status" class="text-[13px] text-muted-foreground">Erstellt: {backupNote}</p>{/if}
            </li>
            {#each updateCommands(latest.version) as step (step.command)}
              <li class="space-y-2">
                <p class="font-semibold">{step.label}</p>
                <CodeBlock text={step.command} ariaLabel="Befehl kopieren: {step.label}" />
              </li>
            {/each}
          </ol>
          <p class="mt-4 text-[13px] text-muted-foreground">
            Die Befehle gelten im Ordner mit der compose.yml. Hast du dort command: oder einen anderen Port eingetragen, übernimm das in die neue Datei.
            Verbundene Desktop-Apps bieten das passende Update danach selbst an.
            <a href={MANUAL_UPDATE_DOCS} target="_blank" rel="noopener noreferrer" class="font-semibold text-primary underline underline-offset-4">Ausführlich in der Anleitung</a>
          </p>
        </FormSection>
      {/if}

      <FormSection
        title="Update-Suche"
        description="Aus, bis du sie einschaltest. Ein: Der Server lädt einmal am Tag eine kleine, signierte Datei von github.com (ohne Kennung, GitHub sieht nur die Adresse deines Servers im Netz) und zeigt hier und in der Übersicht, wenn es eine neuere Version gibt."
      >
        <div class="space-y-4">
          <Field label="Nach neuen Versionen suchen">
            <Segmented
              bind:value={() => (status.check ? "on" : "off"), (value) => void save({ check: value === "on" })}
              items={UPDATE_SWITCH.map((item) => ({ ...item, disabled: saving }))}
              ariaLabel="Nach neuen Versionen suchen"
            />
          </Field>
          <Field label="Kanal" hint="Stabil bietet nur fertige Versionen an, Beta auch Vorabversionen (Release Candidates).">
            <Segmented
              bind:value={() => status.channel, (value) => void save({ channel: value as UpdateChannel })}
              items={UPDATE_CHANNELS.map((item) => ({ ...item, disabled: saving }))}
              ariaLabel="Kanal der Update-Suche"
            />
          </Field>
        </div>
      </FormSection>
    </div>
  {/snippet}
</LoadBoundary>
