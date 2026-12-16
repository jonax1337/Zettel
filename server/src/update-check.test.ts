import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "./reply";
import { parsePublicKey } from "./minisign";
import { BETA, comment, DIGEST, feedBytes, feedObject, github, published, release, signer, STABLE, type Files } from "./testing/update-feed";
import { testSigner } from "./testing/minisign-signer";
import { CHECK_INTERVAL_MS, FIRST_CHECK_DELAY_MS, parseUpdateSettings, UpdateChecker, UPDATES_FILE, validateFeed, type UpdateCheckOptions } from "./update-check";
import { UPDATER_PUBLIC_KEY } from "./updater-key";

const T0 = Date.UTC(2026, 11, 9, 12);
const HOUR = 3_600_000;

const hangs: typeof fetch = (_input, init) =>
  new Promise((_resolve, reject) => init!.signal!.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));

let dir: string;
let path: string;
let logged: string[];
let clock: number;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "zettel-update-check-"));
  path = join(dir, UPDATES_FILE);
  logged = [];
  clock = T0;
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

function open(options: Pick<UpdateCheckOptions, "fetch"> & { version?: string; stored?: object; paused?: () => boolean } = {}) {
  if (options.stored) writeFileSync(path, JSON.stringify({ version: 1, ...options.stored }));
  return UpdateChecker.open(path, { version: options.version ?? "0.31.0", log: (line) => logged.push(line), now: () => clock, fetch: options.fetch, publicKey: signer.publicKey, paused: options.paused });
}
const enabled = (patch: object = {}) => ({ check: true, ...patch });
const stored = () => JSON.parse(readFileSync(path, "utf8"));
const refusal = async (promise: Promise<unknown>) => {
  const e = await promise.then(
    () => null,
    (error: unknown) => error,
  );
  expect(e).toBeInstanceOf(HttpError);
  return (e as HttpError).reply;
};

describe("the key", () => {
  it("is the key of the app's updater, which the server has embedded", () => {
    const config = JSON.parse(readFileSync(join(import.meta.dirname, "..", "..", "src-tauri", "tauri.conf.json"), "utf8"));

    expect(UPDATER_PUBLIC_KEY).toBe(config.plugins.updater.pubkey);
    expect(() => parsePublicKey(UPDATER_PUBLIC_KEY)).not.toThrow();
  });
});

describe("a server that was never asked to search", () => {
  it("is off, says so and never asks GitHub", async () => {
    const network = github({});
    const checker = open({ fetch: network.fetch });

    expect(checker.status()).toEqual({ installed: "0.31.0", check: false, channel: "stable", lastCheck: null, latest: null, available: false });
    expect((await refusal(checker.checkNow())).status).toBe(409);
    expect(network.calls).toEqual([]);
    expect(logged).toContain("Update-Suche: aus; der Server fragt nirgends nach neuen Versionen.");
  });

  it.each([
    ["a broken file", () => writeFileSync(path, "{ kaputt")],
    ["a file of another version", () => writeFileSync(path, JSON.stringify({ version: 2, check: true }))],
    ["a file that is no object", () => writeFileSync(path, "[true]")],
    ["a file that cannot be read", () => mkdirSync(path)],
  ])("stays off with %s, and the log says why", async (_what, lay) => {
    lay();
    const network = github({});
    const checker = open({ fetch: network.fetch });

    expect(checker.status().check).toBe(false);
    expect(logged.some((line) => line.startsWith("Update-Suche bleibt aus:"))).toBe(true);
    await checker.checkNow().catch(() => undefined);
    expect(network.calls).toEqual([]);
  });

  it("takes only the boolean true as on", () => {
    expect(open({ stored: { check: "true" } }).status().check).toBe(false);
    expect(open({ stored: { check: 1 } }).status().check).toBe(false);
    expect(open({ stored: { check: true } }).status().check).toBe(true);
  });

  it("shows nothing of an earlier search when the file says off", () => {
    const checker = open({ stored: { check: false, latest: feedObject("0.32.0"), lastCheck: { at: "2026-12-09T10:00:00.000Z", ok: true } } });

    expect(checker.status()).toMatchObject({ check: false, latest: null, lastCheck: null, available: false });
  });

  it("drops a cached feed that is not valid and keeps the switch", () => {
    const checker = open({ stored: enabled({ latest: feedObject("0.32.0", { digest: "sha256:zz" }), lastCheck: { at: "2026-12-09T10:00:00.000Z", ok: true } }) });

    expect(checker.status()).toMatchObject({ check: true, latest: null, lastCheck: { ok: true } });
  });
});

