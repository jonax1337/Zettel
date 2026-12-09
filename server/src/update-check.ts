import { compareVersions, SEMVER } from "../../.github/scripts/version-order.mjs";
import { readStateFile, StateFileReadError } from "./admin-web/state-file";
import { writeJsonAtomic } from "./atomic-file";
import type { Log } from "./log";
import { verifyMinisign } from "./minisign";
import { error, HttpError } from "./reply";
import type { FeedSource, SignedFeed } from "./update-feed-source";
import { UPDATER_PUBLIC_KEY } from "./updater-key";

/**
 * The notice of newer server releases (docs/server-updates.md, 2). The server asks GitHub for the signed feed of the
 * release channel (server.json and its minisign signature), only when the owner switched that on: the default is off, and
 * so is everything that is not clearly on (a file that is missing, broken or unreadable).
 */

export const UPDATES_FILE = "updates.json";
const FILE_VERSION = 1;

export type UpdateChannel = "stable" | "beta";
const isChannel = (value: unknown): value is UpdateChannel => value === "stable" || value === "beta";

const FEED_FILE = "server.json";
const FEED_URLS: Record<UpdateChannel, string> = {
  stable: "https://github.com/jonax1337/zettel/releases/latest/download/server.json",
  beta: "https://github.com/jonax1337/zettel/releases/download/beta-feed/server.json",
};
/** GitHub's release downloads redirect to these, nowhere else (exact names, https only). */
const FEED_HOSTS: ReadonlySet<string> = new Set(["github.com", "objects.githubusercontent.com", "release-assets.githubusercontent.com"]);
/** The only thing that says who asks: no version, no query, no cookie. */
const USER_AGENT = "zettel-server";
const MAX_REDIRECTS = 3;
const MAX_BODY_BYTES = 16 * 1024;
const FETCH_TIMEOUT_MS = 10_000;

const HOUR_MS = 3_600_000;
export const FIRST_CHECK_DELAY_MS = 120_000;
/** A check that is younger than this at the start is not repeated 2 minutes later. */
const FIRST_CHECK_STALE_MS = 20 * HOUR_MS;
export const CHECK_INTERVAL_MS = 24 * HOUR_MS;
const MANUAL_CHECK_GAP_MS = 60_000;

/** What `server-feed.mjs build` writes (and a test pins), as the server reads it. */
export type UpdateFeed = {
  version: string;
  image: string;
  digest: string;
  composeRevision: number;
  minSelfUpdateFrom: string;
  notes: string;
  pubDate: string;
};

export type LastCheck = { at: string; ok: boolean; error?: string };

export type UpdateStatus = {
  installed: string;
  check: boolean;
  /** The channel in effect: the stored one, else the one the installed version belongs to. */
  channel: UpdateChannel;
  lastCheck: LastCheck | null;
  latest: UpdateFeed | null;
  /** The latest feed names a version newer than the installed one. */
  available: boolean;
};

type StoredState = { check: boolean; channel: UpdateChannel | null; lastCheck: LastCheck | null; latest: UpdateFeed | null };
const OFF: StoredState = { check: false, channel: null, lastCheck: null, latest: null };

const IMAGE = /^[a-z0-9]+(?:[.-][a-z0-9]+)*(?::\d{1,5})?(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)+$/;
const DIGEST = /^sha256:[0-9a-f]{64}$/;
const MAX_NOTES_LENGTH = 2000;
const MAX_ERROR_LENGTH = 300;
const NOTES_CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/;

const isRecord = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const isVersion = (value: unknown): value is string => typeof value === "string" && SEMVER.test(value);

