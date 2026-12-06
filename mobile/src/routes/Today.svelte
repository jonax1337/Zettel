<script lang="ts">
  import { untrack } from "svelte";
  import Plus from "$lib/brand-icons/Plus.svelte";
  import Button from "$lib/ui/Button.svelte";
  import ConfirmDialog from "$lib/ui/ConfirmDialog.svelte";
  import EmptyState from "$lib/ui/EmptyState.svelte";
  import Field from "$lib/ui/Field.svelte";
  import Input from "$lib/ui/Input.svelte";
  import { formatDuration, formatElapsed } from "$lib/time/duration";
  import { formatDateTime, nowUnix, toIsoDate } from "$lib/utils/date";
  import { errorMessage } from "$lib/utils/error-message";
  import type { Project, ServerTimer, TimeEntry } from "../api";
  import EntryRow from "../components/EntryRow.svelte";
  import Freshness from "../components/Freshness.svelte";
  import NativeSelect from "../components/NativeSelect.svelte";
  import PageTitle from "../components/PageTitle.svelte";
  import RequiresPairing from "../components/RequiresPairing.svelte";
  import { call } from "../connection.svelte";
  import { minutesOf } from "../entry-form";
  import { OP_STATES } from "../op-state";
  import { damagedNotice, isDiscardable, outbox } from "../outbox.svelte";
  import { phoneTimer } from "../phone-timer.svelte";
  import { loadWhilePaired, Reading } from "../reading.svelte";

  const todayLabel = new Intl.DateTimeFormat("de-DE", { weekday: "long", day: "numeric", month: "long" }).format(
    new Date(),
  );
  const today = toIsoDate(nowUnix());

  const day = new Reading<{ entries: TimeEntry[] }>({ kind: "day", date: today });
  const serverTimer = new Reading<{ timer: ServerTimer | null }>({ kind: "timer" });
  const projects = new Reading<{ projects: Project[] }>({ kind: "projects" });
  loadWhilePaired(() => day);
  loadWhilePaired(() => serverTimer);
  loadWhilePaired(() => projects);

  // What the outbox sent shows up in the day's list from the server.
  $effect(() => {
    outbox.onSent = () => void day.load();
    return () => (outbox.onSent = null);
  });

  let now = $state(nowUnix());
  $effect(() => {
    const tick = setInterval(() => (now = nowUnix()), 1000);
    return () => clearInterval(tick);
  });

  let projectId = $state<string>("");
  let description = $state("");
  let working = $state(false);
  let error = $state<string | null>(null);
  let confirmDiscard = $state(false);

  const projectItems = $derived(
    (projects.data?.projects ?? []).map((project) => ({
      value: String(project.id),
      label: project.customerName ? `${project.name} · ${project.customerName}` : project.name,
    })),
  );
  $effect(() => {
    const only = projectItems.length === 1 ? projectItems[0].value : null;
    if (only && untrack(() => projectId === "")) projectId = only;
  });

  const damaged = $derived(damagedNotice(outbox.damaged));
  const waitingToday = $derived(outbox.unfinished.filter((op) => op.entry.date === today));
  // A running entry is the timer at the computer, shown above.
  const entries = $derived((day.data?.entries ?? []).filter((entry) => entry.status !== "running"));
  const totalMinutes = $derived(
    entries.reduce((sum, entry) => sum + (entry.durationMinutes ?? 0), 0) +
      waitingToday.reduce((sum, op) => sum + minutesOf(op.entry), 0),
  );

  async function act(action: () => Promise<unknown>) {
    working = true;
    error = null;
    try {
      await action();
    } catch (e) {
      error = errorMessage(e);
    } finally {
      working = false;
    }
  }

  function startTimer() {
    const project = projects.data?.projects.find((p) => String(p.id) === projectId);
    if (!project) {
      error = "Bitte ein Projekt wählen.";
      return;
    }
    void act(async () => {
      await phoneTimer.start(project, description);
      description = "";
    });
  }

  function stopServerTimer(timer: ServerTimer) {
    void act(async () => {
      await call("apply_now", { op: { kind: "timer.stop", id: timer.id } });
      await Promise.all([serverTimer.load(), day.load()]);
    });
  }
</script>