describe("the channel", () => {
  it("follows the installed version unless one is stored", () => {
    expect(open({ version: "0.31.0" }).status().channel).toBe("stable");
    expect(open({ version: "0.32.0-rc.1" }).status().channel).toBe("beta");
    expect(open({ version: "0.32.0-rc.1", stored: { channel: "stable" } }).status().channel).toBe("stable");
    expect(open({ version: "0.31.0", stored: { channel: "beta" } }).status().channel).toBe("beta");
    expect(open({ version: "0.31.0", stored: { channel: "nightly" } }).status().channel).toBe("stable");
  });

  it("asks the feed of its channel, the file and its signature", async () => {
    const stable = github({ ...published(STABLE, release("0.32.0")) });
    await open({ stored: enabled(), fetch: stable.fetch }).checkNow();
    const beta = github({ ...published(BETA, release("0.32.0-rc.1")) });
    await open({ stored: enabled({ channel: "beta" }), fetch: beta.fetch }).checkNow();

    expect(stable.calls.map((call) => call.url)).toEqual([STABLE, `${STABLE}.sig`]);
    expect(beta.calls.map((call) => call.url)).toEqual([BETA, `${BETA}.sig`]);
  });

  it("drops what was found when the channel changes, and when the search is switched off", async () => {
    const network = github(published(STABLE, release("0.32.0")));
    const checker = open({ stored: enabled(), fetch: network.fetch });
    await checker.checkNow();
    expect(checker.status().latest?.version).toBe("0.32.0");

    checker.configure({ channel: "stable" });
    expect(checker.status().latest?.version).toBe("0.32.0");
    checker.configure({ channel: "beta" });
    expect(checker.status()).toMatchObject({ channel: "beta", latest: null, lastCheck: null });

    open({ stored: enabled({ latest: feedObject("0.32.0") })}).configure({ check: false });
    expect(stored()).toMatchObject({ check: false, latest: null, lastCheck: null });
  });
});

describe("a check that finds", () => {
  it.each([
    ["a newer release", "0.31.0", "0.32.0", true],
    ["a newer patch release", "0.31.0", "0.31.1", true],
    ["the release that is installed", "0.32.0", "0.32.0", false],
    ["an older release", "0.33.0", "0.32.0", false],
    ["the final release of an installed release candidate", "0.32.0-rc.2", "0.32.0", true],
  ])("%s", async (_what, installed, found, available) => {
    const network = github(published(STABLE, release(found)));
    const checker = open({ version: installed, stored: enabled({ channel: "stable" }), fetch: network.fetch });

    const status = await checker.checkNow();

    expect(status).toMatchObject({ installed, available, latest: { version: found }, lastCheck: { at: new Date(T0).toISOString(), ok: true } });
  });

  it.each([
    ["a newer candidate for an installed candidate", "0.32.0-rc.1", "0.32.0-rc.2", true],
    ["an older candidate for an installed release", "0.32.0", "0.32.0-rc.2", false],
    ["a release for an installed candidate", "0.32.0-rc.1", "0.32.0", true],
  ])("on the beta channel %s", async (_what, installed, found, available) => {
    const network = github(published(BETA, release(found)));

    expect((await open({ version: installed, stored: enabled({ channel: "beta" }), fetch: network.fetch }).checkNow()).available).toBe(available);
  });

  it("refuses a pre-release from the stable feed, which only holds releases", async () => {
    const network = github(published(STABLE, release("0.33.0-rc.1")));

    const status = await open({ stored: enabled(), fetch: network.fetch }).checkNow();

    expect(status).toMatchObject({ available: false, latest: null, lastCheck: { ok: false, error: "Der stabile Feed nennt eine Vorabversion; sie wird nicht angeboten." } });
  });

  it("is kept for the next start, with the time it was found", async () => {
    const network = github(published(STABLE, release("0.32.0")));
    await open({ stored: enabled(), fetch: network.fetch }).checkNow();

    expect(stored()).toMatchObject({ version: 1, check: true, channel: null, lastCheck: { ok: true }, latest: { version: "0.32.0", digest: DIGEST } });
    expect(open().status()).toMatchObject({ available: true, latest: { version: "0.32.0" } });
  });
});

