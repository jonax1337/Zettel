<script lang="ts">
  import { open as openDialog } from "@tauri-apps/plugin-dialog";
  import { Button, CheckField, Dialog, Field, Input, toast } from "$lib/ui";
  import { recordVatFiling } from "$lib/db/vat-filings";
  import {
    ericFindings,
    ericVatFiling,
    openEricPrivacyNotice,
    passedValidation,
    recordEricConsent,
    sendWithEric,
    serverProblems,
    ustvaSubmission,
    validateWithEric,
    type EricResult,
    type EricStatus,
  } from "$lib/elster/eric";
  import type { UstvaXmlInput } from "$lib/elster/ustva-xml";
  import { vatPeriodLabel } from "$lib/reports/vat-period";
  import { nowUnix } from "$lib/utils/date";
  import { errorMessage } from "$lib/utils/error-message";
  import { centsToEur } from "$lib/utils/money";
  import { openFilingProtocol } from "./filing-protocol";
  import Notice from "./Notice.svelte";

  type Props = {
    open: boolean;
    status: EricStatus;
    /** The Voranmeldung as shown; `createdOn` is set when sending. */
    input: Omit<UstvaXmlInput, "createdOn">;
    payableCent: number;
    protocolStem: string;
    onConsented: () => void;
    onSent: () => void;
  };
  let { open = $bindable(), status, input, payableCent, protocolStem, onConsented, onSent }: Props = $props();

  /** Only the path, never the PIN. */
  const CERTIFICATE_KEY = "zettel.eric_certificate";

  /** A send ELSTER accepted whose filing is not recorded yet. */
  type Unrecorded = { input: UstvaXmlInput; result: EricResult; filedAt: number };

  let noticeOpened = $state(false);
  let acknowledged = $state(false);
  let certificatePath = $state("");
  let pin = $state("");
  let busy = $state<"validate" | "send" | "record" | "consent" | null>(null);
  let result = $state<{ action: "validate" | "send"; value: EricResult } | null>(null);
  let unrecorded = $state<Unrecorded | null>(null);

  $effect(() => {
    if (!open) {
      pin = "";
      return;
    }
    noticeOpened = false;
    acknowledged = false;
    certificatePath = localStorage.getItem(CERTIFICATE_KEY) ?? "";
    result = null;
    unrecorded = null;
  });

  const certificateName = $derived(certificatePath.split(/[\\/]/).at(-1) ?? "");
  const findings = $derived(result ? ericFindings(result.value.details) : []);
  const problems = $derived(result ? serverProblems(result.value.serverResponse) : []);
  const title = $derived(input.isCorrection ? "Berichtigte Voranmeldung senden" : "An ELSTER senden");

  /** What is sent and recorded: one snapshot, so both always match. */
  function shownInput(): UstvaXmlInput {
    return { ...input, createdOn: new Date() };
  }

  function submission(shown: UstvaXmlInput) {
    if (!status.manufacturerId) throw new Error(status.problem ?? "ERiC ist nicht verfügbar.");
    return ustvaSubmission(shown, status.manufacturerId);
  }

  async function openPrivacyNotice() {
    try {
      await openEricPrivacyNotice();
      noticeOpened = true;
    } catch (e) {
      toast.error("Hinweise nicht geöffnet", errorMessage(e));
    }
  }

  async function consent() {
    busy = "consent";
    try {
      await recordEricConsent();
      onConsented();
    } catch (e) {
      toast.error("Nicht gespeichert", errorMessage(e));
    } finally {
      busy = null;
    }
  }

  async function pickCertificate() {
    const picked = await openDialog({ multiple: false, filters: [{ name: "ELSTER-Zertifikat", extensions: ["pfx", "p12"] }] });
    if (typeof picked !== "string") return;
    certificatePath = picked;
    localStorage.setItem(CERTIFICATE_KEY, picked);
  }

  async function validate() {
    busy = "validate";
    result = null;
    try {
      result = { action: "validate", value: await validateWithEric(submission(shownInput())) };
    } catch (e) {
      toast.error("Prüfung fehlgeschlagen", errorMessage(e));
    } finally {
      busy = null;
    }
  }

  async function send() {
    const shown = shownInput();
    busy = "send";
    result = null;
    unrecorded = null;
    try {
      const value = await sendWithEric(submission(shown), certificatePath, pin, protocolStem);
      pin = "";
      result = { action: "send", value };
      if (value.delivery === "accepted" && !value.testTransmission) {
        unrecorded = { input: shown, result: value, filedAt: nowUnix() };
      }
    } catch (e) {
      toast.error("Senden fehlgeschlagen", errorMessage(e));
    } finally {
      busy = null;
    }
    await recordFiling();
  }

  /** Kept apart from the send: a failed record must not look like a failed send. */
  async function recordFiling() {
    if (unrecorded === null) return;
    const { input: shown, result: value, filedAt } = unrecorded;
    busy = "record";
    try {
      await recordVatFiling(ericVatFiling(shown, value, filedAt));
      unrecorded = null;
      toast.success("Voranmeldung gesendet", `Transferticket ${value.transferTicket ?? "–"}`);
      if (value.protocolError) toast.error("Übermittlungsprotokoll fehlt", value.protocolError);
      open = false;
      onSent();
    } catch (e) {
      toast.error("Abgabe nicht vermerkt", errorMessage(e));
    } finally {
      busy = null;
    }
  }
