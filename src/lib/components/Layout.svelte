<script lang="ts">
  import { errorMessage } from "$lib/utils/error-message";
  import { push, router } from "svelte-spa-router";
  import { onMount, untrack, type Snippet } from "svelte";
  import { getCurrentWindow } from "$lib/device/window";
  import { FlaskConical } from "$lib/brand-icons";
  import { Toaster, Titlebar, CommandPalette, ConfirmDialog, toast } from "$lib/ui";
  import { isSandboxActive } from "$lib/device/data-set";
  import { isConnected } from "$lib/core/transport";
  import { reloadsPagesAfter, startupChecksMayRun } from "$lib/device/connection-state";
  import { connectionWatch } from "$lib/device/connection-watch.svelte";
  import { localTimeZone, timeZoneNotice } from "$lib/device/core-server";
  import { loadSettings } from "$lib/db/queries";
  import { sealPendingInvoices } from "$lib/db/seals";
  import { recordPendingEricFilings } from "$lib/elster/eric-pending";
  import { backsUpLocally, runAutoBackup } from "./auto-backup-run";
  import { isMac } from "$lib/utils/platform";
  import { refreshOverdueCount } from "$lib/overdue-count.svelte";
  import { dirtyForms } from "$lib/utils/unsaved-guard";
  import { leavePage, pendingNavigation, stayOnPage } from "$lib/utils/unsaved-guard.svelte";
  import { connectionNotice } from "./connection-notice";
  import { version as appVersion } from "../../../package.json";
  import ConnectionGate from "./ConnectionGate.svelte";
  import OnboardingWizard from "./OnboardingWizard.svelte";
  import Sidebar from "./Sidebar.svelte";
  import { isOnboardingDismissed } from "./onboarding-dismissal";

  let { children }: { children?: Snippet } = $props();

  let sandbox = $state(false);
  const connected = isConnected();
  let paletteOpen = $state(false);
  let onboardingOpen = $state(false);
  let windowTitle = $state("Zettel");
  let mainEl = $state<HTMLElement | null>(null);
  // Over the pages while the link to the server is not usable; they stay where they are, so a form keeps its input.
  const blocked = $derived(connected && connectionNotice(connectionWatch.view, appVersion) !== null);
  // Loads that were turned away while blocked do not recover by themselves: the pages start over.
  let pageEpoch = $state(0);
  let wasBlocked = false;
  $effect(() => {
    const isBlocked = blocked;
    untrack(() => {
      if (reloadsPagesAfter(wasBlocked, isBlocked, dirtyForms.isDirty())) pageEpoch++;
      if (wasBlocked && !isBlocked) {
        void refreshOverdueCount();
        void recordAcceptedSends();
      }
      wasBlocked = isBlocked;
    });
  });

  // Each page starts at the top; the scroll container outlives the route.
  $effect(() => {
    void router.location;
    mainEl?.scrollTo({ top: 0 });
  });

  // An empty company name is the most reliable sign of a fresh installation
  // (the default is an empty string, not NULL).
  async function openOnboardingOnFreshInstall() {
    try {
      if (await isOnboardingDismissed()) return;
      const settings = await loadSettings();
      if (settings.companyName.trim() === "") onboardingOpen = true;
    } catch (e) {
      console.error("Onboarding check failed", e);
    }
  }

  async function sealUnsealedInvoices() {
    try {
      const sealed = await sealPendingInvoices();
      if (sealed > 0) {
        toast.show(
          sealed === 1
            ? "1 ausgestellte Rechnung wurde nachträglich versiegelt."
            : `${sealed} ausgestellte Rechnungen wurden nachträglich versiegelt.`,
        );
      }
    } catch (e) {
      console.error("Sealing issued invoices failed", e);
      toast.error("Rechnungen konnten nicht versiegelt werden", errorMessage(e));
    }
  }

  /** Sends ELSTER accepted whose filing a lost link or a closed app left unrecorded. */
  async function recordAcceptedSends() {
    try {
      const { recorded, failed, unreadable } = await recordPendingEricFilings();
      if (recorded > 0) {
        toast.success(recorded === 1 ? "Abgabe an ELSTER nachträglich vermerkt" : `${recorded} Abgaben an ELSTER nachträglich vermerkt`);
      }
      if (failed.length > 0) toast.error("Abgabe an ELSTER nicht vermerkt", errorMessage(failed[0].error));
      if (unreadable.length > 0) {
        toast.warning("Festgehaltene Abgabe an ELSTER nicht lesbar", `${unreadable[0].folder}: ${unreadable[0].error}`);
      }
    } catch (e) {
      console.error("Recording accepted ELSTER sends failed", e);
      toast.error("Abgabe an ELSTER nicht vermerkt", errorMessage(e));
    }
  }

  /**
   * A connected app follows the server's day boundaries; it says so when they are not this computer's.
   * When the server cannot be reached, the notice over the pages says why.
   */
  async function checkServer() {
    const view = await connectionWatch.known();
    if (view.state !== "connected") return;
    const notice = timeZoneNotice(view.info.timeZone, localTimeZone());
    if (notice) toast.warning("Andere Zeitzone als dieser Rechner", notice);
  }

  onMount(async () => {
    if (connected) checkServer();
    sandbox = await isSandboxActive();
    if (backsUpLocally(sandbox, connected)) {
      runAutoBackup()
        .then((outcome) => {
          if (outcome.status === "failed") {
            toast.error("Auto-Backup fehlgeschlagen", outcome.message);
          }
        })
        .catch((e) => console.error("Auto-backup failed", e));
    }
  });

  // Connected, these wait for a usable link (once, whenever it first turns up) instead of failing under the notice.
  let startupChecksDone = false;
  $effect(() => {
    if (startupChecksDone || !startupChecksMayRun(connected, connectionWatch.view)) return;
    startupChecksDone = true;
    untrack(() => {
      openOnboardingOnFreshInstall();
      sealUnsealedInvoices();
      recordAcceptedSends();
    });
  });

  onMount(() => {
    getCurrentWindow()
      .title()
      .then((title) => (windowTitle = title))
      .catch((e) => console.error("Reading the window title failed", e));
  });

  // The modifier makes Ctrl/Cmd+K unambiguous, so it opens the palette even while a field has focus.
  function onGlobalKey(e: KeyboardEvent) {
    const modifierPressed = isMac ? e.metaKey : e.ctrlKey;
    if (!modifierPressed || e.key.toLowerCase() !== "k") return;
    if (paletteOpen) return;
    e.preventDefault();
    paletteOpen = true;
  }
