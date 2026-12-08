<script lang="ts">
  import { onMount } from "svelte";
  import { Loader2 } from "$lib/brand-icons";
  import Button from "$lib/ui/Button.svelte";
  import Toaster from "$lib/ui/Toaster.svelte";
  import BarFrame from "../ui/BarFrame.svelte";
  import CodeBlock from "../ui/CodeBlock.svelte";
  import Notice from "../ui/Notice.svelte";
  import ResultScreen from "../ui/ResultScreen.svelte";
  import lockedImage from "../../../../src/assets/brand/sleepy.svg";
  import errorImage from "../../../../src/assets/brand/error.svg";
  import { RESET_COMMAND } from "./admin-state";
  import AdminShell from "./AdminShell.svelte";
  import Login from "./Login.svelte";
  import { loadSession, session } from "./session.svelte";

  onMount(loadSession);
</script>

{#if session.phase === "signed-in"}
  <AdminShell />
{:else}
  <BarFrame label="Serververwaltung">
    {#if session.phase === "loading"}
      <p role="status" class="flex items-center gap-2 pt-10 text-sm text-muted-foreground"><Loader2 class="size-4 animate-spin" />Die Verwaltung wird geöffnet…</p>
    {:else if session.phase === "failed"}
      <div class="mx-auto max-w-md space-y-3 pt-10">
        <Notice tone="bad"><b>Die Verwaltung lässt sich nicht öffnen.</b> {session.message}</Notice>
        <Button type="button" variant="outline" onclick={loadSession}>Erneut versuchen</Button>
      </div>
    {:else if session.phase === "blocked"}
      <ResultScreen image={lockedImage} title="Von hier aus nicht erreichbar" message={session.message} />
    {:else if session.phase === "no-password"}
      <ResultScreen
        image={errorImage}
        title="Für diesen Server ist kein Passwort gesetzt"
        message="Solange es kein Passwort gibt, bleibt die Verwaltung zu: Wer sie zuerst öffnete, würde den Server übernehmen. Auf dem Rechner, auf dem der Server läuft, legt dieser Befehl ein Passwort fest und zeigt es einmal an."
      >
        <div class="w-full text-left"><CodeBlock text={RESET_COMMAND} ariaLabel="Befehl kopieren" /></div>
        <Button type="button" variant="outline" onclick={loadSession}>Seite neu laden</Button>
      </ResultScreen>
    {:else}
      <Login />
    {/if}
  </BarFrame>
{/if}

<Toaster />