describe("the feed for an install", () => {
  it("is the file and the signature as GitHub served them, not an object written anew", async () => {
    const found = release("0.32.0");
    const checker = open({ stored: enabled(), fetch: github(published(STABLE, found)).fetch });
    await checker.checkNow();

    const feed = await checker.latest();

    expect(feed).toEqual({ json: found.body, signature: found.signature });
    expect(feed!.json.equals(Buffer.from(JSON.stringify(JSON.parse(found.body.toString("utf8")))))).toBe(false);
  });

  it("is nothing while the search is off, and GitHub is not asked", async () => {
    const network = github(published(STABLE, release("0.32.0")));

    expect(await open({ fetch: network.fetch }).latest()).toBeNull();
    expect(network.calls).toEqual([]);
  });

  it("is asked for once when the server knows the release only from its file, then kept", async () => {
    const found = release("0.32.0");
    const network = github(published(STABLE, found));
    const checker = open({ stored: enabled({ latest: feedObject("0.32.0") }), fetch: network.fetch });
    expect(network.calls).toEqual([]);

    expect((await checker.latest())?.json).toEqual(found.body);
    await checker.latest();

    expect(network.calls).toHaveLength(2);
  });

  it("is nothing when GitHub has none to give, and the earlier one stays when a later check fails", async () => {
    const found = release("0.32.0");
    expect(await open({ stored: enabled(), fetch: github({}).fetch }).latest()).toBeNull();
    let files: Files = published(STABLE, found);
    const checker = open({ stored: enabled(), fetch: (input, init) => github(files).fetch(input, init) });
    await checker.checkNow();
    files = {};
    clock += 2 * 60_000;

    expect((await checker.checkNow()).lastCheck?.ok).toBe(false);
    expect(await checker.latest()).toEqual({ json: found.body, signature: found.signature });
  });

  it("goes with what was found: a new channel and switching off drop it", async () => {
    const network = github({ ...published(STABLE, release("0.32.0")), ...published(BETA, release("0.33.0-rc.1")) });
    const checker = open({ stored: enabled(), fetch: network.fetch });
    await checker.checkNow();

    checker.configure({ channel: "beta" });
    expect((await checker.latest())?.json.toString("utf8")).toContain("0.33.0-rc.1");
    checker.configure({ check: false });
    expect(await checker.latest()).toBeNull();
  });
});

describe("the reason there is no feed", () => {
  it("says the search is off, and what to switch on", () => {
    const reason = open().unavailableReason();

    expect(reason).toContain("Die Suche nach neuen Versionen ist aus");
    expect(reason).toContain("Schalte unter Updates die Suche nach neuen Versionen ein");
  });

  it("says the search is on but found nothing, with the last error, and not the advice to switch it on", async () => {
    const checker = open({ stored: enabled(), fetch: github({}).fetch });
    await checker.checkNow();

    const reason = checker.unavailableReason();

    expect(reason).toContain("Die Suche ist an");
    expect(reason).toContain("Letzter Fehler: GitHub antwortete mit HTTP 404.");
    expect(reason).not.toContain("Schalte unter Updates");
  });

  it("leaves out the last error when there was none yet", () => {
    expect(open({ stored: enabled() }).unavailableReason()).toBe(
      "Die Suche ist an, aber der Server hat keinen geprüften Update-Feed: Er ließ sich nicht holen oder nicht prüfen. Versuche es unter Updates mit „Jetzt prüfen“ noch einmal oder gib dem Befehl mit --feed einen signierten Feed mit.",
    );
  });
});

describe("a check that fails while the search is switched off and on again", () => {
  it("does not bring back the feed the switch dropped", async () => {
    let files: Files = published(STABLE, release("0.32.0"));
    let hold: Promise<void> = Promise.resolve();
    const checker = open({ stored: enabled(), fetch: async (input, init) => (await hold, github(files).fetch(input, init)) });
    await checker.checkNow();
    expect(await checker.latest()).not.toBeNull();
    files = {};
    let letGo!: () => void;
    hold = new Promise((resolve) => (letGo = resolve));
    clock += 2 * 60_000;

    const failing = checker.checkNow();
    checker.configure({ check: false });
    checker.configure({ check: true });
    letGo();
    await failing;

    expect(await checker.latest()).toBeNull();
  });
});