/** The feed with every field checked, or what is wrong with it. Fields it does not know are dropped. */
export function validateFeed(value: unknown): UpdateFeed | string {
  if (!isRecord(value)) return "Der Feed ist kein JSON-Objekt.";
  const { version, image, digest, composeRevision, minSelfUpdateFrom, notes, pubDate } = value;
  if (!isVersion(version)) return "Der Feed nennt keine gültige Version.";
  if (typeof image !== "string" || !IMAGE.test(image)) return "Der Feed nennt kein gültiges Image.";
  if (typeof digest !== "string" || !DIGEST.test(digest)) return "Der Feed nennt keinen gültigen Digest.";
  if (typeof composeRevision !== "number" || !Number.isInteger(composeRevision) || composeRevision < 1) return "Der Feed nennt keine gültige Compose-Revision.";
  if (!isVersion(minSelfUpdateFrom)) return "Der Feed nennt keine gültige Mindestversion.";
  if (typeof notes !== "string" || notes.length > MAX_NOTES_LENGTH || NOTES_CONTROL.test(notes)) return "Die Hinweise des Feeds sind ungültig.";
  if (typeof pubDate !== "string" || Number.isNaN(Date.parse(pubDate)) || new Date(pubDate).toISOString() !== pubDate) return "Der Feed nennt kein gültiges Veröffentlichungsdatum.";
  return { version, image, digest, composeRevision, minSelfUpdateFrom, notes, pubDate };
}

function validLastCheck(value: unknown): LastCheck | null {
  if (!isRecord(value) || typeof value.at !== "string" || Number.isNaN(Date.parse(value.at)) || typeof value.ok !== "boolean") return null;
  if (value.error !== undefined && (typeof value.error !== "string" || value.error.length > MAX_ERROR_LENGTH)) return null;
  return { at: value.at, ok: value.ok, ...(value.error === undefined ? {} : { error: value.error }) };
}

/**
 * `state/updates.json`. Anything but a readable file of this version means "off", and the log says why: a mistake here
 * must never switch outbound requests on. Single fields that are wrong are dropped, the switch stays what the file says.
 */
function readState(path: string, log: Log): StoredState {
  let text: string | null;
  try {
    text = readStateFile(path);
  } catch (e) {
    if (!(e instanceof StateFileReadError)) throw e;
    log(`Update-Suche bleibt aus: ${e.message}`);
    return OFF;
  }
  if (text === null) return OFF;
  let file: unknown;
  try {
    file = JSON.parse(text);
  } catch {
    log(`Update-Suche bleibt aus: ${path} ist keine gültige JSON-Datei. Zum Zurücksetzen die Datei löschen.`);
    return OFF;
  }
  if (!isRecord(file) || file.version !== FILE_VERSION) {
    log(`Update-Suche bleibt aus: ${path} hat ein unbekanntes Format. Zum Zurücksetzen die Datei löschen.`);
    return OFF;
  }
  const check = file.check === true;
  // What was found belongs to the switch: a file that says "off" shows nothing of an earlier search.
  const latest = check && file.latest !== null && file.latest !== undefined ? validateFeed(file.latest) : null;
  return {
    check,
    channel: isChannel(file.channel) ? file.channel : null,
    lastCheck: check ? validLastCheck(file.lastCheck) : null,
    latest: typeof latest === "string" ? null : latest,
  };
}

/** A pre-release such as 0.32.0-rc.1, as `isPrerelease` of the app's updater sees it (that file imports Tauri and cannot come here). */
const isPrerelease = (version: string) => version.includes("-");

const badRequest = (message: string) => new HttpError(error(400, "BAD_REQUEST", message));

export type UpdateSettingsChange = { check?: boolean; channel?: UpdateChannel };

/** The change a PUT asks for: the switch, the channel or both; left out stays as it is. */
export function parseUpdateSettings(body: Record<string, unknown>): UpdateSettingsChange {
  const change: UpdateSettingsChange = {};
  if (body.check !== undefined) {
    if (typeof body.check !== "boolean") throw badRequest("check muss true oder false sein.");
    change.check = body.check;
  }
  if (body.channel !== undefined) {
    if (!isChannel(body.channel)) throw badRequest('channel muss "stable" oder "beta" sein.');
    change.channel = body.channel;
  }
  if (Object.keys(change).length === 0) throw badRequest("check oder channel fehlt.");
  return change;
}

/** What goes wrong with a check, in words for the page; anything else is a bug and is logged, not shown. */
class UpdateCheckError extends Error {}

const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);

/** The place a redirect leads to, when it is still GitHub: https, an exact host, the default port, no credentials. */
function githubUrl(location: string | null, base: string): string {
  let url: URL;
  try {
    url = new URL(location ?? "", base);
  } catch {
    throw new UpdateCheckError("GitHub hat auf eine ungültige Adresse umgeleitet.");
  }
  if (url.protocol !== "https:" || !FEED_HOSTS.has(url.hostname) || url.port !== "" || url.username !== "" || url.password !== "") {
    throw new UpdateCheckError("GitHub hat auf einen anderen Server umgeleitet; die Suche bricht ab.");
  }
  return url.href;
}

