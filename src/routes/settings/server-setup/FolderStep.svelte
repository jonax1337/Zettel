<script lang="ts">
  import { onMount, tick } from "svelte";
  import { ArrowRight, FolderOpen } from "$lib/brand-icons";
  import { checkServerFolder, suggestedServerFolder } from "$lib/device/server-install";
  import { open } from "$lib/device/dialog";
  import type { FolderCheck, FolderState } from "$lib/device/server-setup";
  import { errorMessage } from "$lib/utils/error-message";
  import { Button, Field, FormSection, Input, focusFirstInvalid } from "$lib/ui";
  import StepButtons from "./StepButtons.svelte";

  type Props = {
    folder: string;
    /** The folder, as the check wrote it, and what it held. */
    onNext: (folder: string, state: FolderState) => void;
  };
  let { folder = $bindable(), onNext }: Props = $props();

  let verdict = $state<FolderCheck | null>(null);
  let failure = $state<string | null>(null);
  let busy = $state(false);
  let form = $state<HTMLFormElement | null>(null);

  onMount(async () => {
    if (folder !== "") return;
    try {
      folder = await suggestedServerFolder();
    } catch (e) {
      failure = errorMessage(e);
    }
  });

  async function choose() {
    const picked = await open({ directory: true, multiple: false, defaultPath: folder || undefined });
    if (typeof picked === "string") {
      folder = picked;
      verdict = null;
    }
  }

  async function next(event: SubmitEvent) {
    event.preventDefault();
    busy = true;
    failure = null;
    try {
      verdict = await checkServerFolder(folder);
      if (verdict.status === "ok") onNext(verdict.path, verdict.state);
    } catch (e) {
      failure = errorMessage(e);
    } finally {
      busy = false;
    }
    await tick();
    if (form) focusFirstInvalid(form);
  }

  const problem = $derived(verdict?.status === "refused" ? verdict.message : failure);
</script>

<form bind:this={form} onsubmit={next} novalidate>
  <FormSection
    level={3}
    title="Datenordner"
    description="Hier liegen die Datenbank, die Belege und die Backups des Servers. Der Ordner liegt auf einer lokalen festen Platte, nicht in OneDrive und nicht in den Ordnern von Zettel; er ist leer oder ein vorhandener Datenordner eines Zettel Servers."
  >
    <Field label="Ordner" required error={problem} hint="Vorschlag: der lokale Datenordner deines Benutzers.">
      <div class="flex gap-2">
        <Input bind:value={folder} autocomplete="off" spellcheck={false} oninput={() => (verdict = null)} />
        <Button type="button" variant="outline" onclick={choose}>
          <FolderOpen class="size-4" />
          Wählen
        </Button>
      </div>
    </Field>
  </FormSection>

  <StepButtons disabled={busy}>
    <Button type="submit" disabled={busy || folder.trim() === ""}>
      {busy ? "Prüfe…" : "Weiter"}
      <ArrowRight class="size-4" />
    </Button>
  </StepButtons>
</form>
