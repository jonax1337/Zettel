<script lang="ts">
  import { tick } from "svelte";
  import { errorMessage } from "$lib/utils/error-message";
  import { Button, Field, Input, focusFirstInvalid } from "$lib/ui";
  import { pairCoreServer, type ServerInfo } from "$lib/device/core-server";

  type Props = {
    /** Runs once the pairing is stored; the server's description of itself comes with it. */
    onPaired: (info: ServerInfo) => void | Promise<void>;
  };
  let { onPaired }: Props = $props();

  let link = $state("");
  let deviceName = $state("");
  let linkError = $state<string | null>(null);
  let nameError = $state<string | null>(null);
  let busy = $state(false);
  let form = $state<HTMLFormElement | null>(null);

  async function pair(event: SubmitEvent) {
    event.preventDefault();
    linkError = link.trim() ? null : "Bitte den Kopplungslink einfügen.";
    nameError = deviceName.trim() ? null : "Bitte einen Namen für diesen Rechner angeben.";
    if (!linkError && !nameError) {
      busy = true;
      let paired: ServerInfo | null = null;
      try {
        paired = await pairCoreServer(link, deviceName);
      } catch (e) {
        linkError = errorMessage(e);
      } finally {
        busy = false;
      }
      if (paired) {
        link = "";
        await onPaired(paired);
        return;
      }
    }
    await tick();
    if (form) focusFirstInvalid(form);
  }
</script>

<form bind:this={form} class="space-y-3" onsubmit={pair} novalidate>
  <Field
    label="Kopplungslink"
    required
    error={linkError}
    hint="Aus „zettel-server pair --role desktop“ oder der Verwaltungsseite des Servers (Rolle Desktop)."
  >
    <Input bind:value={link} placeholder="zettel://pair?…" autocomplete="off" spellcheck={false} />
  </Field>
  <Field label="Name dieses Rechners" required error={nameError} hint="So erscheint der Rechner in der Geräteverwaltung des Servers.">
    <Input bind:value={deviceName} placeholder="Büro-PC" autocomplete="off" />
  </Field>
  <Button type="submit" disabled={busy}>{busy ? "Kopple…" : "Koppeln"}</Button>
</form>