function connectionProblem(e: unknown): string {
  const code = (e as { cause?: { code?: unknown } })?.cause?.code;
  return typeof code === "string" && /^[A-Z0-9_]{3,30}$/.test(code) ? `Keine Verbindung zu GitHub (${code}).` : "Keine Verbindung zu GitHub.";
}

/** The body of the response, at most `MAX_BODY_BYTES`: counted while it is read, whatever the headers claim. */
async function readLimited(response: Response): Promise<Buffer> {
  const reader = response.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > MAX_BODY_BYTES) throw new UpdateCheckError("Die Antwort von GitHub ist größer als 16 KB.");
      chunks.push(value);
    }
  } catch (e) {
    await reader.cancel().catch(() => undefined);
    throw e;
  }
  return Buffer.concat(chunks);
}

export type UpdateCheckOptions = {
  /** The network; the tests give a fake. */
  fetch?: typeof fetch;
  /** The key the feed is signed with; the tests give their own. */
  publicKey?: string;
  /** Whether `serve` runs the checks on a schedule; left out, only a check that is asked for runs. */
  schedule?: boolean;
};

type Deps = Pick<UpdateCheckOptions, "fetch" | "publicKey"> & {
  version: string;
  now?: () => number;
  log: Log;
  /** True while an update holds `state/`: a rollback replaces it, so a check neither starts nor writes its result then. */
  paused?: () => boolean;
};

export type UpdateSchedule = { stop(): Promise<void> };

export class UpdateChecker implements FeedSource {
  private running: Promise<void> | null = null;
  /** The two files of `state.latest` exactly as fetched and verified, which an install hands to the updater; memory only, new with the next check after a start. */
  private verifiedFeed: SignedFeed | null = null;
  /** Set while `schedule()` runs: arms the first check after the search was switched on. */
  private armFirstCheck: (() => void) | null = null;
  private lastManualAt = Number.NEGATIVE_INFINITY;
  private readonly fetchFeed: typeof fetch;
  private readonly publicKey: string;
  private readonly now: () => number;

  private constructor(
    private readonly path: string,
    private state: StoredState,
    private readonly deps: Deps,
  ) {
    this.fetchFeed = deps.fetch ?? ((...args) => fetch(...args));
    this.publicKey = deps.publicKey ?? UPDATER_PUBLIC_KEY;
    this.now = deps.now ?? Date.now;
  }

  static open(path: string, deps: Deps): UpdateChecker {
    const checker = new UpdateChecker(path, readState(path, deps.log), deps);
    deps.log(
      checker.state.check
        ? `Update-Suche: an (Kanal ${checker.channel()}); der Server fragt github.com einmal am Tag nach der neuesten Version.`
        : "Update-Suche: aus; der Server fragt nirgends nach neuen Versionen.",
    );
    return checker;
  }

  private channel(state = this.state): UpdateChannel {
    return state.channel ?? (isPrerelease(this.deps.version) ? "beta" : "stable");
  }

  status(): UpdateStatus {
    const { check, lastCheck, latest } = this.state;
    const available = check && latest !== null && isVersion(this.deps.version) && compareVersions(latest.version, this.deps.version) > 0;
    return { installed: this.deps.version, check, channel: this.channel(), lastCheck, latest, available };
  }

  /**
   * Applies the settings. What was found belongs to the switch and the channel it was found under: switching off or
   * changing the channel drops it, so nothing is shown that the owner did not ask for.
   */
  configure(change: UpdateSettingsChange): void {
    const next: StoredState = { ...this.state, ...(change.check === undefined ? {} : { check: change.check }), ...(change.channel === undefined ? {} : { channel: change.channel }) };
    const dropsFound = !next.check || this.channel(next) !== this.channel();
    if (dropsFound) Object.assign(next, { lastCheck: null, latest: null });
    // The file first: when it cannot be written, the memory does not claim a setting the file lacks.
    this.write(next);
    const switchedOn = next.check && !this.state.check;
    this.state = next;
    if (dropsFound) this.verifiedFeed = null;
    if (switchedOn) this.armFirstCheck?.();
    this.deps.log(next.check ? `Update-Suche eingeschaltet (Kanal ${this.channel()}).` : "Update-Suche ausgeschaltet.");
  }