<PageTitle title="Heute" subtitle={todayLabel} />
<RequiresPairing message="Timer und Zeiteinträge von heute erscheinen hier, sobald die App mit einem Zettel Server gekoppelt ist.">
  {#if damaged}
    <section class="mb-4 rounded-xl bg-status-bad-bg p-4 text-sm text-status-bad" role="alert">
      <p>{damaged}</p>
      <Button variant="outline" size="sm" class="mt-3" onclick={() => act(() => outbox.dismissDamaged())} disabled={working}>
        Verstanden
      </Button>
    </section>
  {/if}
  {#if serverTimer.data?.timer}
    {@const timer = serverTimer.data.timer}
    <section class="mb-4 rounded-xl bg-surface p-4" aria-label="Timer am Rechner">
      <p class="text-sm text-muted-foreground">Läuft am Rechner seit {formatDateTime(timer.startedAt)}</p>
      <p class="font-bold">{timer.projectName}</p>
      {#if timer.description}
        <p class="truncate text-sm text-muted-foreground">{timer.description}</p>
      {/if}
      <div class="mt-3 flex items-center justify-between gap-3">
        <b class="font-display text-xl font-extrabold tabular-nums">{formatElapsed(now - timer.startedAt)}</b>
        <Button variant="outline" onclick={() => stopServerTimer(timer)} disabled={working}>Stoppen</Button>
      </div>
    </section>
  {/if}

  <section class="mb-4 rounded-xl bg-surface p-4" aria-label="Timer">
    {#if phoneTimer.timer}
      {@const timer = phoneTimer.timer}
      <p class="text-sm text-muted-foreground">Timer auf diesem Telefon</p>
      <p class="font-bold">{timer.projectName}</p>
      {#if timer.description}
        <p class="truncate text-sm text-muted-foreground">{timer.description}</p>
      {/if}
      <b class="my-3 block font-display text-3xl font-extrabold tabular-nums">{formatElapsed(now - timer.startedAt)}</b>
      <div class="flex gap-2">
        <Button class="flex-1" size="lg" onclick={() => act(() => phoneTimer.stop())} disabled={working}>Stoppen</Button>
        <Button variant="ghost" size="lg" onclick={() => (confirmDiscard = true)} disabled={working}>Verwerfen</Button>
      </div>
    {:else}
      <div class="flex flex-col gap-3">
        <Field label="Projekt">
          <NativeSelect items={projectItems}
            bind:value={projectId}
            placeholder={projects.data ? "Projekt wählen" : "Projekte laden …"}
          />
        </Field>
        <Field label="Beschreibung">
          <Input bind:value={description} maxlength={2000} autocomplete="off" placeholder="Woran arbeitest du?" />
        </Field>
        <Button size="lg" onclick={startTimer} disabled={working || projectId === ""}>Timer starten</Button>
      </div>
    {/if}
    {#if error ?? phoneTimer.loadError}
      <p class="mt-3 text-sm text-destructive" role="alert">{error ?? phoneTimer.loadError}</p>
    {/if}
  </section>

  <Button variant="outline" class="mb-6 w-full" href="/heute/eintrag">
    <Plus />
    Eintrag von Hand
  </Button>

  <div class="mb-2 flex items-baseline justify-between">
    <h2 class="text-base font-bold">Einträge heute</h2>
    <span class="text-sm text-muted-foreground tabular-nums">{formatDuration(totalMinutes)} h</span>
  </div>
  <Freshness reading={day} />
  {#if waitingToday.length > 0 || entries.length > 0}
    <ul class="divide-y rounded-xl bg-surface">
      {#each waitingToday as op (op.opId)}
        <EntryRow
          project={op.entry.projectName}
          description={op.entry.description}
          minutes={minutesOf(op.entry)}
          href={isDiscardable(op) ? `/mehr/ausgangskorb/${op.opId}` : undefined}
          badge={OP_STATES[op.state]}
          note={op.error}
        />
      {/each}
      {#each entries as entry (entry.id)}
        <EntryRow
          project={entry.projectName}
          description={entry.description}
          minutes={entry.durationMinutes}
          href={entry.status === "open" ? `/heute/eintrag/${entry.id}` : undefined}
          badge={entry.status === "billed" ? { label: "Abgerechnet", variant: "paid" } : undefined}
        />
      {/each}
    </ul>
  {:else if day.data}
    <EmptyState message="Heute noch keine Einträge." />
  {/if}
</RequiresPairing>

<ConfirmDialog
  bind:open={confirmDiscard}
  title="Timer verwerfen?"
  description="Die gemessene Zeit wird nicht gespeichert."
  confirmLabel="Verwerfen"
  destructive
  onConfirm={() => act(() => phoneTimer.discard())}
/>
