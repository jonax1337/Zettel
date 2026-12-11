<script lang="ts">
  import { push } from "svelte-spa-router";
  import Button from "$lib/ui/Button.svelte";
  import ConfirmDialog from "$lib/ui/ConfirmDialog.svelte";
  import Field from "$lib/ui/Field.svelte";
  import Input from "$lib/ui/Input.svelte";
  import Textarea from "$lib/ui/Textarea.svelte";
  import { formatDuration } from "$lib/time/duration";
  import { formatDate, fromIsoDate, nowUnix, toIsoDate } from "$lib/utils/date";
  import { errorMessage } from "$lib/utils/error-message";
  import { isTimeOp, type NewEntry, type Project, type TimeEntry } from "../api";
  import BackLink from "../components/BackLink.svelte";
  import NativeSelect from "../components/NativeSelect.svelte";
  import PageTitle from "../components/PageTitle.svelte";
  import RequiresPairing from "../components/RequiresPairing.svelte";
  import { call } from "../connection.svelte";
  import { checkEntry, minutesOf, type EntryErrors, type EntryFields, type Timing } from "../entry-form";
  import { isChangeable, isDiscardable, newOpId, outbox } from "../outbox.svelte";
  import { phoneTimer } from "../phone-timer.svelte";
  import { loadWhilePaired, Reading } from "../reading.svelte";

  /**
   * Three uses: a new entry (no params), an entry of today on the server (`id`, changed online),
   * an entry waiting in the outbox (`opId`, changed on the phone).
   */
  type Props = { params?: { id?: string; opId?: string } };

  let { params = {} }: Props = $props();

  const today = toIsoDate(nowUnix());
  const projects = new Reading<{ projects: Project[] }>({ kind: "projects" });
  const day = new Reading<{ entries: TimeEntry[] }>({ kind: "day", date: today });
  loadWhilePaired(() => projects);
  loadWhilePaired(() => day);

  const serverEntry = $derived(day.data?.entries.find((entry) => String(entry.id) === params.id) ?? null);
  const queued = $derived(outbox.ops.filter(isTimeOp).find((op) => op.opId === params.opId) ?? null);
  const backHref = $derived(params.opId ? "/einstellungen/ausgangskorb" : "/");
  const isNew = $derived(!params.id && !params.opId);
  /** Which entry the form holds; it is filled once per entry, so a later reading does not overwrite input. */
  const key = $derived(params.id ? `id:${params.id}` : params.opId ? `op:${params.opId}` : "new");

  let fields = $state<EntryFields>({ projectId: null, date: today, duration: "", description: "" });
  let projectValue = $state("");
  let kept = $state.raw<{ date: string; timing: Timing } | undefined>(undefined);
  let filledFor = $state<string | null>(null);
  const filled = $derived(filledFor === key);
  let errors = $state<EntryErrors>({});
  let error = $state<string | null>(null);
  let working = $state(false);
  let confirmDelete = $state(false);
  /** Made once per new entry: saving again after an error that came after the save adds it once. */
  let newEntryOpId = newOpId();

  function fill(entry: { projectId: number; date: string; description: string }, timing: Timing) {
    fields = { projectId: entry.projectId, date: entry.date, duration: formatDuration(minutesOf(timing)), description: entry.description };
    projectValue = String(entry.projectId);
    kept = { date: entry.date, timing };
  }

  $effect(() => {
    if (filled) return;
    if (isNew) {
      fields = { projectId: null, date: today, duration: "", description: "" };
      projectValue = "";
      kept = undefined;
      newEntryOpId = newOpId();
    } else if (serverEntry && serverEntry.durationMinutes !== null) {
      fill(serverEntry, { minutes: serverEntry.durationMinutes, startedAt: serverEntry.startedAt, endedAt: serverEntry.endedAt });
    } else if (queued) {
      fill(queued.entry, queued.entry);
      // A refused clock range (a time zone of the phone other than the server's) goes again as a
      // duration, else the same refusal would come back.
      if (queued.state === "rejected") kept = undefined;
    } else {
      return;
    }
    filledFor = key;
  });

  const projectItems = $derived(
    (projects.data?.projects ?? []).map((project) => ({
      value: String(project.id),
      label: project.customerName ? `${project.name} · ${project.customerName}` : project.name,
    })),
  );
  // An archived project is gone from the list; the entry still names it.
  const projectName = (id: number) =>
    projects.data?.projects.find((project) => project.id === id)?.name ??
    queued?.entry.projectName ??
    serverEntry?.projectName ??
    "";

  async function run(action: () => Promise<unknown>) {
    working = true;
    error = null;
    try {
      await action();
      await push(backHref);
    } catch (e) {
      error = errorMessage(e);
    } finally {
      working = false;
    }
  }

  function save(event: SubmitEvent) {
    event.preventDefault();
    const result = checkEntry({ ...fields, projectId: projectValue ? Number(projectValue) : null }, kept);
    if ("errors" in result) {
      errors = result.errors;
      const first = Object.keys(result.errors)[0];
      document.querySelector<HTMLElement>(`[data-field="${first}"] :is(select, input, textarea)`)?.focus();
      return;
    }
    errors = {};
    const { entry: checked } = result;
    if (params.id) {
      // Unchanged timing stays as stored (`minutes: null`), so a timer's clock range survives.
      const minutes = checked.timing === kept?.timing ? null : checked.timing.minutes;
      void run(() =>
        call("apply_now", {
          op: {
            kind: "time.update",
            id: Number(params.id),
            change: { projectId: checked.projectId, date: checked.date, minutes, description: checked.description },
          },
        }),
      );
      return;
    }
    const entry: NewEntry = {
      projectId: checked.projectId,
      projectName: projectName(checked.projectId),
      date: checked.date,
      description: checked.description,
      ...checked.timing,
    };
    void run(async () => {
      if (params.opId) {
        await call("requeue_entry", { opId: params.opId, entry });
        // A timer stopped but not removed goes with its entry's old id.
        await phoneTimer.load();
      } else {
        await call("queue_entry", { opId: newEntryOpId, entry });
      }
      await outbox.changed();
    });
  }

  function remove() {
    const opId = params.opId;
    void run(async () => {
      if (opId) {
        await outbox.discard(opId);
        await phoneTimer.load();
      } else {
        await call("apply_now", { op: { kind: "time.delete", id: Number(params.id) } });
      }
    });
  }
