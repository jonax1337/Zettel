<script lang="ts">
  import { open as openDialog } from "$lib/device/dialog";
  import { dataSetKey } from "$lib/device/data-set";
  import { Button, CheckField, Dialog, Field, Input, toast } from "$lib/ui";
  import {
    ericFindings,
    openEricPrivacyNotice,
    passedValidation,
    recordEricConsent,
    sendWithEric,
    serverProblems,
    validateWithEric,
    type EricFiling,
    type EricResult,
    type EricStatus,
    type PendingEricFiling,
    type UnreadableEricFiling,
  } from "$lib/elster/eric";
  import { recordPendingEricFiling, recordPendingEricFilings, requireLinkForSending } from "$lib/elster/eric-pending";
  import { errorMessage } from "$lib/utils/error-message";
  import Notice from "./Notice.svelte";

  type Props = {
    open: boolean;
    status: EricStatus;
    title: string;
    /** What is sent and the figure it ends with. */
    description: string;
    /** "Anmeldung" or "Erklärung", for the messages about what ELSTER received. */
    noun: string;
    /** Toast title after an accepted send, e.g. "Voranmeldung gesendet". */
    sentMessage: string;
    /** The return as the page shows it now; called once per check or send. */
    prepare: () => EricFiling;
    protocolStem: string;
    onConsented: () => void;
    onSent: () => void;
  };
  let {
    open = $bindable(),
    status,
    title,
    description,
    noun,
    sentMessage,
    prepare,
    protocolStem,
    onConsented,
    onSent,
  }: Props = $props();

  /** Only the path, never the PIN. */
  const CERTIFICATE_KEY = "zettel.eric_certificate";

  let noticeOpened = $state(false);
  let acknowledged = $state(false);
  let certificatePath = $state("");
  let pin = $state("");
  let busy = $state<"validate" | "send" | "record" | "consent" | null>(null);
  let result = $state<{ action: "validate" | "send"; value: EricResult } | null>(null);
  /** This dialog's send, accepted by ELSTER, while its filing is not recorded. */
  let unrecorded = $state<PendingEricFiling | null>(null);
  /**
   * Why sending waits: an earlier accepted send of this data set is not recorded yet (or it could not be told
   * whether one is). Another send would be filed after it and read as a correction.
   */
  let earlier = $state<string | null>(null);
  /** Accepted sends of another data set: recorded only there, named here so they can be recorded by hand. */
  let elsewhere = $state<PendingEricFiling[]>([]);
  /** Sends Rust kept but cannot read: named so the user can check them in Mein ELSTER. */
  let unreadable = $state<UnreadableEricFiling[]>([]);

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
    void recordEarlierSends();
  });

  async function recordEarlierSends() {
    busy = "record";
    try {
      const outcome = await recordPendingEricFilings();
      const { recorded, failed } = outcome;
      elsewhere = outcome.elsewhere;
      unreadable = outcome.unreadable;
      earlier = failed.length === 0 ? null : earlierNotice(failed[0].pending, failed[0].error);
      if (recorded > 0) onSent();
    } catch (e) {
      earlier = `Zettel kann nicht prüfen, ob eine frühere Abgabe noch zu vermerken ist: ${errorMessage(e)}`;
    } finally {
      busy = null;
    }
  }

  function earlierNotice(pending: PendingEricFiling, error: unknown): string {
    return `ELSTER hat eine Abgabe mit dem Transferticket ${pending.transferTicket} angenommen, die Zettel noch nicht vermerkt hat (${errorMessage(error)}). Zettel versucht es beim nächsten Start und sobald die Verbindung zum Zettel Server wieder steht. Senden lässt sich erst, wenn sie vermerkt ist.`;
  }

  const certificateName = $derived(certificatePath.split(/[\\/]/).at(-1) ?? "");
  const findings = $derived(result ? ericFindings(result.value.details) : []);
  const problems = $derived(result ? serverProblems(result.value.serverResponse) : []);
  function submission(filing: EricFiling) {
    if (!status.manufacturerId) throw new Error(status.problem ?? "ERiC ist nicht verfügbar.");
    return filing.submission(status.manufacturerId);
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
      result = { action: "validate", value: await validateWithEric(submission(prepare())) };
    } catch (e) {
      toast.error("Prüfung fehlgeschlagen", errorMessage(e));
    } finally {
      busy = null;
    }
  }

  async function send() {
    busy = "send";
    result = null;
    unrecorded = null;
    try {
      const filing = prepare();
      await requireLinkForSending();
      const request = { certificatePath, pin, protocolStem, dataSet: await dataSetKey(), record: filing.record };
      const value = await sendWithEric(submission(filing), request);
      pin = "";
      result = { action: "send", value };
      unrecorded = value.pending;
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
    const pending = unrecorded;
    busy = "record";
    try {
      await recordPendingEricFiling(pending);
      unrecorded = null;
      toast.success(sentMessage, `Transferticket ${pending.transferTicket}`);
      if (result?.value.protocolError) toast.error("Übermittlungsprotokoll fehlt", result.value.protocolError);
      open = false;
      onSent();
    } catch (e) {
      toast.error("Abgabe nicht vermerkt", errorMessage(e));
    } finally {
      busy = null;
    }
  }</script>

<Dialog bind:open dismissible={busy === null && (unrecorded === null || unrecorded.id !== null)} {title} {description}>
  {#if status.consentedAt === null}
    <div class="space-y-3 text-sm">
      <p>
        Zettel sendet über ERiC, die Schnittstelle der Steuerverwaltung. Dabei übermittelt ERiC neben der {noun} Angaben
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
    {#if earlier}
      <Notice tone="warn">{earlier}</Notice>
    {/if}
    {#if elsewhere.length > 0}
      <Notice tone="warn">
        ELSTER hat {elsewhere.length === 1 ? "eine Abgabe" : `${elsewhere.length} Abgaben`} aus einem anderen Datenbestand angenommen, die
        Zettel erst vermerkt, wenn dieser wieder geöffnet ist ({elsewhere.map((p) => `Transferticket ${p.transferTicket}, Datenbestand ${p.dataSet}`).join("; ")}).
        Gibt es ihn nicht mehr, vermerke die Abgabe von Hand.
      </Notice>
    {/if}
    {#if unreadable.length > 0}
      <Notice tone="warn">
        Zettel kann {unreadable.length === 1 ? "eine festgehaltene Abgabe" : `${unreadable.length} festgehaltene Abgaben`} nicht lesen
        ({unreadable.map((u) => `${u.folder}: ${u.error}`).join("; ")}). Sieh in Mein ELSTER nach, ob sie angenommen wurde, und
        vermerke sie dann von Hand.
      </Notice>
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
          {#if unrecorded?.id === null}
            <p class="text-status-warn">
              ELSTER hat die {noun} angenommen, Zettel hat die Abgabe aber nicht vermerkt. {value.keepError} Vermerke sie
              hier oder nach dem Schließen von Hand mit diesem Transferticket, bevor du erneut sendest.
            </p>
          {:else if unrecorded}
            <p class="text-status-warn">
              ELSTER hat die {noun} angenommen, Zettel hat die Abgabe aber noch nicht vermerkt. Sie ist auf diesem Rechner
              gespeichert; Zettel vermerkt sie beim nächsten Start oder sobald die Verbindung zum Zettel Server wieder
              steht. Sende sie nicht erneut.
            </p>
          {/if}
        {:else if value.delivery === "unknown"}
          <p class="font-medium text-status-warn">
            Die Verbindung zu ELSTER ist abgebrochen. Ob die {noun} angekommen ist, siehst du in Mein ELSTER; sende erst danach erneut.
          </p>
        {:else}
          <p class="font-medium text-status-warn">{value.message || `ELSTER hat die ${noun} nicht angenommen.`}</p>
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
      <Button variant="outline" onclick={() => (open = false)} disabled={busy !== null}>
        {unrecorded.id === null ? "Ohne Vermerk schließen" : "Später vermerken"}
      </Button>
      <Button onclick={recordFiling} disabled={busy !== null}>{busy === "record" ? "Vermerke…" : "Abgabe vermerken"}</Button>
    {:else if earlier && status.consentedAt !== null}
      <Button variant="outline" onclick={() => (open = false)} disabled={busy !== null}>Abbrechen</Button>
      <Button variant="outline" onclick={validate} disabled={busy !== null}>{busy === "validate" ? "Prüfe…" : "Prüfen"}</Button>
      <Button onclick={recordEarlierSends} disabled={busy !== null}>{busy === "record" ? "Vermerke…" : "Abgabe vermerken"}</Button>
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