</script>

<Dialog bind:open dismissible={busy === null && unrecorded === null} {title} description={`Voranmeldung ${vatPeriodLabel(input.report.period)}, Kennzahl 83: ${centsToEur(payableCent)}.`}>
  {#if status.consentedAt === null}
    <div class="space-y-3 text-sm">
      <p>
        Zettel sendet über ERiC, die Schnittstelle der Steuerverwaltung. Dabei übermittelt ERiC neben der Anmeldung Angaben
        zu deinem Betriebssystem an die Steuerverwaltung und legt Protokolldateien auf diesem Rechner an{#if status.logDir}&nbsp;(<span
            class="break-all">{status.logDir}</span
          >){/if}. Sichere deine Daten regelmäßig, etwa mit dem Backup unter Einstellungen › Daten und Backup.
      </p>
      <Button variant="outline" size="sm" onclick={openPrivacyNotice}>Datenschutzhinweise der Steuerverwaltung öffnen</Button>
      <CheckField
        bind:checked={acknowledged}
        disabled={!noticeOpened}
        label="Ich habe die Datenschutzhinweise zur Kenntnis genommen."
        hint={noticeOpened ? undefined : "Öffne zuerst die Hinweise."}
      />
    </div>
  {:else}
    {#if status.testTransmission}
      <Notice tone="warn">Testübermittlung: ELSTER nimmt die Daten an, verarbeitet sie aber nicht. Zettel vermerkt keine Abgabe.</Notice>
    {/if}
    <Field label="Zertifikatsdatei" hint="Die .pfx-Datei deines ELSTER-Kontos.">
      <div class="flex items-center gap-2">
        <Button variant="outline" size="sm" onclick={pickCertificate} disabled={busy !== null}>Datei wählen…</Button>
        <span class="truncate text-[13px] text-muted-foreground">{certificateName || "keine Datei"}</span>
      </div>
    </Field>
    <Field label="PIN" hint="Zettel speichert die PIN nicht.">
      <Input type="password" autocomplete="off" bind:value={pin} disabled={busy !== null} />
    </Field>

    {#if result}
      {@const value = result.value}
      <div role="status" class="space-y-2 text-sm">
        {#if result.action === "validate"}
          {#if passedValidation(value)}
            <p class="font-medium">ERiC hat keine Fehler gefunden.</p>
          {:else}
            <p class="font-medium text-status-warn">{value.message || "ERiC hat Fehler gefunden."}</p>
          {/if}
        {:else if value.delivery === "accepted"}
          <p class="font-medium">Gesendet{value.testTransmission ? " (Testfall)" : ""}. Transferticket {value.transferTicket ?? "–"}.</p>
          {#if unrecorded}
            <p class="text-status-warn">
              ELSTER hat die Anmeldung angenommen, Zettel hat die Abgabe aber nicht vermerkt. Vermerke sie hier oder nach dem
              Schließen von Hand mit diesem Transferticket, bevor du erneut sendest.
            </p>
          {/if}
          {#if value.protocolPath}
            {@const protocolPath = value.protocolPath}
            <Button variant="outline" size="sm" onclick={() => openFilingProtocol(protocolPath)}>Protokoll öffnen</Button>
          {/if}
        {:else if value.delivery === "unknown"}
          <p class="font-medium text-status-warn">
            Die Verbindung zu ELSTER ist abgebrochen. Ob die Anmeldung angekommen ist, siehst du in Mein ELSTER; sende erst danach erneut.
          </p>
        {:else}
          <p class="font-medium text-status-warn">{value.message || "ELSTER hat die Anmeldung nicht angenommen."}</p>
        {/if}
        {#if findings.length > 0 || problems.length > 0}
          <ul class="list-disc space-y-1 pl-5 text-[13px]">
            {#each findings as finding, index (index)}
              <li>
                {finding.kind === "hint" ? "Hinweis" : "Fehler"}{finding.field ? ` (${finding.field})` : ""}: {finding.text}
              </li>
            {/each}
            {#each problems as problem, index (index)}
              <li>{problem}</li>
            {/each}
          </ul>
        {/if}
      </div>
    {/if}
  {/if}

  {#snippet footer()}
    {#if unrecorded}
      <Button variant="outline" onclick={() => (open = false)} disabled={busy !== null}>Ohne Vermerk schließen</Button>
      <Button onclick={recordFiling} disabled={busy !== null}>{busy === "record" ? "Vermerke…" : "Abgabe vermerken"}</Button>
    {:else}
      <Button variant="outline" onclick={() => (open = false)} disabled={busy !== null}>Abbrechen</Button>
      {#if status.consentedAt === null}
        <Button onclick={consent} disabled={!acknowledged || busy !== null}>Weiter</Button>
      {:else}
        <Button variant="outline" onclick={validate} disabled={busy !== null}>{busy === "validate" ? "Prüfe…" : "Prüfen"}</Button>
        <Button onclick={send} disabled={busy !== null || certificatePath === "" || pin === ""}>
          {busy === "send" ? "Sende…" : "Senden"}
        </Button>
      {/if}
    {/if}
  {/snippet}
</Dialog>
