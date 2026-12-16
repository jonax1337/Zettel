<script lang="ts">
  import { isTauri } from "@tauri-apps/api/core";
  import { push } from "svelte-spa-router";
  import QrCode from "$lib/brand-icons/QrCode.svelte";
  import Button from "$lib/ui/Button.svelte";
  import Field from "$lib/ui/Field.svelte";
  import Input from "$lib/ui/Input.svelte";
  import { errorMessage } from "$lib/utils/error-message";
  import BackLink from "../components/BackLink.svelte";
  import PageTitle from "../components/PageTitle.svelte";
  import { connection } from "../connection.svelte";
  import { isAndroid } from "../platform";
  import { openAppSettings, scanQrCode } from "../scanner.svelte";

  let server = $state("");
  let code = $state("");
  let fingerprint = $state("");
  let deviceName = $state(isAndroid ? "Android-Telefon" : "iPhone");
  let working = $state(false);
  let error = $state<string | null>(null);
  let cameraDenied = $state(false);

  async function pairWith(attempt: () => Promise<void>) {
    working = true;
    error = null;
    try {
      await attempt();
      await push("/einstellungen");
    } catch (e) {
      error = errorMessage(e);
      // A pairing that failed after its first step has already ended a running demo.
      void connection.load();
    } finally {
      working = false;
    }
  }

  async function scanAndPair() {
    cameraDenied = false;
    error = null;
    let result;
    try {
      result = await scanQrCode();
    } catch (e) {
      error = errorMessage(e);
      return;
    }
    if (result.kind === "no-camera") cameraDenied = true;
    if (result.kind !== "scanned") return;
    const scanned = result.content;
    await pairWith(() => connection.pairFromLink(scanned, deviceName));
  }

  function pairByHand(event: SubmitEvent) {
    event.preventDefault();
    void pairWith(() => connection.pairByHand({ server, code, fingerprint, deviceName }));
  }
</script>

<BackLink href="/einstellungen" label="Einstellungen" />
<PageTitle
  title="Mit Server koppeln"
  subtitle="Den Code zeigt der Zettel Server mit „zettel-server pair“ oder die Verwaltung des Servers im Browser (Seite „Koppeln“)."
/>

<div class="flex flex-col gap-5">
  {#if connection.info?.demo}
    <p class="text-sm text-muted-foreground" role="status">Mit dem Koppeln endet die Demo; ihre Beispieldaten werden gelöscht.</p>
  {/if}
  <Field label="Name dieses Telefons" hint="So erscheint es in der Geräteverwaltung des Servers.">
    <Input bind:value={deviceName} maxlength={60} autocomplete="off" />
  </Field>

  {#if isTauri()}
    <Button size="lg" class="w-full" onclick={scanAndPair} disabled={working}>
      <QrCode />
      QR-Code scannen
    </Button>
    {#if cameraDenied}
      <p class="text-sm text-muted-foreground">
        Zettel darf die Kamera nicht verwenden.
        <button type="button" class="font-bold text-primary" onclick={() => openAppSettings()}>Einstellungen öffnen</button>
      </p>
    {/if}
  {/if}

  <form class="flex flex-col gap-4 rounded-xl bg-surface p-4" onsubmit={pairByHand}>
    <h2 class="text-base font-bold">Von Hand eingeben</h2>
    <Field label="Adresse" required>
      <Input bind:value={server} placeholder="192.168.1.10:8420" inputmode="url" autocapitalize="off" autocomplete="off" required />
    </Field>
    <Field label="Code" required>
      <Input bind:value={code} placeholder="ABCD-2345" autocapitalize="characters" autocomplete="one-time-code" required />
    </Field>
    <Field label="Fingerabdruck" hint="Leer lassen, wenn der Server hinter einem Reverse-Proxy mit öffentlichem Zertifikat steht.">
      <Input bind:value={fingerprint} placeholder="64 Hex-Zeichen" autocapitalize="off" autocomplete="off" spellcheck="false" />
    </Field>
    <Button type="submit" variant="outline" disabled={working}>{working ? "Kopple …" : "Koppeln"}</Button>
  </form>

  {#if error}
    <p class="rounded-lg bg-destructive/10 px-4 py-3 text-sm text-destructive" role="alert">{error}</p>
  {/if}
</div>
