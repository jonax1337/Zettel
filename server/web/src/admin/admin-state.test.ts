import { describe, expect, it } from "vitest";
import { ApiError } from "../api";
import type { BackupInfo, DeviceInfo, Overview, UpdateFeed, UpdateRun, UpdateRunSummary, UpdateStatus } from "../contract";
import { ADMIN_PAGES, autoBackupText, isRecentSuccess, isUpdateActive, pollDelay, RECENT_RUN_MS, rejectionNotice, UPDATE_POLL_MAX_MS, UPDATE_POLL_MS, UPDATE_RESTART_NOTICE, UPDATER_MISSING_NOTICE, overviewUpdateNotice, PICKUP_TIMEOUT_MS, runProgress, updatePhaseStatus, updaterHint, updaterState, updateRunNotice, updateRunRows, deviceRows, deviceSummary, eventActionLabel, eventDetailText, lastBackupText, COOKIE_NOT_KEPT, lastCheckText, loginProblem, overviewStats, releaseNotesLink, serverDetails, settingsChange, storageDetails, transportText, updateCommands, updateNotice, updateRows } from "./admin-state";

const NOW = new Date("2026-12-08T12:00:00Z");
const GB = 1024 ** 3;

const device = (patch: Partial<DeviceInfo> = {}): DeviceInfo => ({
  id: "d1", name: "Pixel", role: "phone", platform: "Android 16", created: "2026-12-01T10:00:00Z", lastSeen: "2026-12-08T11:56:00Z", locked: false, ...patch,
});
const backup: BackupInfo = { name: "auto.zip", kind: "auto", size: GB, modified: "2026-12-08T06:00:00Z" };
const overview = (patch: Partial<Overview> = {}): Overview => ({
  name: "Zettel Server", version: "0.31.0", startedAt: "2026-12-04T08:00:00Z", effectiveAddress: "https://192.168.1.10:8420", address: "https://192.168.1.10:8420",
  addressOverridden: false, fingerprint: "AA:BB", transport: "tls", companion: false, setupState: "done", devices: { phone: 2, desktop: 1, locked: 1 },
  storage: { database: GB / 4, documents: GB, backups: 2 * GB, free: 90 * GB }, lastBackup: backup, autoBackup: { enabled: true, intervalDays: 1 }, update: null, ...patch,
});