describe("the request", () => {
  it("carries the agent and nothing else, and does not follow a redirect by itself", async () => {
    const network = github(published(STABLE, release("0.32.0")));
    await open({ stored: enabled(), fetch: network.fetch }).checkNow();

    for (const { init } of network.calls) {
      expect(Object.keys(init).sort()).toEqual(["headers", "redirect", "signal"]);
      expect(init.headers).toEqual({ "user-agent": "zettel-server" });
      expect(init.redirect).toBe("manual");
    }
  });
});

describe("the redirects of GitHub", () => {
  /** The feed behind a chain of redirects: each hop to the next address, the last one holding the file. */
  function redirecting(...hops: string[]) {
    const { body, signature } = release("0.32.0");
    const calls: string[] = [];
    const fetchFake: typeof fetch = async (input) => {
      const url = String(input);
      calls.push(url);
      const asked = url.endsWith(".sig") ? "sig" : "feed";
      const index = url.startsWith(STABLE) ? 0 : hops.indexOf(url.replace(".sig", "")) + 1;
      if (index < hops.length) return new Response(null, { status: 302, headers: { location: asked === "sig" ? `${hops[index]}.sig` : hops[index] } });
      return new Response(asked === "sig" ? signature : body);
    };
    return { fetch: fetchFake, calls };
  }
  const run = (network: { fetch: typeof fetch }) => open({ stored: enabled(), fetch: network.fetch }).checkNow();

  it("are followed to the hosts GitHub serves its downloads from", async () => {
    const network = redirecting("https://release-assets.githubusercontent.com/a/server.json", "https://objects.githubusercontent.com/b/server.json");

    expect((await run(network)).latest?.version).toBe("0.32.0");
  });

  it.each([
    ["a foreign host", "https://evil.example/server.json"],
    ["a host that only starts like GitHub's", "https://github.com.evil.example/server.json"],
    ["a subdomain of GitHub's", "https://gist.github.com/server.json"],
    ["plain http", "http://objects.githubusercontent.com/server.json"],
    ["another port", "https://objects.githubusercontent.com:8443/server.json"],
    ["credentials in the address", "https://user:pw@objects.githubusercontent.com/server.json"],
  ])("are refused to %s", async (_what, target) => {
    const network = redirecting(target);

    const status = await run(network);

    expect(status.lastCheck).toEqual({ at: new Date(T0).toISOString(), ok: false, error: "GitHub hat auf einen anderen Server umgeleitet; die Suche bricht ab." });
    expect(network.calls).toEqual([STABLE]);
  });

  it("are followed three times, not four", async () => {
    const hops = ["https://objects.githubusercontent.com/1", "https://objects.githubusercontent.com/2", "https://objects.githubusercontent.com/3"];

    expect((await run(redirecting(...hops))).lastCheck?.ok).toBe(true);
    expect((await run(redirecting(...hops, "https://objects.githubusercontent.com/4"))).lastCheck).toMatchObject({ ok: false, error: "GitHub leitet zu oft um." });
  });
});

