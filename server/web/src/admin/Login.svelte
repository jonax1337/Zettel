<script lang="ts">
  import { tick } from "svelte";
  import { ArrowRight, Loader2 } from "$lib/brand-icons";
  import Button from "$lib/ui/Button.svelte";
  import Field from "$lib/ui/Field.svelte";
  import { focusFirstInvalid } from "$lib/ui/field-a11y";
  import Input from "$lib/ui/Input.svelte";
  import PageHeader from "$lib/ui/PageHeader.svelte";
  import CodeBlock from "../ui/CodeBlock.svelte";
  import Notice from "../ui/Notice.svelte";
  import { loginProblem, RESET_COMMAND } from "./admin-state";
  import { session, signIn } from "./session.svelte";

  let password = $state("");
  let problem = $state<string | null>(null);
  let busy = $state(false);
  let form = $state<HTMLFormElement>();

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    problem = password === "" ? "Gib dein Passwort ein." : null;
    if (!problem) {
      busy = true;
      try {
        await signIn(password);
      } catch (e) {
        problem = loginProblem(e);
        password = "";
      } finally {
        busy = false;
      }
    }
    if (problem) {
      await tick();
      focusFirstInvalid(form!);
    }
  }
</script>

<div class="mx-auto max-w-[420px] pt-6 sm:pt-12">
  <PageHeader title="Anmelden" subtitle="Die Verwaltung deines Zettel Servers." />
  {#if session.notice}<Notice class="mb-5">{session.notice}</Notice>{/if}
  <form bind:this={form} onsubmit={submit} novalidate class="space-y-4">
    <Field label="Passwort" required error={problem}>
      <Input type="password" name="password" autocomplete="current-password" bind:value={password} />
    </Field>
    <Button type="submit" disabled={busy} class="group w-full sm:w-auto">
      {#if busy}<Loader2 class="size-4 animate-spin" />Melde an…{:else}Anmelden<ArrowRight class="size-4 transition-transform group-hover:translate-x-0.5" />{/if}
    </Button>
  </form>

  <details class="mt-8 border-t pt-4 text-sm">
    <summary class="cursor-pointer py-1 font-bold max-md:flex max-md:min-h-11 max-md:items-center">Passwort vergessen?</summary>
    <div class="mt-3 space-y-3">
      <p class="text-muted-foreground">
        Auf dem Rechner, auf dem der Server läuft, erzeugt dieser Befehl ein neues Passwort und zeigt es einmal an. Alle angemeldeten Sitzungen enden damit.
      </p>
      <CodeBlock text={RESET_COMMAND} ariaLabel="Befehl kopieren" />
    </div>
  </details>
</div>