describe("navigation", () => {
  it("lists every admin page once, with a unique href", () => {
    const hrefs = ADMIN_PAGES.map((p) => p.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    expect(hrefs).toContain("/");
  });
});

describe("devices", () => {
  it("rows carry the role, the last sighting and the state in words", () => {
    const [row] = deviceRows([device()], NOW);
    expect(row).toMatchObject({ roleLabel: "Handy", lastSeen: "vor 4 Minuten", status: "active" });
  });
  it("says never for a device that was not seen and marks locked ones", () => {
    const [row] = deviceRows([device({ lastSeen: null, locked: true, role: "desktop" })], NOW);
    expect(row).toMatchObject({ roleLabel: "Desktop-App", lastSeen: "Noch nie", status: "locked" });
  });
  it("sums up the count and the locked ones", () => {
    expect(deviceSummary([device(), device({ id: "d2", locked: true })])).toEqual([{ label: "Geräte", value: "2" }, { label: "davon gesperrt", value: "1" }]);
  });
});

describe("overview", () => {
  it("builds four stats; the data set is the database plus the documents", () => {
    expect(overviewStats(overview(), NOW)).toEqual([
      { label: "Geräte", value: "3", hint: "1 gesperrt" },
      { label: "Datenbestand", value: "1,3 GB" },
      { label: "Letztes Backup", value: "vor 6 Stunden", hint: "Automatisch" },
      { label: "Freier Speicher", value: "90 GB" },
    ]);
  });
  it("says so while the documents are still being measured, and when no backup exists", () => {
    const stats = overviewStats(overview({ storage: { database: 1, documents: null, backups: 0, free: GB }, lastBackup: null, devices: { phone: 0, desktop: 0, locked: 0 } }), NOW);
    expect(stats[0]).toEqual({ label: "Geräte", value: "0", hint: undefined });
    expect(stats[1].value).toBe("Wird berechnet");
    expect(stats[2]).toEqual({ label: "Letztes Backup", value: "Noch keins", hint: undefined });
  });
  it("words the backup schedule and the transport", () => {
    expect(autoBackupText({ enabled: false, intervalDays: 1 })).toBe("Aus");
    expect(autoBackupText({ enabled: true, intervalDays: 1 })).toBe("Täglich");
    expect(autoBackupText({ enabled: true, intervalDays: 7 })).toBe("Alle 7 Tage");
    expect(transportText({ transport: "tls", companion: false })).toBe("TLS, eigenes Zertifikat");
    expect(transportText({ transport: "proxy", companion: true })).toBe("Hinter einem Proxy, Begleitbetrieb");
    expect(lastBackupText(null, NOW)).toEqual({ value: "Noch keins" });
  });
  it("lists the server rows, with the fingerprint only for TLS and copy on address and fingerprint", () => {
    const rows = serverDetails(overview(), NOW);
    expect(rows.map((r) => r.label)).toEqual(["Version", "Läuft seit", "Adresse", "Fingerabdruck des Zertifikats", "Betrieb", "Automatisches Backup"]);
    expect(rows.filter((r) => r.copy).map((r) => r.label)).toEqual(["Adresse", "Fingerabdruck des Zertifikats"]);
    const proxied = serverDetails(overview({ fingerprint: null, transport: "proxy", addressOverridden: true }), NOW);
    expect(proxied.map((r) => r.label)).not.toContain("Fingerabdruck des Zertifikats");
    expect(proxied.find((r) => r.label === "Adresse")?.note).toBe("durch --public-url festgelegt");
  });
  it("lists the storage rows", () => {
    expect(storageDetails(overview()).map((r) => r.value)).toEqual(["256 MB", "1 GB", "2 GB", "90 GB"]);
    expect(storageDetails(overview({ storage: { database: 1024, documents: null, backups: 0, free: 0 } }))[1].value).toBe("Wird berechnet…");
  });
});

describe("eventActionLabel", () => {
  it("words the action codes", () => expect([eventActionLabel("login"), eventActionLabel("device-locked")]).toEqual(["Anmeldung", "Gerät gesperrt"]));
  it("words the actions of an update", () =>
    expect(["update-requested", "update-completed", "update-rolled-back", "update-failed"].map(eventActionLabel)).toEqual([
      "Update angefordert",
      "Update abgeschlossen",
      "Update zurückgerollt",
      "Update fehlgeschlagen",
    ]));
  // A server that was rolled back to an older version reads the events of the newer one.
  it.each(["update-paused", "constructor", "toString"])("words an action it does not know (%s) as such", (action) => expect(eventActionLabel(action)).toBe("Unbekanntes Ereignis"));
});

describe("eventDetailText of an update", () => {
  it("names the versions and, for a failure, the phase", () => {
    expect(eventDetailText({ action: "update-requested", detail: { from: "0.32.0", to: "0.33.0" } })).toBe("von 0.32.0 auf 0.33.0");
    expect(eventDetailText({ action: "update-failed", detail: { from: "0.32.0", to: "0.33.0", phase: "backup" } })).toBe("von 0.32.0 auf 0.33.0 · Phase backup");
  });
  it("reads an action it does not know as having no detail", () => expect(eventDetailText({ action: "update-paused" as never, detail: { from: "1" } })).toBe(""));
});

describe("eventDetailText", () => {
  it("is empty for an action that records nothing, and when a field is missing", () => {
    expect(eventDetailText({ action: "login", detail: {} })).toBe("");
    expect(eventDetailText({ action: "device-locked", detail: {} })).toBe("");
    expect(eventDetailText({ action: "sessions-revoked", detail: {} })).toBe("");
    expect(eventDetailText({ action: "login-failed", detail: {} })).toBe("");
  });
  it("counts the failed logins of an entry, and says nothing for a single one", () => {
    expect(eventDetailText({ action: "login-failed", detail: { count: 50 } })).toBe("50 Versuche");
    expect(eventDetailText({ action: "login-failed", detail: { count: 1 } })).toBe("");
  });
  it("names the time of the first failure of an entry with several", () => {
    expect(eventDetailText({ action: "login-failed", detail: { count: 3, since: "2026-12-08T09:05:00.000Z" } })).toBe("3 Versuche seit 10:05");
    expect(eventDetailText({ action: "login-failed", detail: { count: 1, since: "2026-12-08T09:05:00.000Z" } })).toBe("");
  });
  it("counts one session in the singular", () => expect(eventDetailText({ action: "sessions-revoked", detail: { count: 1 } })).toBe("1 Sitzung"));
  it("keeps a setting it has no word for", () => expect(eventDetailText({ action: "setup-changed", detail: { fields: "name, other" } })).toBe("Name, other"));
});

describe("loginProblem", () => {
  it("says a wrong password at the field", () => expect(loginProblem(new ApiError(401, "LOGIN_FAILED", "x"))).toBe("Das Passwort stimmt nicht."));
  it("names the wait after too many attempts", () => expect(loginProblem(new ApiError(429, "TOO_MANY_ATTEMPTS", "x", 120))).toBe("Zu viele Versuche. Versuche es in 2 Minuten noch einmal."));
  it("passes the server's text otherwise", () => {
    expect(loginProblem(new ApiError(500, "INTERNAL", "Kaputt."))).toBe("Kaputt.");
    expect(loginProblem(new Error("boom"))).toBe("boom");
  });
});

describe("settingsChange", () => {
  it("leaves the address out while the field still holds what the server has", () => {
    expect(settingsChange({ name: " Büro ", address: "https://10.0.0.5:8420 " }, "https://10.0.0.5:8420")).toEqual({ name: "Büro" });
  });
  it("sends the address once it differs", () => {
    expect(settingsChange({ name: "Büro", address: "https://neu.example" }, "https://10.0.0.5:8420")).toEqual({ name: "Büro", address: "https://neu.example" });
  });
});

describe("loginProblem for a browser that drops the session", () => {
  it("passes the explanation on as it is", () => expect(loginProblem(new Error(COOKIE_NOT_KEPT))).toBe(COOKIE_NOT_KEPT));
});

describe("updates", () => {
  const feed: UpdateFeed = {
    version: "0.32.0", image: "ghcr.io/jonax1337/zettel-server", digest: "sha256:" + "ab".repeat(32), composeRevision: 2, minSelfUpdateFrom: "0.32.0",
    notes: "https://github.com/jonax1337/zettel/releases/tag/v0.32.0", pubDate: "2026-12-09T12:00:00Z",
  };
  const status = (patch: Partial<UpdateStatus> = {}): UpdateStatus => ({
    installed: "0.31.0", check: true, channel: "stable", lastCheck: { at: "2026-12-08T11:00:00Z", ok: true }, latest: feed, available: true, ...patch,
  });

  it("has a page in the navigation", () => expect(ADMIN_PAGES).toContainEqual({ href: "/updates", label: "Updates" }));

  it("says when the last check was and whether it failed", () => {
    expect(lastCheckText(null, NOW)).toBe("Noch nicht geprüft");
    expect(lastCheckText({ at: "2026-12-08T11:00:00Z", ok: true }, NOW)).toBe("vor 1 Stunde");
    expect(lastCheckText({ at: "2026-12-08T11:00:00Z", ok: false, error: "x" }, NOW)).toBe("Fehlgeschlagen, vor 1 Stunde");
  });

  it("lists the installed and the newest version with the day it came out", () => {
    expect(updateRows(status(), NOW).map((r) => [r.label, r.value])).toEqual([["Installiert", "0.31.0"], ["Neueste Version", "0.32.0"], ["Zuletzt geprüft", "vor 1 Stunde"]]);
    expect(updateRows(status({ latest: null, lastCheck: null }), NOW).map((r) => r.label)).toEqual(["Installiert", "Zuletzt geprüft"]);
  });

  it("words the state of the server's version, and nothing before a first answer", () => {
    expect(updateNotice(status())).toEqual({ tone: "info", text: "Version 0.32.0 ist verfügbar, installiert ist 0.31.0." });
    expect(updateNotice(status({ available: false, installed: "0.32.0" }))).toEqual({ tone: "ok", text: "Dieser Server ist auf dem neuesten Stand." });
    expect(updateNotice(status({ latest: null, lastCheck: null, available: false }))).toBeNull();
    expect(updateNotice(status({ check: false, latest: null, lastCheck: null, available: false }))?.text).toMatch(/^Die Update-Suche ist aus/);
  });

  it("makes a link of the notes only when they are a page of this project's releases", () => {
    expect(releaseNotesLink("https://github.com/jonax1337/zettel/releases/tag/v0.32.0")).toBe("https://github.com/jonax1337/zettel/releases/tag/v0.32.0");
    for (const notes of ["https://github.com/jonax1337/zettel/releases/../../../other/repo/pull/1", "https://github.com/jonax1337/zettel/releases/tag/v1/..","https://evil.example/releases/tag/v1", "http://github.com/jonax1337/zettel/releases/tag/v1", "https://github.com/jonax1337/zettel/releases/tag/v1 <b>", "https://github.com/other/zettel/releases/tag/v1", "javascript:alert(1)", "Neu: vieles"]) {
      expect(releaseNotesLink(notes), notes).toBeNull();
    }
  });

  it("gives the steps of the manual update: the two lines of the .env, which pin the image the feed names, then Compose", () => {
    expect(updateCommands(feed).map((c) => c.command)).toEqual([
      "ZETTEL_VERSION=0.32.0",
      "ZETTEL_DIGEST=@sha256:" + "ab".repeat(32),
      "docker compose pull && docker compose up -d",
    ]);
  });

  it("words the changed settings of the search", () => {
    expect(eventDetailText({ action: "update-settings-changed", detail: { fields: "check,channel" } })).toBe("Suche, Kanal");
    expect(eventDetailText({ action: "update-settings-changed", detail: {} })).toBe("");
  });
});

describe("the self-update", () => {
  const run = (patch: Partial<UpdateRun> = {}): UpdateRun => ({
    runId: "a".repeat(32), phase: "switching", from: "0.31.0", to: "0.32.0", step: null, error: null, startedAt: "2026-12-09T11:50:00Z", updatedAt: "2026-12-09T11:52:00Z", ...patch,
  });
  const beat = { protocol: 1, composeRevision: 2, version: "0.31.0", at: "2026-12-09T11:59:00Z", alive: true, compatible: true };
  const summary = (patch: Partial<UpdateRunSummary> = {}): UpdateRunSummary => ({ enabled: true, agent: beat, run: null, rejected: null, needsConfirmation: false, updaterMissing: false, pending: null, ...patch });

  it.each([
    ["an updater that beats and fits", summary(), "ready"],
    ["an updater that beats and does not fit", summary({ agent: { ...beat, compatible: false } }), "outdated"],
    ["an updater that has been silent", summary({ agent: { ...beat, alive: false } }), "missing"],
    ["no updater", summary({ agent: null }), "missing"],
    ["a server without a data set of its own", summary({ enabled: false, agent: null }), "off"],
  ])("tells %s", (_what, answer, state) => expect(updaterState(answer)).toBe(state));

  it("says how to switch the updater on when there is none, why it is silent when it was there, and nothing for the others", () => {
    expect(updaterHint(summary({ agent: null }))).toMatch(/COMPOSE_PROFILES=selbst-update/);
    expect(updaterHint(summary({ agent: { ...beat, alive: false } }))).toMatch(/docker compose logs selbst-update/);
    expect(updaterHint(summary({ agent: { ...beat, compatible: false } }))).toMatch(/compose\.yml des Releases/);
    expect([updaterHint(summary()), updaterHint(summary({ enabled: false, agent: null }))]).toEqual([null, null]);
  });

  it("names every step of a run, and a step it does not know as such without calling it active", () => {
    expect(updatePhaseStatus("rolled-back")).toEqual({ label: "Zurückgerollt", variant: "open" });
    expect(updatePhaseStatus("done").variant).toBe("paid");
    expect(updatePhaseStatus("failed").variant).toBe("late");
    expect(updatePhaseStatus("paused")).toEqual({ label: "Unbekannter Schritt", variant: "draft" });
    expect(updatePhaseStatus("toString").label).toBe("Unbekannter Schritt");
    expect(["requested", "pulled", "draining", "switching", "verifying", "rolling-back"].every((phase) => isUpdateActive({ phase } as UpdateRun))).toBe(true);
    expect(["done", "rolled-back", "failed", "aborted", "paused"].some((phase) => isUpdateActive({ phase } as UpdateRun))).toBe(false);
    expect(isUpdateActive(null)).toBe(false);
  });

  it.each([
    ["switching", "info", "Update auf 0.32.0 läuft"],
    ["done", "ok", "Update auf 0.32.0 abgeschlossen"],
    ["rolled-back", "warning", "Update auf 0.32.0 zurückgerollt"],
    ["rolling-back", "warning", "Update auf 0.32.0 wird zurückgerollt"],
    ["failed", "bad", "Update auf 0.32.0 fehlgeschlagen"],
    ["aborted", "info", "Update auf 0.32.0 abgebrochen"],
  ] as const)("words a run in %s", (phase, tone, title) => expect(updateRunNotice(run({ phase }))).toMatchObject({ tone, title }));

  it("says that the data are as before a rolled-back update, and that a failed one locks the next", () => {
    expect(updateRunNotice(run({ phase: "rolled-back" })).text).toMatch(/läuft wieder auf 0\.31\.0, Daten und Einstellungen sind so wie vor dem Update/);
    expect(updateRunNotice(run({ phase: "failed" })).text).toMatch(/kein weiteres Update, bis du diesen Fehler bestätigst/);
  });

  it("says the server does not answer while it restarts, only for a run that is going on", () => {
    expect(updateRunNotice(run(), true).text).toMatch(/antwortet gerade nicht/);
    expect(updateRunNotice(run(), false).text).not.toMatch(/antwortet gerade nicht/);
    expect(updateRunNotice(run({ phase: "done" }), true).text).not.toMatch(/antwortet/);
  });

  it("lists the run with its versions and start, and the updater's own text only when it has one", () => {
    expect(updateRunRows(run()).map((r) => r.label)).toEqual(["Version", "Gestartet"]);
    expect(updateRunRows(run({ phase: "rolled-back", error: "unhealthy" })).at(-1)).toEqual({ label: "Meldung des Updaters", value: "unhealthy" });
  });

  it("puts a running update in the banner of the overview before an available one, and nothing for a finished one", () => {
    const update = { available: true, version: "0.33.0" };
    expect(overviewUpdateNotice(update, run({ phase: "draining" }), "0.31.0")).toBe("Update auf 0.32.0 läuft: Server wird gesichert.");
    expect(overviewUpdateNotice(update, run({ phase: "done" }), "0.31.0")).toBe("Version 0.33.0 ist verfügbar, installiert ist 0.31.0.");
    expect(overviewUpdateNotice(update, null, "0.31.0")).toBe("Version 0.33.0 ist verfügbar, installiert ist 0.31.0.");
    expect(overviewUpdateNotice(null, run({ phase: "failed" }), "0.31.0")).toBeNull();
  });

  it("names the updater that went away in the middle of a run, with the command that brings it back and the warning not to switch the profile off", () => {
    expect(UPDATER_MISSING_NOTICE.title).toBe("Updater fehlt, Lauf unvollständig");
    expect(UPDATER_MISSING_NOTICE.command).toBe("docker compose up -d selbst-update");
    expect(UPDATER_MISSING_NOTICE.text).toMatch(/Journal.*zu Ende oder zurück/);
    expect(UPDATER_MISSING_NOTICE.text).toMatch(/nicht ab, solange ein Lauf aktiv ist/);
  });

  it("gives the reason of a refusal until a later run has started", () => {
    const rejected = { runId: "d".repeat(32), reason: "Im Projektordner liegt compose.override.yml.", at: "2026-12-09T12:00:00Z" };
    expect(rejectionNotice({ run: null, rejected })).toBe("Der Updater hat das letzte Update abgelehnt: Im Projektordner liegt compose.override.yml.");
    expect(rejectionNotice({ run: run({ startedAt: "2026-12-09T11:00:00Z" }), rejected })).not.toBeNull();
    expect(rejectionNotice({ run: run({ startedAt: "2026-12-09T12:05:00Z" }), rejected })).toBeNull();
    expect(rejectionNotice({ run: null, rejected: null })).toBeNull();
  });

  it("spreads the looks at the run out while nothing new comes, to a ceiling", () => {
    expect([0, 1, 2, 3].map(pollDelay)).toEqual([UPDATE_POLL_MS, 2 * UPDATE_POLL_MS, 4 * UPDATE_POLL_MS, 8 * UPDATE_POLL_MS]);
    expect(pollDelay(4)).toBe(UPDATE_POLL_MAX_MS);
    expect(pollDelay(50)).toBe(UPDATE_POLL_MAX_MS);
  });

  it("counts a run that ended with done a moment ago as news, with room for the two clocks", () => {
    const now = Date.parse("2026-12-09T12:00:00Z");
    const done = (updatedAt: string) => run({ phase: "done", updatedAt });
    expect(isRecentSuccess(done("2026-12-09T11:55:00Z"), now)).toBe(true);
    expect(isRecentSuccess(done(new Date(now - RECENT_RUN_MS).toISOString()), now)).toBe(false);
    expect(isRecentSuccess(done("2026-12-09T12:05:00Z"), now)).toBe(true);
    expect(isRecentSuccess(run({ phase: "rolled-back", updatedAt: "2026-12-09T11:59:00Z" }), now)).toBe(false);
    expect(isRecentSuccess(null, now)).toBe(false);
  });

  it("tells a login that the server restarted for an update, and that the page says how it went", () => {
    expect(UPDATE_RESTART_NOTICE).toMatch(/für ein Update neu gestartet/);
    expect(UPDATE_RESTART_NOTICE).toMatch(/Seite Updates/);
  });

  describe("the run the page asked for", () => {
    const tracked = { runId: "b".repeat(32), requestedAt: Date.parse("2026-12-09T12:00:00Z") };
    const at = (seconds: number) => tracked.requestedAt + seconds * 1000;
    const before = run({ phase: "done", runId: "c".repeat(32) });

    it("is not the run before it: an earlier success does not read as this run's", () => {
      expect(runProgress({ run: before, rejected: null }, tracked, at(5))).toBe("waiting");
      expect(runProgress({ run: null, rejected: null }, tracked, at(5))).toBe("waiting");
    });

    it("runs while the updater has it in a step, and is over in any other", () => {
      expect(runProgress({ run: run({ runId: tracked.runId, phase: "pulled" }), rejected: null }, tracked, at(5))).toBe("running");
      for (const phase of ["done", "rolled-back", "failed", "aborted"] as const) {
        expect(runProgress({ run: run({ runId: tracked.runId, phase }), rejected: null }, tracked, at(60)), phase).toBe("finished");
      }
    });

    it("is refused when the updater refused this request, whatever the two clocks say", () => {
      const refusal = (runId: string, at: string) => ({ runId, reason: "Version zu alt", at });
      expect(runProgress({ run: before, rejected: refusal(tracked.runId, "2026-12-09T12:00:03Z") }, tracked, at(5))).toBe("rejected");
      // The server's clock behind the browser's: the refusal still is this request's.
      expect(runProgress({ run: before, rejected: refusal(tracked.runId, "2026-12-09T11:40:00Z") }, tracked, at(5))).toBe("rejected");
    });

    it("is not refused by a refusal of an earlier request, even when the server's clock runs ahead of the browser's", () => {
      const earlier = { runId: "e".repeat(32), reason: "alt", at: "2026-12-09T12:30:00Z" };
      expect(runProgress({ run: before, rejected: earlier }, tracked, at(5))).toBe("waiting");
      expect(runProgress({ run: before, rejected: earlier }, tracked, tracked.requestedAt + PICKUP_TIMEOUT_MS + 1)).toBe("lost");
    });

    it("is lost when the updater has not taken it up in time", () => {
      expect(runProgress({ run: before, rejected: null }, tracked, tracked.requestedAt + PICKUP_TIMEOUT_MS)).toBe("waiting");
      expect(runProgress({ run: before, rejected: null }, tracked, tracked.requestedAt + PICKUP_TIMEOUT_MS + 1)).toBe("lost");
    });
  });
});