</script>

<BackLink href={backHref} label={params.opId ? "Ausgangskorb" : "Heute"} />
<PageTitle title={isNew ? "Neuer Eintrag" : queued && !isChangeable(queued) ? "Eintrag" : "Eintrag ändern"} />
<RequiresPairing message="Zeiten lassen sich erfassen, sobald die App mit einem Zettel Server gekoppelt ist.">
  {#if !filled}
    <p class="text-sm text-muted-foreground" role="status">
      {day.loading ? "Lädt …" : day.error ? errorMessage(day.error) : "Diesen Eintrag gibt es hier nicht mehr."}
    </p>
  {:else if params.opId && !queued}
    <p class="text-sm text-muted-foreground" role="status">Diesen Eintrag gibt es im Ausgangskorb nicht mehr.</p>
  {:else if queued && !isChangeable(queued)}
    <div class="flex flex-col gap-4">
      <div class="rounded-xl bg-surface p-4">
        <p class="font-bold">{queued.entry.projectName}</p>
        <p class="text-sm text-muted-foreground tabular-nums">
          {formatDate(fromIsoDate(queued.entry.date))} · {formatDuration(minutesOf(queued.entry))} h
        </p>
        {#if queued.entry.description}
          <p class="mt-1 text-sm">{queued.entry.description}</p>
        {/if}
      </div>
      <p class="text-sm text-muted-foreground">
        {queued.state === "sent"
          ? "Dieser Eintrag ist beim Server angekommen. Ändern lässt er sich unter Heute."
          : "Dieser Eintrag ging schon an den Server, die Antwort steht noch aus. Ändern lässt er sich erst danach, unter Heute."}
      </p>
      {#if error}
        <p class="text-sm text-destructive" role="alert">{error}</p>
      {/if}
      {#if isDiscardable(queued)}
        <Button type="button" variant="destructive" onclick={() => (confirmDelete = true)} disabled={working}>
          Trotzdem verwerfen
        </Button>
      {/if}
    </div>
  {:else}
    {#if queued?.state === "rejected" && queued.error}
      <p class="mb-4 rounded-xl bg-status-bad-bg p-3 text-sm text-status-bad" role="alert">
        Der Server hat den Eintrag abgelehnt: {queued.error}
      </p>
    {/if}
    <form class="flex flex-col gap-4" onsubmit={save} novalidate>
      <div data-field="projectId">
        <Field label="Projekt" required error={errors.projectId}>
          <NativeSelect items={projectItems} bind:value={projectValue} placeholder={projects.data ? "Projekt wählen" : "Projekte laden …"} />
        </Field>
      </div>
      <div class="grid grid-cols-2 gap-3">
        <div data-field="date">
          <Field label="Datum" required error={errors.date}>
            <Input type="date" bind:value={fields.date} required />
          </Field>
        </div>
        <div data-field="duration">
          <Field label="Dauer" required hint="1:30 oder 1,5" error={errors.duration}>
            <Input bind:value={fields.duration} inputmode="decimal" placeholder="1:30" autocomplete="off" required />
          </Field>
        </div>
      </div>
      <div data-field="description">
        <Field label="Beschreibung" error={errors.description}>
          <Textarea bind:value={fields.description} maxlength={2000} rows={3} />
        </Field>
      </div>
      {#if params.id}
        <p class="text-sm text-muted-foreground">Änderungen gehen sofort an den Server und brauchen eine Verbindung.</p>
      {/if}
      {#if error}
        <p class="text-sm text-destructive" role="alert">{error}</p>
      {/if}
      <Button type="submit" size="lg" disabled={working}>{working ? "Speichert …" : "Speichern"}</Button>
      {#if params.id || params.opId}
        <Button type="button" variant="destructive" onclick={() => (confirmDelete = true)} disabled={working}>
          {params.opId ? "Verwerfen" : "Löschen"}
        </Button>
      {/if}
    </form>
  {/if}
</RequiresPairing>

<ConfirmDialog
  bind:open={confirmDelete}
  title={params.opId ? "Eintrag verwerfen?" : "Eintrag löschen?"}
  description={!params.opId
    ? "Der Eintrag wird auf dem Server gelöscht."
    : queued?.attempted
      ? "Ist der Eintrag beim Server angekommen, steht er unter Heute und lässt sich dort löschen. Sonst geht er verloren."
      : "Der Eintrag ist noch nicht beim Server und geht verloren."}
  confirmLabel={params.opId ? "Verwerfen" : "Löschen"}
  destructive
  onConfirm={remove}
/>
