<script lang="ts">
  import { onMount } from "svelte";
  import { Loader2, RefreshCw } from "$lib/brand-icons";
  import Badge from "$lib/ui/Badge.svelte";
  import Button from "$lib/ui/Button.svelte";
  import Field from "$lib/ui/Field.svelte";
  import FormSection from "$lib/ui/FormSection.svelte";
  import Segmented from "$lib/ui/Segmented.svelte";
  import { toast } from "$lib/ui/toast.svelte";
  import { errorMessage } from "$lib/utils/error-message";
  import type { InstallAccepted, UpdateChannel, UpdateFeed, UpdateRunSummary } from "../../contract";
  import { formatBytes } from "../../format";
  import { createLoader } from "../../loader.svelte";
  import AdminPageHeader from "../../ui/AdminPageHeader.svelte";
  import CodeBlock from "../../ui/CodeBlock.svelte";
  import DetailList from "../../ui/DetailList.svelte";
  import LoadBoundary from "../../ui/LoadBoundary.svelte";
  import Notice from "../../ui/Notice.svelte";
  import {
    isRecentSuccess, isUpdateActive, pollDelay, releaseNotesLink, runProgress, UPDATE_CHANNELS, UPDATE_SWITCH, updateCommands, updateNotice, updatePhaseStatus, updaterHint,
    updaterState, UPDATER_MISSING_NOTICE, rejectionNotice, updateRows, updateRunNotice, updateRunRows, type RunProgress, type TrackedRun,
  } from "../admin-state";
  import { adminApi } from "../session.svelte";
  import { noteUpdateRun } from "../update-memory";
  import UpdateInstallDialog from "../UpdateInstallDialog.svelte";

  const GUIDE = "https://jonax1337.github.io/Zettel/server/aktualisieren/";

  const updates = createLoader(adminApi.updates);
  const updateRun = createLoader(adminApi.updateRun);
  onMount(() => {
    void updates.load();
    void updateRun.load();
  });

  let now = $state(new Date());
  let checking = $state(false);
  let saving = $state(false);
  let backingUp = $state(false);
  let backupNote = $state<string | null>(null);
  let installing = $state(false);

  /** The run this page asked for, until its end is known; the page also watches a run it did not start. */
  let tracked = $state<TrackedRun | null>(null);
  /** The server did not answer: it is being replaced, or it is gone. */
  let restarting = $state(false);
  let finishedHere = $state(false);
  let outcome = $state<{ tone: "warning"; text: string } | null>(null);
  let asking = false;
  /** Looks in a row that found nothing new (no answer, or the updater has not taken the request up): they spread out. */
  let misses = 0;
  /** A run was going the last time the page looked, so its end is news. */
  let sawActive = false;

  const summary = $derived<UpdateRunSummary | null>(updateRun.data);
  const active = $derived(isUpdateActive(summary?.run ?? null));
  const pending = $derived(summary?.pending ?? null);
  const watching = $derived(tracked !== null || active || pending !== null);
  /** A run that ended well a moment ago: the sign-in after the switch leads back to the page, which then says how it went. */
  const recentSuccess = $derived(isRecentSuccess(summary?.run ?? null, Date.now()));
  const waitingForUpdater = $derived(outcome === null && (pending !== null || (tracked !== null && summary?.run?.runId !== tracked.runId)));

  $effect(() => noteUpdateRun(summary?.run ?? null));

  $effect(() => {
    if (!watching) return;
    misses = 0;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const next = () => {
      timer = setTimeout(async () => {
        await poll();
        if (!stopped) next();
      }, pollDelay(misses));
    };
    next();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  });

  /** One look at the run, without the loading state of the page: the answer replaces what is shown, a missing one means the server restarts. */
  async function poll() {
    if (asking) return;
    asking = true;
    try {
      const answer = await adminApi.updateRun();
      updateRun.data = answer;
      restarting = false;
      settle(answer);
    } catch {
      restarting = true;
      misses += 1;
    } finally {
      asking = false;
    }
  }

  function progressOf(answer: UpdateRunSummary): RunProgress | "idle" {
    if (tracked !== null) return runProgress(answer, tracked, Date.now());
    if (isUpdateActive(answer.run)) return "running";
    if (answer.pending) return "waiting";
    return sawActive ? "finished" : "idle";
  }

  function settle(answer: UpdateRunSummary) {
    const progress = progressOf(answer);
    misses = progress === "lost" ? misses + 1 : 0;
    if (progress === "idle" || progress === "waiting") return;
    if (progress === "lost") {
      // The request stays tracked: the updater may still take it up (it was down, or busy), and then the page goes on from there.
      outcome = { tone: "warning", text: "Der Updater hat den Auftrag nicht aufgenommen. Läuft er? Mit docker compose logs selbst-update siehst du, warum nicht." };
      return;
    }
    outcome = null;
    sawActive = progress === "running";
    if (progress === "running") return;
    // A refusal is shown by its own notice (`rejectionNotice`), from the same answer.
    if (progress === "finished") {
      finishedHere = true;
      if (answer.run?.phase === "done") toast.success("Update abgeschlossen", `Der Server läuft auf Version ${answer.run.to}.`);
    }
    tracked = null;
    void refreshVersion();
  }

  function started(accepted: InstallAccepted, requestedAt: number) {
    outcome = null;
    finishedHere = false;
    tracked = { runId: accepted.runId, requestedAt };
    void poll();
  }

  /** The feed offers another version than the one the page showed (a newer release, a check since): show the one it offers now. */
  async function refreshVersion() {
    try {
      updates.data = await adminApi.updates();
    } catch (e) {
      toast.error("Die Version ließ sich nicht neu laden", errorMessage(e));
    }
  }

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

