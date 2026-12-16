import { chmodSync, existsSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { agentFixture, DIGEST, ENV_BEFORE, FROM, imageOf, TO, type AgentFixture } from "../testing/update-agent-fixture";
import { RELEASE_REPOSITORY } from "./update-trust";
import { testSigner } from "../testing/minisign-signer";
import { emptyJournal, writeJournal, type Journal, type Run } from "./journal";
import { AGENT_FILE, COMPOSE_REVISION, DAY_MS, UPDATE_PROTOCOL } from "./protocol";

let fx: AgentFixture;
const start = () => {
  fx = agentFixture();
  return fx;
};
afterEach(() => fx.cleanup());

/** A run as the journal holds it at a point of its way; the journal of a killed updater. */
const runAt = (patch: Partial<Run> = {}): Run => ({
  runId: "c".repeat(32), phase: "requested", from: FROM, to: TO, digest: DIGEST, reference: imageOf(TO), previous: null, step: null,
  startedAt: new Date(fx.clock.now).toISOString(), updatedAt: new Date(fx.clock.now).toISOString(), error: null, handoff: "none", ...patch,
});
const journalWith = (run: Run | null, extra: Partial<Journal> = {}): Journal => ({ ...emptyJournal(), run, runs: run ? [{ runId: run.runId, startedAt: run.startedAt }] : [], ...extra });
const wayBack = { version: FROM, digest: null };
const COMMANDS_THAT_CHANGE_THINGS = /^(pull|restart|compose (up|stop|run))/;
const changing = () => fx.docker.lines.filter((line) => COMMANDS_THAT_CHANGE_THINGS.test(line));
const UP = "compose up -d --no-deps --pull never --wait --wait-timeout 900 zettel";
const ROLLBACK = "compose run --rm --no-deps -T --user 10001 --name zettel-update-rollback zettel update-rollback --data /data";
const HANDOFF = "compose run -d --rm --no-deps --name zettel-update-handoff selbst-update update-agent handoff";

describe("a request that is accepted", () => {
  it("runs through to done: pull, wait for the server, switch, verify, and hand the updater over", async () => {
    start();
    const runId = fx.request();
    fx.whileWaiting.act = () => fx.serverHeld(runId);

    await fx.agent().tick();

    expect(fx.run()).toMatchObject({ runId, phase: "done", from: FROM, to: TO, digest: DIGEST, previous: wayBack, error: null, handoff: "started" });
    expect(changing()).toEqual([`pull ${imageOf(TO)}`, UP, HANDOFF]);
    expect(fx.docker.server).toMatchObject({ version: TO, running: true, health: "healthy" });
    expect(fx.journal().runs.map((r) => r.runId)).toEqual([runId]);
  });

  it("changes only the two lines of .env and keeps the rest as it was", async () => {
    start();
    const runId = fx.request();
    fx.whileWaiting.act = () => fx.serverHeld(runId);

    await fx.agent().tick();

    expect(fx.env()).toBe(["# Zettel", "COMPOSE_PROFILES=selbst-update", `ZETTEL_VERSION=${TO}`, "DOCKER_SOCKET=/run/user/1000/docker.sock", `ZETTEL_DIGEST=@${DIGEST}`, ""].join("\n"));
  });

  it("writes .env whole or not at all: no temporary file stays, and the mode of the file is kept", async () => {
    start();
    chmodSync(join(fx.projectDir, ".env"), 0o640);
    const runId = fx.request();
    fx.whileWaiting.act = () => fx.serverHeld(runId);

    await fx.agent().tick();

    expect(readdirSync(fx.projectDir).sort()).toEqual([".env", "compose.yml"]);
    if (process.platform !== "win32") expect(statSync(join(fx.projectDir, ".env")).mode & 0o777).toBe(0o640);
  });

  it("writes the way back into the journal before it touches .env or the container", async () => {
    start();
    const runId = fx.request();
    fx.whileWaiting.act = () => fx.serverHeld(runId);
    let seen: { phase: string; previous: unknown; envUntouched: boolean } | undefined;
    fx.docker.before = (args) => {
      if (args.includes("up") && args.at(-1) === "zettel") seen = { phase: fx.run().phase, previous: fx.run().previous, envUntouched: false };
    };

    await fx.agent().tick();

    expect(seen).toMatchObject({ phase: "switching", previous: wayBack });
  });

  it("remembers the digest of the image the server runs, as the way back", async () => {
    start();
    const earlier = `sha256:${"01".repeat(32)}`;
    fx.docker.server.repoDigests = [`registry.example/other/zettel@sha256:${"02".repeat(32)}`, `${RELEASE_REPOSITORY}@${earlier}`];
    const runId = fx.request();
    fx.whileWaiting.act = () => fx.serverHeld(runId);

    await fx.agent().tick();

    expect(fx.run().previous).toEqual({ version: FROM, digest: earlier });
  });

  it("does not take the way back from .env: a digest line there may name an image the server does not run", async () => {
    start();
    writeFileSync(join(fx.projectDir, ".env"), `${ENV_BEFORE}ZETTEL_DIGEST=@sha256:${"01".repeat(32)}\n`);
    const runId = fx.request();
    fx.whileWaiting.act = () => fx.serverHeld(runId);

    await fx.agent().tick();

    expect(fx.run().previous).toEqual({ version: FROM, digest: null });
  });

  it("finds the server among a one-off container of the same service", async () => {
    start();
    fx.docker.oneOffs.push("feedfacefeed");
    const runId = fx.request();
    fx.whileWaiting.act = () => fx.serverHeld(runId);

    await fx.agent().tick();

    expect(fx.run()).toMatchObject({ phase: "done" });
  });

  it("gives .env back to the owner it had: the new file is handed over on the open file, with the old mode", async () => {
    start();
    const envPath = join(fx.projectDir, ".env");
    chmodSync(envPath, 0o640);
    const { uid, gid, mode } = statSync(envPath);
    const chown = vi.fn();
    const runId = fx.request();
    fx.whileWaiting.act = () => fx.serverHeld(runId);

    await fx.agent({ chown }).tick();

    expect(chown).toHaveBeenCalledWith(expect.any(Number), uid, gid);
    expect(chown).toHaveBeenCalledTimes(1);
    if (process.platform !== "win32") expect(statSync(envPath).mode & 0o777).toBe(mode & 0o777);
  });

  it("starts no second run for a request it has handled", async () => {
    start();
    const runId = fx.request();
    fx.whileWaiting.act = () => fx.serverHeld(runId);
    const agent = fx.agent();
    await agent.tick();
    const commands = fx.docker.commands.length;

    await agent.tick();
    await agent.tick();

    expect(fx.docker.commands.length).toBe(commands);
    expect(fx.journal().runs).toHaveLength(1);
  });

  it("does not hand over when the running updater is newer than the new server", async () => {
    fx = agentFixture({ ownVersion: "0.34.0" });
    const runId = fx.request();
    fx.whileWaiting.act = () => fx.serverHeld(runId);

    await fx.agent().tick();

    expect(fx.run()).toMatchObject({ phase: "done", handoff: "none" });
    expect(changing()).not.toContain(HANDOFF);
  });

  it("does not hand over when the running updater is already of the new version", async () => {
    fx = agentFixture({ ownVersion: TO });
    const runId = fx.request();
    fx.whileWaiting.act = () => fx.serverHeld(runId);

    await fx.agent().tick();

    expect(fx.run()).toMatchObject({ phase: "done", handoff: "none" });
    expect(changing()).not.toContain(HANDOFF);
  });

  it("lets the new updater settle the handoff, and waits for no request while it is handing over", async () => {
    start();
    writeJournal(fx.statusDir, journalWith(runAt({ phase: "done", handoff: "started" })));

    await fx.agent({ ownVersion: TO }).tick();

    expect(fx.run()).toMatchObject({ phase: "done", handoff: "none" });
  });

  it("says which version it is and which compose file it was given, every time it beats", () => {
    start();

    fx.agent().heartbeat();

    expect(JSON.parse(readFileSync(join(fx.statusDir, AGENT_FILE), "utf8"))).toEqual({ protocol: UPDATE_PROTOCOL, composeRevision: COMPOSE_REVISION, version: FROM, at: new Date(fx.clock.now).toISOString() });
  });

  it("reports compose revision 0 for a compose file that has none", () => {
    start();
    writeFileSync(join(fx.projectDir, "compose.yml"), "name: zettel\n");

    expect(fx.agent().composeRevision()).toBe(0);
  });
});

describe("a request that is turned away", () => {
  const turnedAway = (reason: string | RegExp) => {
    expect(fx.journal().run).toBeNull();
    expect(fx.journal().rejected?.reason).toMatch(reason);
    expect(changing()).toEqual([]);
    expect(fx.env()).toBe(ENV_BEFORE);
  };

  it.each([
    ["a signature of another key", () => fx.request({ signed: (({ json }) => ({ json, signature: testSigner().signFeed(json, { file: "server.json", version: TO }) }))(fx.feed()) }), /nicht gültig/],
    ["a signature for another file", () => fx.request({ signed: fx.feed({}, { file: "latest.json" }) }), /gilt für die Datei latest\.json/],
    ["a signature that binds another version", () => fx.request({ signed: fx.feed({}, { version: "0.99.0" }) }), /bindet die Version 0\.99\.0/],
    ["a feed that was changed after it was signed", () => fx.request({ signed: (({ json, signature }) => ({ json: Buffer.from(json.toString().replace("Hinweise", "Anderes")), signature }))(fx.feed()) }), /passt nicht zur Datei/],
    ["an image of another repository", () => fx.request({ signed: fx.feed({ image: "ghcr.io/evil/zettel-server" }) }), /anderes Image/],
    ["a digest that is none", () => fx.request({ signed: fx.feed({ digest: "sha256:zz\nZETTEL_X=1" }) }), /keinen gültigen Digest/],
    ["a downgrade", () => fx.request({ version: "0.31.0", signed: fx.feed({ version: "0.31.0" }) }), /nicht neuer/],
    ["the version that runs", () => fx.request({ version: FROM, signed: fx.feed({ version: FROM }) }), /nicht neuer/],
    ["a pre-release of the version that runs", () => fx.request({ version: "0.32.0-rc.1", signed: fx.feed({ version: "0.32.0-rc.1" }) }), /nicht neuer/],
    ["a version that is no version", () => fx.request({ signed: fx.feed({ version: "0.33.0\nZETTEL_X=1" }) }), /keine gültige Version/],
    ["a server older than minSelfUpdateFrom", () => fx.request({ signed: fx.feed({ minSelfUpdateFrom: "0.40.0" }) }), /erst ab Version 0\.40\.0/],
    ["another compose revision", () => fx.request({ signed: fx.feed({ composeRevision: COMPOSE_REVISION + 1 }) }), /Revision 2, der Feed verlangt 3/],
    ["another version than the one asked for", () => fx.request({ version: "0.34.0" }), /nicht die angeforderte 0\.34\.0/],
  ])("%s", async (_name, ask, reason) => {
    start();
    ask();

    await fx.agent().tick();

    turnedAway(reason);
  });

  it.each(["compose.override.yml", "compose.override.yaml", "docker-compose.override.yml", "docker-compose.override.yaml"])("a project folder with %s, which the updater would leave out", async (name) => {
    start();
    writeFileSync(join(fx.projectDir, name), "services: {}\n");
    fx.request();

    await fx.agent().tick();

    turnedAway(new RegExp(`liegt ${name.replace(/\./g, "\\.")}`));
  });

  it.each(["COMPOSE_FILE=compose.yml:extra.yml", "export COMPOSE_FILE = a.yml"])("an .env that says %s, which the updater would leave out", async (line) => {
    start();
    writeFileSync(join(fx.projectDir, ".env"), `${ENV_BEFORE}${line}\n`);
    fx.request();

    await fx.agent().tick();

    expect(fx.journal().rejected?.reason).toMatch(/setzt COMPOSE_FILE/);
    expect(changing()).toEqual([]);
  });

  it("does not look at a request again once it was turned away", async () => {
    start();
    fx.request({ signed: fx.feed({ image: "ghcr.io/evil/zettel-server" }) });
    const agent = fx.agent();
    await agent.tick();
    const rejected = fx.journal().rejected;
    fx.clock.now += 5000;

    await agent.tick();

    expect(fx.journal().rejected).toEqual(rejected);
  });

  it("waits for a feed that does not belong to the request yet, and does nothing meanwhile", async () => {
    start();
    fx.request();
    writeFileSync(join(fx.requestDir, "server.json"), "{}\n");

    await fx.agent().tick();

    expect(existsSync(join(fx.statusDir, "journal.json"))).toBe(false);
    expect(fx.docker.commands).toEqual([]);
  });

  it("waits for a request whose feed is not there", async () => {
    start();
    fx.request();
    writeFileSync(join(fx.requestDir, "server.json.sig"), "x");
    writeFileSync(join(fx.requestDir, "server.json"), "{}");
    // The request names the checksum of the real feed: the files in place do not match it.

    await fx.agent().tick();

    expect(existsSync(join(fx.statusDir, "journal.json"))).toBe(false);
  });

  it("reads no request.json that is a link, and does not follow it", async () => {
    start();
    writeFileSync(join(fx.root, "elsewhere.json"), "{}");
    try {
      symlinkSync(join(fx.root, "elsewhere.json"), join(fx.requestDir, "request.json"));
    } catch {
      return; // No right to make links here (Windows without developer mode): the link tests of safe-read.test.ts cover the system that matters.
    }

    await fx.agent({ openFlags: undefined }).tick();

    expect(existsSync(join(fx.statusDir, "journal.json"))).toBe(false);
    expect(fx.logged.join("\n")).toMatch(/Die Anfrage wird nicht gelesen/);
  });

  it("limits the runs to three in 24 hours, and takes the next one after that", async () => {
    start();
    const earlier = ["a", "b", "d"].map((letter, i) => ({ runId: letter.repeat(32), startedAt: new Date(fx.clock.now - (i + 1) * 3_600_000).toISOString() }));
    writeJournal(fx.statusDir, { ...journalWith(runAt({ runId: "a".repeat(32), phase: "done" })), runs: earlier });
    const asked = fx.request();

    await fx.agent().tick();
    expect(fx.journal().rejected).toMatchObject({ runId: asked, reason: expect.stringMatching(/3 Updates in den letzten 24 Stunden/) });
    expect(changing()).toEqual([]);

    fx.clock.now += DAY_MS;
    const again = fx.request();
    fx.whileWaiting.act = () => fx.serverHeld(again);
    await fx.agent().tick();
    expect(fx.run()).toMatchObject({ runId: again, phase: "done" });
  });

  it("starts nothing after a failed run until the admin has confirmed that very run", async () => {
    start();
    const failed = runAt({ runId: "f".repeat(32), phase: "failed", error: "Zurückrollen gescheitert" });
    writeJournal(fx.statusDir, journalWith(failed));

    fx.request();
    await fx.agent().tick();
    expect(fx.journal().rejected?.reason).toMatch(/fehlgeschlagen und noch nicht bestätigt/);

    fx.request({ confirmFailed: "e".repeat(32) });
    await fx.agent().tick();
    expect(fx.journal().rejected?.reason).toMatch(/noch nicht bestätigt/);
    expect(fx.run().runId).toBe(failed.runId);

    const confirmed = fx.request({ confirmFailed: failed.runId });
    fx.whileWaiting.act = () => fx.serverHeld(confirmed);
    await fx.agent().tick();
    expect(fx.run()).toMatchObject({ runId: confirmed, phase: "done" });
  });

  it("runs one at a time: a new request waits while a run is going, which is carried on first", async () => {
    start();
    writeJournal(fx.statusDir, journalWith(runAt({ phase: "verifying", previous: wayBack })));
    fx.docker.server.version = TO;
    fx.request();

    await fx.agent().tick();

    expect(fx.run()).toMatchObject({ runId: "c".repeat(32), phase: "done" });
    expect(fx.journal().runs).toHaveLength(1);
  });
});

describe("before the server is touched", () => {
  it("ends the run when the image that was pulled is not the version of the feed, and leaves the server alone", async () => {
    start();
    fx.docker.registry.set(imageOf(TO), "0.33.1");
    fx.request();

    await fx.agent().tick();

    expect(fx.run()).toMatchObject({ phase: "aborted", error: expect.stringContaining("trägt die Version 0.33.1, der Feed nennt 0.33.0") });
    expect(changing()).toEqual([`pull ${imageOf(TO)}`]);
    expect(fx.docker.restarts).toBe(0);
  });

  it("ends the run when the pull fails", async () => {
    start();
    fx.docker.failing.set("pull", "no route to registry");
    fx.request();

    await fx.agent().tick();

    expect(fx.run()).toMatchObject({ phase: "aborted", error: expect.stringContaining("no route to registry") });
    expect(fx.env()).toBe(ENV_BEFORE);
  });
});

describe("while the server prepares", () => {
  const draining = () => {
    start();
    const runId = fx.request();
    return runId;
  };

  it("aborts and restarts the server when it says it could not prepare", async () => {
    const runId = draining();
    fx.whileWaiting.act = () => fx.serverFailed(runId, "Zu wenig Platz");

    await fx.agent().tick();

    expect(fx.run()).toMatchObject({ phase: "aborted", error: expect.stringContaining("Zu wenig Platz") });
    expect(fx.docker.restarts).toBe(1);
    expect(fx.env()).toBe(ENV_BEFORE);
    expect(changing()).not.toContain(UP);
  });

  it("aborts and restarts it when it does not answer in time", async () => {
    draining();

    await fx.agent().tick();

    expect(fx.run()).toMatchObject({ phase: "aborted", error: expect.stringContaining("nicht rechtzeitig") });
    expect(fx.docker.restarts).toBe(1);
  });

  it("does not take the answer for another run", async () => {
    draining();
    fx.whileWaiting.act = () => fx.serverHeld("9".repeat(32));

    await fx.agent().tick();

    expect(fx.run().phase).toBe("aborted");
  });

  it("does not switch on a word that is stale: a server that restarted no longer holds", async () => {
    const runId = draining();
    fx.whileWaiting.act = () => fx.serverHeld(runId, fx.clock.now - 60_000);

    await fx.agent().tick();

    expect(fx.run()).toMatchObject({ phase: "aborted", error: expect.stringContaining("meldet sich nicht mehr") });
    expect(changing()).not.toContain(UP);
  });

  it("notes it when even the restart fails", async () => {
    draining();
    fx.docker.failing.set("restart", "daemon gone");

    await fx.agent().tick();

    expect(fx.run()).toMatchObject({ phase: "aborted", error: expect.stringContaining("ließ sich nicht neu starten: daemon gone") });
  });
});

describe("when the new server does not come up", () => {
  const ready = () => {
    start();
    const runId = fx.request();
    fx.whileWaiting.act = () => fx.serverHeld(runId);
    return runId;
  };

  it("goes back: stops the server, puts .env back, restores the data with the old image and starts the old server", async () => {
    ready();
    fx.docker.behaviour.set(TO, "unhealthy");

    await fx.agent().tick();

    expect(fx.run()).toMatchObject({ phase: "rolled-back", step: "data" });
    expect(changing()).toEqual([`pull ${imageOf(TO)}`, UP, "compose stop zettel", ROLLBACK, UP]);
    expect(fx.env()).toBe(["# Zettel", "COMPOSE_PROFILES=selbst-update", `ZETTEL_VERSION=${FROM}`, "DOCKER_SOCKET=/run/user/1000/docker.sock", "ZETTEL_DIGEST=", ""].join("\n"));
    expect(fx.docker.server).toMatchObject({ version: FROM, running: true, health: "healthy" });
    expect(fx.run().error).toContain("unhealthy");
  });

  it("goes back when the container is up but is not the version it should be", async () => {
    ready();
    let switched = false;
    fx.docker.before = (args) => {
      if (args.includes("up") && args.at(-1) === "zettel") switched = true;
      // After the switch, what the verification sees is another version than the feed's.
      if (switched && args[0] === "inspect") fx.docker.server.version = "0.33.1";
    };

    await fx.agent().tick();

    expect(fx.run()).toMatchObject({ phase: "rolled-back", error: expect.stringContaining("nicht gesund in Version 0.33.0") });
  });

  it("fails when the way back fails too, and leaves the server stopped for the admin", async () => {
    ready();
    fx.docker.behaviour.set(TO, "exits");
    fx.docker.failing.set("compose run", "update-rollback: kein Snapshot");

    await fx.agent().tick();

    expect(fx.run()).toMatchObject({ phase: "failed", step: "env", error: expect.stringContaining("Das Zurückrollen ist gescheitert") });
    expect(fx.docker.server.running).toBe(false);
    expect(fx.run().error).toContain("kein Snapshot");
  });

  it("tries a step of the way back again before it gives up", async () => {
    ready();
    fx.docker.behaviour.set(TO, "unhealthy");
    fx.docker.flaky.set("compose stop", { message: "Cannot connect to the Docker daemon", times: 2 });

    await fx.agent().tick();

    expect(fx.run()).toMatchObject({ phase: "rolled-back", step: "data" });
    expect(changing().filter((line) => line === "compose stop zettel")).toHaveLength(3);
    expect(fx.logged.join("\n")).toContain("Neuer Versuch");
  });

  it("fails only when every attempt of a step has failed", async () => {
    ready();
    fx.docker.behaviour.set(TO, "unhealthy");
    fx.docker.flaky.set("compose stop", { message: "Cannot connect to the Docker daemon", times: 3 });

    await fx.agent().tick();

    expect(fx.run()).toMatchObject({ phase: "failed", step: null, error: expect.stringContaining("Cannot connect") });
  });

  it("does not start a second rollback container next to one an earlier updater left running", async () => {
    ready();
    fx.docker.behaviour.set(TO, "unhealthy");
    fx.docker.rollbackLeftover = { status: "running", exitCode: 0 };

    await fx.agent().tick();

    expect(fx.run()).toMatchObject({ phase: "rolled-back", step: "data" });
    expect(fx.docker.rollbackRuns).toBe(0);
  });

  it("runs the rollback when the one left behind never started, though docker wait answers 0 for it", async () => {
    ready();
    fx.docker.behaviour.set(TO, "unhealthy");
    fx.docker.rollbackLeftover = { status: "created", exitCode: 0 };

    await fx.agent().tick();

    expect(fx.run()).toMatchObject({ phase: "rolled-back", step: "data" });
    expect(fx.docker.rollbackRuns).toBe(1);
  });

  it("runs the rollback again when the one left behind ended with an error", async () => {
    ready();
    fx.docker.behaviour.set(TO, "unhealthy");
    fx.docker.rollbackLeftover = { status: "running", exitCode: 1 };

    await fx.agent().tick();

    expect(fx.run()).toMatchObject({ phase: "rolled-back", step: "data" });
    expect(fx.docker.rollbackRuns).toBe(1);
  });

  it("keeps what a registry or Docker says out of the journal as plain, bounded text", async () => {
    start();
    fx.docker.failing.set("pull", `denied\u001b[31m${"x".repeat(2000)}`);
    fx.request();

    await fx.agent().tick();

    const { error } = fx.run();
    expect(error).not.toContain("\u001b");
    expect(error!.length).toBeLessThanOrEqual(500);
  });

  it("fails when the old server does not start again", async () => {
    ready();
    fx.docker.behaviour.set(TO, "unhealthy");
    fx.docker.behaviour.set(FROM, "unhealthy");

    await fx.agent().tick();

    expect(fx.run()).toMatchObject({ phase: "failed", step: "data" });
  });
});

describe("an updater that is started again in the middle of a run", () => {
  it("pulls again in requested, and goes on", async () => {
    start();
    writeJournal(fx.statusDir, journalWith(runAt({ phase: "requested" })));
    fx.whileWaiting.act = () => fx.serverHeld("c".repeat(32));

    await fx.agent().tick();

    expect(fx.run().phase).toBe("done");
    expect(changing()[0]).toBe(`pull ${imageOf(TO)}`);
  });

  it("goes on from pulled without pulling", async () => {
    start();
    writeJournal(fx.statusDir, journalWith(runAt({ phase: "pulled" })));
    fx.whileWaiting.act = () => fx.serverHeld("c".repeat(32));

    await fx.agent().tick();

    expect(fx.run().phase).toBe("done");
    expect(changing()).toEqual([UP, HANDOFF]);
  });

  it("aborts a run that was draining, and restarts the server that may be held: nothing was changed yet", async () => {
    start();
    writeJournal(fx.statusDir, journalWith(runAt({ phase: "draining" })));
    fx.whileWaiting.act = () => fx.serverHeld("c".repeat(32));

    await fx.agent().tick();

    expect(fx.run()).toMatchObject({ phase: "aborted", error: expect.stringContaining("neu gestartet") });
    expect(fx.docker.restarts).toBe(1);
    expect(fx.env()).toBe(ENV_BEFORE);
  });

  it.each([
    ["before .env was written", ENV_BEFORE],
    ["after .env was written", ENV_BEFORE.replace("0.32.0", TO)],
  ])("does the switch again in switching, %s", async (_when, env) => {
    start();
    writeFileSync(join(fx.projectDir, ".env"), env);
    writeJournal(fx.statusDir, journalWith(runAt({ phase: "switching", previous: wayBack })));

    await fx.agent().tick();

    expect(fx.run().phase).toBe("done");
    expect(changing()).toEqual([UP, HANDOFF]);
    expect(fx.env()).toContain(`ZETTEL_VERSION=${TO}`);
    expect(fx.env().match(/ZETTEL_VERSION/g)).toHaveLength(1);
  });

  it("verifies again in verifying, without touching the container", async () => {
    start();
    fx.docker.server.version = TO;
    writeJournal(fx.statusDir, journalWith(runAt({ phase: "verifying", previous: wayBack })));

    await fx.agent().tick();

    expect(fx.run().phase).toBe("done");
    expect(changing()).toEqual([HANDOFF]);
  });

  it("goes back when the verification of a restarted updater finds the new server unhealthy", async () => {
    start();
    fx.docker.server = { ...fx.docker.server, version: TO, health: "unhealthy" };
    writeJournal(fx.statusDir, journalWith(runAt({ phase: "verifying", previous: wayBack })));

    await fx.agent().tick();

    expect(fx.run().phase).toBe("rolled-back");
  });

  it.each([
    [null, ["compose stop zettel", ROLLBACK, UP]],
    ["stopped", [ROLLBACK, UP]],
    ["env", [ROLLBACK, UP]],
    ["data", [UP]],
  ] as const)("goes on with the way back after the step %s, and does no step twice", async (step, expected) => {
    start();
    if (step === "env" || step === "data") writeFileSync(join(fx.projectDir, ".env"), ENV_BEFORE);
    if (step === "stopped") fx.docker.server.running = false;
    writeJournal(fx.statusDir, journalWith(runAt({ phase: "rolling-back", previous: wayBack, step, error: "war nicht gesund" })));
    fx.docker.server.version = TO;

    await fx.agent().tick();

    expect(fx.run()).toMatchObject({ phase: "rolled-back" });
    expect(changing()).toEqual(expected);
    expect(fx.env()).toContain(`ZETTEL_VERSION=${FROM}`);
  });

  it("hands over once in done, and not again when the handoff is under way", async () => {
    start();
    writeJournal(fx.statusDir, journalWith(runAt({ phase: "done", handoff: "pending" })));

    await fx.agent().tick();

    expect(fx.run().handoff).toBe("started");
    expect(changing()).toEqual([HANDOFF]);
  });

  it("notes that the handoff did not work, and stays", async () => {
    start();
    writeJournal(fx.statusDir, journalWith(runAt({ phase: "done", handoff: "pending" })));
    fx.docker.failing.set("compose run", "no such service");

    await fx.agent().tick();

    expect(fx.run().handoff).toBe("none");
    expect(fx.logged.join("\n")).toContain("nicht ablösen lassen");
  });

  it("leaves a journal it cannot read alone", async () => {
    start();
    writeFileSync(join(fx.statusDir, "journal.json"), "{ kaputt");
    fx.request();

    await fx.agent().tick();

    expect(readFileSync(join(fx.statusDir, "journal.json"), "utf8")).toBe("{ kaputt");
    expect(fx.docker.commands).toEqual([]);
    expect(fx.logged.join("\n")).toContain("Finger vom Journal");
  });

  it("uses the folder on the host for Compose, never the one it has inside", async () => {
    start();
    const runId = fx.request();
    fx.whileWaiting.act = () => fx.serverHeld(runId);

    await fx.agent().tick();

    const composes = fx.docker.commands.filter((args) => args[0] === "compose");
    expect(composes.length).toBeGreaterThan(0);
    for (const args of composes) expect(args.slice(1, 7)).toEqual(["--project-directory", "/srv/zettel", "-f", `${fx.projectDir}/compose.yml`, "--env-file", `${fx.projectDir}/.env`]);
  });
});