describe("an answer that is not the feed", () => {
  const failure = async (files: Files | typeof fetch, options: { stored?: object } = {}) => {
    const fetchFake = typeof files === "function" ? files : github(files).fetch;
    const checker = open({ stored: enabled(options.stored), fetch: fetchFake });
    return (await checker.checkNow()).lastCheck;
  };

  it("is refused when it is bigger than 16 KB, however it announces itself", async () => {
    const big = Buffer.alloc(16 * 1024 + 1, "x");
    const lying: typeof fetch = async () => new Response(big, { headers: { "content-length": "100" } });

    expect(await failure({ [STABLE]: big })).toMatchObject({ ok: false, error: "Die Antwort von GitHub ist größer als 16 KB." });
    expect(await failure(lying)).toMatchObject({ ok: false, error: "Die Antwort von GitHub ist größer als 16 KB." });
  });

  it("is refused when the signature is of another key", async () => {
    const body = feedBytes(feedObject("0.32.0"));
    const other = testSigner();

    expect(await failure({ [STABLE]: body, [`${STABLE}.sig`]: other.sign(body, comment("0.32.0")) })).toMatchObject({ ok: false, error: expect.stringContaining("Die Signatur des Feeds ist ungültig") });
  });

  it("is refused when the feed was changed after it was signed", async () => {
    const { body, signature } = release("0.32.0");
    const changed = Buffer.from(body.toString("utf8").replace(DIGEST, "sha256:" + "cd".repeat(32)));

    expect(await failure({ [STABLE]: changed, [`${STABLE}.sig`]: signature })).toMatchObject({ ok: false, error: "Die Signatur des Feeds ist ungültig: Die Signatur passt nicht zur Datei." });
  });

  it("is refused when the signature binds another version than the feed names", async () => {
    const body = feedBytes(feedObject("0.33.0"));

    const last = await failure({ [STABLE]: body, [`${STABLE}.sig`]: signer.sign(body, comment("0.32.0")) });

    expect(last).toMatchObject({ ok: false, error: "Die Signatur des Feeds ist ungültig: Die Signatur bindet die Version 0.32.0, nicht 0.33.0." });
  });

  it("is refused when the signature is for another file", async () => {
    const body = feedBytes(feedObject("0.32.0"));

    const last = await failure({ [STABLE]: body, [`${STABLE}.sig`]: signer.sign(body, comment("0.32.0", "latest.json")) });

    expect(last).toMatchObject({ ok: false, error: "Die Signatur des Feeds ist ungültig: Die Signatur gilt für die Datei latest.json, nicht für server.json." });
  });

  it.each<[string, Record<string, unknown>, string]>([
    ["a version that is no version", { version: "latest" }, "Der Feed nennt keine gültige Version."],
    ["a digest of another form", { digest: "sha256:" + "AB".repeat(32) }, "Der Feed nennt keinen gültigen Digest."],
    ["an image that is no image", { image: "ghcr.io/Zettel Server" }, "Der Feed nennt kein gültiges Image."],
    ["a compose revision that is no number", { composeRevision: "2" }, "Der Feed nennt keine gültige Compose-Revision."],
    ["notes that are too long", { notes: "x".repeat(2001) }, "Die Hinweise des Feeds sind ungültig."],
    ["a date that is no date", { pubDate: "gestern" }, "Der Feed nennt kein gültiges Veröffentlichungsdatum."],
  ])("is refused with %s, even when it is signed", async (_what, patch, error) => {
    const body = feedBytes({ ...feedObject("0.32.0"), ...patch });
    const signature = signer.sign(body, comment(typeof patch.version === "string" ? patch.version : "0.32.0"));

    const last = await failure({ [STABLE]: body, [`${STABLE}.sig`]: signature });

    expect(last).toMatchObject({ ok: false, error });
  });

  it("is refused when it is no JSON, and when the file is missing", async () => {
    expect(await failure({ [STABLE]: "<html>", [`${STABLE}.sig`]: "x" })).toMatchObject({ error: "Der Feed ist kein gültiges JSON." });
    expect(await failure({})).toMatchObject({ error: "GitHub antwortete mit HTTP 404." });
  });

  it("keeps what an earlier check found, and records why this one failed", async () => {
    const network = github(published(STABLE, release("0.32.0")));
    const checker = open({ stored: enabled(), fetch: network.fetch });
    await checker.checkNow();
    clock += 2 * 60_000;
    const broken = github({});
    const again = open({ fetch: broken.fetch });

    const status = await again.checkNow();

    expect(status).toMatchObject({ available: true, latest: { version: "0.32.0" }, lastCheck: { ok: false, error: "GitHub antwortete mit HTTP 404.", at: new Date(clock).toISOString() } });
    expect(stored().lastCheck.ok).toBe(false);
  });
});

describe("a check that cannot reach GitHub", () => {
  it("records the reason from the network and keeps the earlier result", async () => {
    const offline: typeof fetch = async () => {
      throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } });
    };
    const checker = open({ stored: enabled({ latest: feedObject("0.32.0") }), fetch: offline });

    const status = await checker.checkNow();

    expect(status).toMatchObject({ available: true, latest: { version: "0.32.0" }, lastCheck: { ok: false, error: "Keine Verbindung zu GitHub (ENOTFOUND)." } });
  });

  it("gives up after 10 seconds, over redirects and reading as well, and keeps the earlier result", async () => {
    vi.useFakeTimers();
    const checker = open({ stored: enabled({ latest: feedObject("0.32.0") }), fetch: hangs });

    const asked = checker.checkNow();
    await vi.advanceTimersByTimeAsync(9_999);
    let settled = false;
    void asked.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    expect(await asked).toMatchObject({ latest: { version: "0.32.0" }, lastCheck: { ok: false, error: "GitHub hat nicht innerhalb von 10 Sekunden geantwortet." } });
  });

  it("gives up on a body that stops coming, too", async () => {
    vi.useFakeTimers();
    const stalling: typeof fetch = async (_input, init) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          init!.signal!.addEventListener("abort", () => controller.error(new DOMException("aborted", "AbortError")));
        },
      });
      return new Response(body);
    };
    const checker = open({ stored: enabled(), fetch: stalling });

    const asked = checker.checkNow();
    await vi.advanceTimersByTimeAsync(10_000);

    expect((await asked).lastCheck).toMatchObject({ ok: false, error: "GitHub hat nicht innerhalb von 10 Sekunden geantwortet." });
  });
});