  unavailableReason(): string {
    if (!this.state.check) {
      return "Die Suche nach neuen Versionen ist aus, deshalb hat der Server keinen Update-Feed. Schalte unter Updates die Suche nach neuen Versionen ein (dann holt und prüft er den Feed bei GitHub) oder gib dem Befehl mit --feed einen signierten Feed mit.";
    }
    const { lastCheck } = this.state;
    const problem = lastCheck?.ok === false && lastCheck.error ? ` Letzter Fehler: ${lastCheck.error}` : "";
    return `Die Suche ist an, aber der Server hat keinen geprüften Update-Feed: Er ließ sich nicht holen oder nicht prüfen.${problem} Versuche es unter Updates mit „Jetzt prüfen“ noch einmal oder gib dem Befehl mit --feed einen signierten Feed mit.`;
  }

  /** A check the owner asked for: only while the search is on, and at most once a minute. */
  async checkNow(): Promise<UpdateStatus> {
    if (!this.state.check) throw new HttpError(error(409, "UPDATE_CHECK_OFF", "Die Update-Suche ist ausgeschaltet. Schalte sie ein, dann prüft der Server bei GitHub."));
    const wait = Math.ceil((this.lastManualAt + MANUAL_CHECK_GAP_MS - this.now()) / 1000);
    if (wait > 0) {
      throw new HttpError(error(429, "TOO_MANY_REQUESTS", `Die Prüfung läuft höchstens einmal pro Minute. Versuche es in ${wait} Sekunden noch einmal.`, { "retry-after": String(wait) }));
    }
    this.lastManualAt = this.now();
    await this.run();
    return this.status();
  }

  /**
   * The signed feed of the latest release for an install: the bytes the check verified, never a re-serialized object, so the updater
   * verifies the very file the signature was made for. Null while the search is off or finds nothing; asks GitHub once when the server
   * has only the notice from before its start.
   */
  async latest(): Promise<SignedFeed | null> {
    if (!this.state.check) return null;
    if (this.verifiedFeed === null) await this.run();
    return this.verifiedFeed;
  }

  /**
   * The first check 2 minutes after the start and after the search is switched on (if the last one is not recent), then one
   * every 24 hours; each one asks the settings again.
   */
  schedule(): UpdateSchedule {
    let tail: Promise<void> = Promise.resolve();
    const tick = () => {
      tail = tail.then(() => this.scheduledCheck());
    };
    let first: ReturnType<typeof setTimeout>;
    const armFirst = () => {
      clearTimeout(first);
      first = setTimeout(() => {
        if (this.lastCheckAgeMs() >= FIRST_CHECK_STALE_MS) tick();
      }, FIRST_CHECK_DELAY_MS);
      first.unref();
    };
    const every = setInterval(tick, CHECK_INTERVAL_MS);
    every.unref();
    armFirst();
    this.armFirstCheck = armFirst;
    return {
      stop: async () => {
        this.armFirstCheck = null;
        clearTimeout(first);
        clearInterval(every);
        await tail;
      },
    };
  }

  private lastCheckAgeMs(): number {
    const at = this.state.lastCheck === null ? Number.NaN : Date.parse(this.state.lastCheck.at);
    return Number.isNaN(at) ? Number.POSITIVE_INFINITY : this.now() - at;
  }

  private async scheduledCheck(): Promise<void> {
    if (!this.state.check || this.deps.paused?.()) return;
    await this.run();
  }

  /** One check at a time: a second caller waits for the one that runs. Never rejects; the outcome is in the state. */
  private run(): Promise<void> {
    this.running ??= this.check().finally(() => (this.running = null));
    return this.running;
  }