{#snippet backupButton(variant: "default" | "outline")}
  <Button {variant} disabled={backingUp} onclick={backUp}>
    {#if backingUp}<Loader2 class="size-4 animate-spin" />Erstelle…{:else}Backup jetzt erstellen{/if}
  </Button>
  {#if backupNote}<p role="status" class="text-[13px] text-muted-foreground">Erstellt: {backupNote}</p>{/if}
{/snippet}

{#snippet manualSteps(feed: UpdateFeed, backupVariant: "default" | "outline")}
  <ol class="space-y-5 text-sm">
    <li class="space-y-2">
      <p class="font-semibold">Backup anlegen</p>
      <p class="text-[13px] text-muted-foreground">Ein älterer Server startet nicht auf einer Datenbank, die ein neuerer migriert hat.</p>
      {@render backupButton(backupVariant)}
    </li>
    {#each updateCommands(feed) as step (step.command)}
      <li class="space-y-2">
        <p class="font-semibold">{step.label}</p>
        <CodeBlock text={step.command} ariaLabel="Befehl kopieren: {step.label}" />
      </li>
    {/each}
  </ol>
  <p class="mt-4 text-[13px] text-muted-foreground">
    Die Befehle gelten im Ordner mit der compose.yml, die ab Version 0.32 mit der Zeile x-zettel-compose: 2 beginnt; eine ältere tauschst du einmal von Hand aus.
    Verbundene Desktop-Apps bieten das passende Update danach selbst an.
    <a href={GUIDE} target="_blank" rel="noopener noreferrer" class="font-semibold text-primary underline underline-offset-4">Ausführlich in der Anleitung</a>
  </p>
{/snippet}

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
    {@const run = summary?.run ?? null}
    {@const updater = summary ? updaterState(summary) : "off"}
    {@const hint = summary ? updaterHint(summary) : null}
    <div class="max-w-[45rem]">
      {#if outcome}<Notice tone={outcome.tone} class="mb-5">{outcome.text}</Notice>{/if}
      {#if waitingForUpdater}
        <Notice class="mb-5"><span class="flex items-center gap-2"><Loader2 class="size-4 animate-spin" />Der Auftrag liegt beim Updater. Er nimmt ihn in wenigen Sekunden auf.</span></Notice>
      {/if}

      {#if notice && !active && !finishedHere && !recentSuccess}<Notice tone={notice.tone} class="mb-5">{notice.text}</Notice>{/if}
      {#if status.lastCheck && !status.lastCheck.ok}
        <Notice tone="bad" class="mb-5">
          <b>Die letzte Prüfung ist fehlgeschlagen.</b> {status.lastCheck.error}{#if latest} Angezeigt ist das Ergebnis der Prüfung davor.{/if}
        </Notice>
      {/if}

      {#if summary?.updaterMissing}
        <Notice tone="bad" class="mb-5">
          <b>{UPDATER_MISSING_NOTICE.title}.</b> {UPDATER_MISSING_NOTICE.text}
          <span class="mt-3 block"><CodeBlock text={UPDATER_MISSING_NOTICE.command} ariaLabel="Befehl kopieren: Updater starten" /></span>
          <a href={GUIDE} target="_blank" rel="noopener noreferrer" class="inline-flex min-h-11 items-center font-semibold underline underline-offset-4">Anleitung</a>
        </Notice>
      {/if}
      {#if summary && rejectionNotice(summary)}
        <Notice tone="warning" class="mb-5">{rejectionNotice(summary)} <a href={GUIDE} target="_blank" rel="noopener noreferrer" class="font-semibold underline underline-offset-4">Anleitung</a></Notice>
      {/if}
      {#if run}
        {@const runNotice = updateRunNotice(run, restarting)}
        {@const phase = updatePhaseStatus(run.phase)}
        <FormSection title={active ? "Laufendes Update" : "Letztes Update"}>
          {#if (run.phase !== "done" || finishedHere || recentSuccess) && !summary?.updaterMissing}
            <Notice tone={runNotice.tone} class="mb-4"><b>{runNotice.title}.</b> {runNotice.text}</Notice>
          {/if}
          <div class="mb-3 flex items-center gap-2" role="status">
            <Badge variant={phase.variant}>{phase.label}</Badge>
            {#if active}<Loader2 class="size-4 animate-spin text-muted-foreground" aria-hidden="true" />{/if}
          </div>
          <DetailList rows={updateRunRows(run)} />
          {#if run.phase === "rolled-back" || run.phase === "failed"}
            <p class="mt-1 text-[13px] text-muted-foreground">
              <a href={GUIDE} target="_blank" rel="noopener noreferrer" class="inline-flex min-h-11 items-center font-semibold text-primary underline underline-offset-4">Was bei einem zurückgerollten oder fehlgeschlagenen Update zu tun ist, steht in der Anleitung</a>
            </p>
          {/if}
        </FormSection>
      {/if}

      {#if status.check}
        <FormSection title="Version">
          <DetailList rows={updateRows(status, now)} />
          {#if latest}
            {@const link = releaseNotesLink(latest.notes)}
            <p class="mt-1 text-sm [overflow-wrap:anywhere]">
              {#if link}
                <a href={link} target="_blank" rel="noopener noreferrer" class="inline-flex min-h-11 items-center font-semibold text-primary underline underline-offset-4">Änderungen in Version {latest.version} ansehen</a>
              {:else}
                {latest.notes}
              {/if}
            </p>
          {/if}
        </FormSection>
      {/if}

      {#if status.available && latest && !active && !pending}
        {#if updater === "ready"}
          <FormSection
            title="Auf Version {latest.version} aktualisieren"
            description="Der Updater sichert den Server, tauscht das Image und rollt zurück, wenn die neue Version nicht gesund startet. Daten und Passwort bleiben im Volume."
          >
            <div class="space-y-4">
              {#if summary?.needsConfirmation}
                <Notice tone="warning">Das letzte Update ist fehlgeschlagen. Ein neuer Versuch geht erst, wenn du diesen Fehler mit deinem Passwort bestätigst.</Notice>
              {/if}
              <div>
                <Button onclick={() => (installing = true)}>{summary?.needsConfirmation ? "Fehler bestätigen und aktualisieren" : "Jetzt aktualisieren"}</Button>
                <p class="mt-2 text-[13px] text-muted-foreground">Das Update legt vor dem Umschalten selbst ein Backup an (pre-update-…). Ein eigenes davor ist freiwillig.</p>
              </div>
              <div class="space-y-2">
                {@render backupButton("outline")}
              </div>
              <details class="text-sm">
                <summary class="cursor-pointer py-3 font-semibold">Von Hand aktualisieren</summary>
                <div class="pt-2">{@render manualSteps(latest, "outline")}</div>
              </details>
            </div>
          </FormSection>
        {:else}
          <FormSection
            title="Auf Version {latest.version} aktualisieren"
            description="Der Server aktualisiert sich nicht selbst: Du setzt die neue Version in die .env und startest den Container neu. Daten und Passwort bleiben im Volume."
          >
            {#if hint}<p class="mb-4 text-[13px] text-muted-foreground">{hint} <a href={GUIDE} target="_blank" rel="noopener noreferrer" class="font-semibold text-primary underline underline-offset-4">Anleitung</a></p>{/if}
            {@render manualSteps(latest, "default")}
          </FormSection>
        {/if}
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

{#if updates.data?.latest}
  <UpdateInstallDialog bind:open={installing} version={updates.data.latest.version} confirmFailed={summary?.needsConfirmation ?? false} onStarted={started} onRefused={refreshVersion} />
{/if}