describe("a check that is asked for", () => {
  it("runs at most once a minute, whatever the last one found", async () => {
    const network = github({});
    const checker = open({ stored: enabled(), fetch: network.fetch });
    await checker.checkNow();

    clock += 59_000;
    const reply = await refusal(checker.checkNow());
    expect([reply.status, (reply.body as { error: { code: string } }).error.code, reply.headers?.["retry-after"]]).toEqual([429, "TOO_MANY_REQUESTS", "1"]);
    expect(network.calls).toHaveLength(1);

    clock += 1_000;
    await checker.checkNow();
    expect(network.calls).toHaveLength(2);
  });
});

describe("the schedule", () => {
  const schedule = (checker: UpdateChecker) => {
    vi.useFakeTimers();
    return checker.schedule();
  };

  it("asks nothing while an update holds state/, and goes on when it is over", async () => {
    let paused = true;
    const network = github(published(STABLE, release("0.32.0")));
    const running = schedule(open({ stored: enabled({ lastCheck: { at: new Date(T0 - 21 * HOUR).toISOString(), ok: true } }), fetch: network.fetch, paused: () => paused }));

    await vi.advanceTimersByTimeAsync(FIRST_CHECK_DELAY_MS + 1);
    expect(network.calls).toHaveLength(0);
    paused = false;
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS);
    expect(network.calls).toHaveLength(2);
    await running.stop();
  });

  it("writes nothing of a check that was under way when the update began", async () => {
    let paused = false;
    let letGo!: () => void;
    const hold = new Promise<void>((resolve) => (letGo = resolve));
    const checker = open({ stored: enabled(), fetch: async (input, init) => (await hold, github(published(STABLE, release("0.32.0"))).fetch(input, init)), paused: () => paused });
    const before = readFileSync(path, "utf8");

    const checking = checker.checkNow();
    paused = true;
    letGo();
    await checking;

    expect(readFileSync(path, "utf8")).toBe(before);
    expect(checker.status().latest).toBeNull();
  });

  it("asks nothing, at the start or later, while the search is off", async () => {
    const network = github({});
    const running = schedule(open({ fetch: network.fetch }));

    await vi.advanceTimersByTimeAsync(3 * 24 * HOUR);
    await running.stop();

    expect(network.calls).toEqual([]);
  });

  it("checks 2 minutes after the start when the last check is old, then every 24 hours", async () => {
    const network = github(published(STABLE, release("0.32.0")));
    const running = schedule(open({ stored: enabled({ lastCheck: { at: new Date(T0 - 21 * HOUR).toISOString(), ok: true } }), fetch: network.fetch }));

    await vi.advanceTimersByTimeAsync(FIRST_CHECK_DELAY_MS - 1);
    expect(network.calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(network.calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS - FIRST_CHECK_DELAY_MS);
    expect(network.calls).toHaveLength(4);
    await running.stop();
  });

  it("waits for the day when the last check is recent, and when there never was one it does not wait", async () => {
    const recent = github(published(STABLE, release("0.32.0")));
    const recentRun = schedule(open({ stored: enabled({ lastCheck: { at: new Date(T0 - 19 * HOUR).toISOString(), ok: true } }), fetch: recent.fetch }));
    await vi.advanceTimersByTimeAsync(FIRST_CHECK_DELAY_MS);
    expect(recent.calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(CHECK_INTERVAL_MS);
    expect(recent.calls).toHaveLength(2);
    await recentRun.stop();

    const never = github(published(STABLE, release("0.32.0")));
    const neverRun = schedule(open({ stored: enabled(), fetch: never.fetch }));
    await vi.advanceTimersByTimeAsync(FIRST_CHECK_DELAY_MS);
    expect(never.calls).toHaveLength(2);
    await neverRun.stop();
  });

  it("reads the switch at every tick: switched off in between, it asks no more", async () => {
    const network = github(published(STABLE, release("0.32.0")));
    const checker = open({ stored: enabled(), fetch: network.fetch });
    const running = schedule(checker);
    await vi.advanceTimersByTimeAsync(FIRST_CHECK_DELAY_MS);
    expect(network.calls).toHaveLength(2);

    checker.configure({ check: false });
    await vi.advanceTimersByTimeAsync(3 * CHECK_INTERVAL_MS);
    await running.stop();

    expect(network.calls).toHaveLength(2);
  });

  it("checks 2 minutes after the search is switched on, when no check ran lately", async () => {
    const network = github(published(STABLE, release("0.32.0")));
    const checker = open({ fetch: network.fetch });
    const running = schedule(checker);

    checker.configure({ check: true });
    await vi.advanceTimersByTimeAsync(FIRST_CHECK_DELAY_MS - 1);
    expect(network.calls).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(network.calls).toHaveLength(2);
    expect(checker.status()).toMatchObject({ available: true, latest: { version: "0.32.0" } });
    await running.stop();
  });

  it("does not check again 2 minutes after the switch when the owner asked for a check meanwhile", async () => {
    const network = github(published(STABLE, release("0.32.0")));
    const checker = open({ fetch: network.fetch });
    const running = schedule(checker);

    checker.configure({ check: true });
    await checker.checkNow();
    await vi.advanceTimersByTimeAsync(FIRST_CHECK_DELAY_MS);

    expect(network.calls).toHaveLength(2);
    await running.stop();
  });

  it("asks nothing 2 minutes after a switch that turned the search off, and one timer is enough for several switches", async () => {
    const network = github(published(STABLE, release("0.32.0")));
    const checker = open({ stored: enabled({ lastCheck: { at: new Date(T0).toISOString(), ok: true } }), fetch: network.fetch });
    const running = schedule(checker);

    checker.configure({ check: false });
    checker.configure({ check: true });
    checker.configure({ check: false });
    checker.configure({ check: true });
    await vi.advanceTimersByTimeAsync(FIRST_CHECK_DELAY_MS);
    expect(network.calls).toHaveLength(2);
    await running.stop();

    const quiet = github({});
    const off = open({ stored: enabled(), fetch: quiet.fetch });
    const offRunning = schedule(off);
    off.configure({ check: false });
    await vi.advanceTimersByTimeAsync(FIRST_CHECK_DELAY_MS);
    expect(quiet.calls).toEqual([]);
    await offRunning.stop();
  });

  it("does not arm anything for a switch before the schedule runs or after it stopped", async () => {
    vi.useFakeTimers();
    const checker = open();
    checker.configure({ check: true });
    expect(vi.getTimerCount()).toBe(0);

    const running = checker.schedule();
    await running.stop();
    checker.configure({ check: false });
    checker.configure({ check: true });

    expect(vi.getTimerCount()).toBe(0);
  });

  it("does not keep the process alive and stops cleanly", async () => {
    vi.useFakeTimers();
    const running = open({ stored: enabled() }).schedule();

    expect(vi.getTimerCount()).toBe(2);
    await running.stop();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("the settings", () => {
  it("are read from a change that says what it wants", () => {
    expect(parseUpdateSettings({ check: true })).toEqual({ check: true });
    expect(parseUpdateSettings({ channel: "beta" })).toEqual({ channel: "beta" });
    expect(parseUpdateSettings({ check: false, channel: "stable", other: 1 })).toEqual({ check: false, channel: "stable" });
  });

  it.each([[{}], [{ check: "ja" }], [{ check: null }], [{ channel: "nightly" }], [{ channel: null }]])("refuse %j", (body) => {
    expect(() => parseUpdateSettings(body)).toThrow(HttpError);
  });

  it("are written whole before they are used, as a file of version 1", () => {
    const checker = open();

    checker.configure({ check: true, channel: "beta" });

    expect(stored()).toEqual({ version: 1, check: true, channel: "beta", lastCheck: null, latest: null });
    expect(logged).toContain("Update-Suche eingeschaltet (Kanal beta).");
  });
});

describe("the feed", () => {
  it("is taken field by field, and a field it does not know is dropped", () => {
    expect(validateFeed({ ...feedObject("0.32.0"), extra: "x" })).toEqual(feedObject("0.32.0"));
    expect(validateFeed(null)).toBe("Der Feed ist kein JSON-Objekt.");
  });
});