</script>

<svelte:window onkeydown={onGlobalKey} onfocus={() => connected && connectionWatch.refreshIfPolling()} />

<div class="flex flex-col h-full bg-background text-foreground">
  <Titlebar title={windowTitle}>
    {#if sandbox}
      <button
        type="button"
        onclick={() => push("/settings/data")}
        class="inline-flex h-5 items-center gap-1.5 rounded-full bg-[rgb(230_181_102/16%)] px-2 text-[11px] font-bold text-[#e6b566] transition-colors hover:bg-[rgb(230_181_102/26%)] cursor-pointer"
        title="Sandbox aktiv – öffnet Daten und Backup"
        style="-webkit-app-region: no-drag"
      >
        <FlaskConical class="size-3" />
        Sandbox
      </button>
    {/if}
  </Titlebar>

  <div class="flex flex-1 min-h-0">
    <Sidebar onOpenSearch={() => (paletteOpen = true)} />

    <div class="relative flex min-w-0 flex-1">
      <main bind:this={mainEl} inert={blocked} class="min-w-0 flex-1 overflow-auto [scrollbar-gutter:stable]">
        <div class="@container mx-auto max-w-[1360px] px-7 pt-7 pb-24 min-[1181px]:px-10">
          {#key `${router.location}#${pageEpoch}`}
            <div class="animate-route">
              {@render children?.()}
            </div>
          {/key}
        </div>
      </main>
      {#if connected}<ConnectionGate />{/if}
    </div>
  </div>
</div>

<CommandPalette bind:open={paletteOpen} />

{#if onboardingOpen}
  <OnboardingWizard
    onDone={() => (onboardingOpen = false)}
    onDismiss={() => (onboardingOpen = false)}
  />
{/if}

<ConfirmDialog
  bind:open={
    () => pendingNavigation.target !== null,
    (isOpen) => {
      if (!isOpen && pendingNavigation.target !== null) stayOnPage();
    }
  }
  title="Ungespeicherte Änderungen"
  description="Wenn du diese Seite verlässt, gehen deine Änderungen verloren."
  confirmLabel="Verwerfen und verlassen"
  cancelLabel="Auf der Seite bleiben"
  destructive
  onConfirm={leavePage}
  onCancel={stayOnPage}
/>

<Toaster />
