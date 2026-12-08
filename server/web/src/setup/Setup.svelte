<script lang="ts">
  import { onMount } from "svelte";
  import { ArrowRight, Loader2 } from "$lib/brand-icons";
  import { buttonVariants } from "$lib/ui/Button.svelte";
  import PageHeader from "$lib/ui/PageHeader.svelte";
  import Toaster from "$lib/ui/Toaster.svelte";
  import { createSetupApi } from "../api";
  import type { RestoreReport, SetupInfo } from "../contract";
  import BarFrame from "../ui/BarFrame.svelte";
  import ResultScreen from "../ui/ResultScreen.svelte";
  import Stepper from "../ui/Stepper.svelte";
  import successImage from "../../../../src/assets/brand/success.svg";
  import worriedImage from "../../../../src/assets/brand/worried.svg";
  import FinishStep from "./FinishStep.svelte";
  import ImportStep from "./ImportStep.svelte";
  import PairStep from "./PairStep.svelte";
  import PasswordStep from "./PasswordStep.svelte";
  import ServerStep from "./ServerStep.svelte";
  import { classifyProblem, firstStep, NO_LINK, SESSION_STORE, STEPS, takeToken, type StepId } from "./setup-flow";

  // Before anything else (see takeToken): the token leaves the address bar before the first request.
  const token = takeToken(location, history);
  let session: string | null = sessionStorage.getItem(SESSION_STORE);
  const api = createSetupApi(() => session);

  type Phase = "loading" | "flow" | "stopped" | "closed" | "finished";
  let phase = $state<Phase>("loading");
  let stopped = $state({ title: "", message: "" });
  let info = $state<SetupInfo | null>(null);
  let step = $state<StepId>("password");
  let done = $state<ReadonlySet<StepId>>(new Set());
  let imported = $state<RestoreReport | null>(null);
  let codes = $state(0);
  /** Why the page went back to the password step: shown there, since the step that failed is gone with the switch. */
  let passwordNotice = $state<string | null>(null);

  const stepIndex = $derived(STEPS.findIndex((s) => s.id === step));

  /** The page's answer to a failed call: a blocking problem replaces the steps, another is the message at the action. */
  function fail(e: unknown): string | null {
    const problem = classifyProblem(e);
    switch (problem.kind) {
      case "closed":
        sessionStorage.removeItem(SESSION_STORE);
        phase = "closed";
        return null;
      case "stopped":
        session = null;
        sessionStorage.removeItem(SESSION_STORE);
        stopped = { title: problem.title, message: problem.message };
        phase = "stopped";
        return null;
      case "password-missing":
        passwordNotice = problem.message;
        if (info) info = { ...info, adminPasswordSet: false };
        step = "password";
        return null;
      default:
        return problem.message;
    }
  }

  /** The setup is over and its key worth nothing: it leaves the tab with it. */
  function finished() {
    session = null;
    sessionStorage.removeItem(SESSION_STORE);
    phase = "finished";
  }

  const complete = (id: StepId) => (done = new Set([...done, id]));
  const goTo = (id: StepId) => (step = id);
  const next = () => goTo(STEPS[Math.min(stepIndex + 1, STEPS.length - 1)].id);
  const back = () => goTo(STEPS[Math.max(stepIndex - 1, 0)].id);

  function advance(from: StepId, updated?: SetupInfo) {
    if (updated) info = updated;
    if (from === "password") passwordNotice = null;
    complete(from);
    next();
  }

  onMount(async () => {
    try {
      if (token) {
        session = (await api.exchangeToken(token)).sessionKey;
        sessionStorage.setItem(SESSION_STORE, session);
      }
      if (!session) {
        stopped = { title: "Dieser Link fehlt", message: NO_LINK };
        phase = "stopped";
        return;
      }
      info = await api.info();
      step = firstStep(info);
      if (info.adminPasswordSet) done = new Set<StepId>(["password"]);
      phase = "flow";
    } catch (e) {
      const message = fail(e);
      if (message !== null) {
        stopped = { title: "Die Einrichtung lässt sich nicht öffnen", message };
        phase = "stopped";
      }
    }
  });
</script>

<BarFrame label="Servereinrichtung">
    {#if phase === "loading"}
      <p role="status" class="flex items-center gap-2 pt-10 text-sm text-muted-foreground"><Loader2 class="size-4 animate-spin" />Die Einrichtung wird geöffnet…</p>
    {:else if phase === "stopped"}
      <ResultScreen image={worriedImage} title={stopped.title} message={stopped.message} />
    {:else if phase === "closed" || phase === "finished"}
      <ResultScreen
        image={successImage}
        title="Die Einrichtung ist abgeschlossen."
        message={phase === "finished"
          ? "Dein Server läuft. Melde dich jetzt mit deinem Passwort in der Verwaltung an; dort koppelst du weitere Geräte, ziehst Backups und siehst, was auf dem Server passiert."
          : "Weitere Geräte koppelst du in der Verwaltung unter „Koppeln“."}
      >
        <a href="/admin" class={buttonVariants({ class: "group w-full sm:w-auto" })}>
          Zur Verwaltung<ArrowRight class="size-4 transition-transform group-hover:translate-x-0.5" />
        </a>
      </ResultScreen>
    {:else if info}
      <PageHeader title="Zettel Server einrichten" subtitle="Fünf kurze Schritte, danach ist dein Server bereit für Handy und Desktop-App." />
      <div class="max-w-[640px]">
        <Stepper steps={STEPS} current={step} {done} />
        {#key step}
          <div class="animate-route">
            {#if step === "password"}
              <PasswordStep {api} {info} {fail} notice={passwordNotice} onDone={(updated) => advance("password", updated)} />
            {:else if step === "server"}
              <ServerStep {api} {info} {fail} onBack={back} onDone={(updated) => advance("server", updated)} />
            {:else if step === "import"}
              <ImportStep
                {api} {info} {fail} {imported}
                onImported={(report) => (imported = report)}
                onInfo={(updated) => (info = updated)}
                onBack={back}
                onNext={() => advance("import")}
              />
            {:else if step === "pair"}
              <PairStep {api} onIssued={() => (codes += 1)} onBack={back} onNext={() => advance("pair")} />
            {:else}
              <FinishStep {api} {info} {imported} {codes} {fail} onBack={back} onFinished={finished} />
            {/if}
          </div>
        {/key}
      </div>
    {/if}
</BarFrame>

<Toaster />