  private async check(): Promise<void> {
    const channel = this.channel();
    let outcome: Pick<StoredState, "lastCheck" | "latest">;
    let signed: SignedFeed | null = null;
    const at = new Date(this.now()).toISOString();
    try {
      const found = await this.download(channel);
      const { latest } = found;
      signed = found.signed;
      outcome = { lastCheck: { at, ok: true }, latest };
      this.deps.log(`Update-Suche: neueste Version ist ${latest.version} (installiert ${this.deps.version}).`);
    } catch (e) {
      const problem = e instanceof UpdateCheckError ? e.message : "Die Prüfung ist an einem unerwarteten Fehler gescheitert.";
      this.deps.log(`Update-Suche fehlgeschlagen: ${e instanceof UpdateCheckError ? problem : (e instanceof Error ? (e.stack ?? e.message) : String(e))}`);
      // The last result stays: a server that is offline for a day still knows what it found before.
      outcome = { lastCheck: { at, ok: false, error: problem.slice(0, MAX_ERROR_LENGTH) }, latest: this.state.latest };
    }
    // The owner changed the channel or switched off while GitHub was asked: what came back is not theirs to see any more.
    if (!this.state.check || this.channel() !== channel) return;
    // An update began while GitHub was asked: `state/` is its to keep, and a rollback would put the old file back.
    if (this.deps.paused?.()) return;
    const next = { ...this.state, ...outcome };
    this.state = next;
    // A failed check leaves the feed as it is now, not as it was when the check began: a switch in between may have dropped it.
    if (signed !== null) this.verifiedFeed = signed;
    try {
      this.write(next);
    } catch (e) {
      this.deps.log(`Update-Suche: ${this.path} ließ sich nicht schreiben: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  private write(state: StoredState): void {
    writeJsonAtomic(this.path, { version: FILE_VERSION, ...state });
  }

  /** Both files, within one deadline for everything including redirects and reading, then the signature, then the fields. */
  private async download(channel: UpdateChannel): Promise<{ latest: UpdateFeed; signed: SignedFeed }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    try {
      const url = FEED_URLS[channel];
      const feed = await this.get(url, controller.signal);
      const signature = await this.get(`${url}.sig`, controller.signal);
      return { latest: this.verified(feed, signature, channel), signed: { json: feed, signature: signature.toString("utf8") } };
    } catch (e) {
      if (controller.signal.aborted) throw new UpdateCheckError("GitHub hat nicht innerhalb von 10 Sekunden geantwortet.");
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  private async get(start: string, signal: AbortSignal): Promise<Buffer> {
    let url = githubUrl(start, start);
    for (let redirects = 0; ; redirects++) {
      let response: Response;
      try {
        // Nothing but the agent: no cookies, no credentials, no referrer of its own.
        response = await this.fetchFeed(url, { redirect: "manual", headers: { "user-agent": USER_AGENT }, signal });
      } catch (e) {
        throw new UpdateCheckError(connectionProblem(e));
      }
      if (REDIRECT_STATUS.has(response.status)) {
        await response.body?.cancel().catch(() => undefined);
        if (redirects === MAX_REDIRECTS) throw new UpdateCheckError("GitHub leitet zu oft um.");
        url = githubUrl(response.headers.get("location"), url);
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw new UpdateCheckError(`GitHub antwortete mit HTTP ${response.status}.`);
      }
      try {
        return await readLimited(response);
      } catch (e) {
        throw e instanceof UpdateCheckError ? e : new UpdateCheckError("Die Verbindung zu GitHub brach beim Lesen ab.");
      }
    }
  }

  private verified(feedBytes: Buffer, signature: Buffer, channel: UpdateChannel): UpdateFeed {
    let parsed: unknown;
    try {
      parsed = JSON.parse(feedBytes.toString("utf8"));
    } catch {
      throw new UpdateCheckError("Der Feed ist kein gültiges JSON.");
    }
    // Only to know which version the signature has to be bound to; nothing of it is used before the signature holds.
    const claimed = isRecord(parsed) ? parsed.version : undefined;
    if (!isVersion(claimed)) throw new UpdateCheckError("Der Feed nennt keine gültige Version.");
    const result = verifyMinisign({ publicKey: this.publicKey, signature: signature.toString("utf8"), message: feedBytes, expectFile: FEED_FILE, expectVersion: claimed });
    if (!result.ok) throw new UpdateCheckError(`Die Signatur des Feeds ist ungültig: ${result.reason}`);
    const feed = validateFeed(parsed);
    if (typeof feed === "string") throw new UpdateCheckError(feed);
    if (channel === "stable" && isPrerelease(feed.version)) throw new UpdateCheckError("Der stabile Feed nennt eine Vorabversion; sie wird nicht angeboten.");
    return feed;
  }
}
