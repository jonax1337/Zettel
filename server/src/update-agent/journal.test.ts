import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { TEST_OPEN_FLAGS } from "../testing/update-agent-fixture";
import { DAY_MS } from "./protocol";
import { emptyJournal, isHandled, mayStartRun, parseJournal, readJournal, writeJournal, type Journal, type Run } from "./journal";

const DIGEST = `sha256:${"ab".repeat(32)}`;
const NOW = Date.UTC(2026, 11, 9, 12);
const at = (msAgo = 0) => new Date(NOW - msAgo).toISOString();

const run = (patch: Partial<Run> = {}): Run => ({
  runId: "c".repeat(32), phase: "done", from: "0.32.0", to: "0.33.0", digest: DIGEST, reference: `ghcr.io/jonax1337/zettel-server:0.33.0@${DIGEST}`, previous: { version: "0.32.0", digest: null },
  step: null, startedAt: at(), updatedAt: at(), error: null, handoff: "none", ...patch,
});
const journal = (patch: Partial<Journal> = {}): Journal => ({ ...emptyJournal(), ...patch });
const bytes = (value: unknown) => Buffer.from(JSON.stringify(value));

const dirs: string[] = [];
const tmp = () => dirs[dirs.push(mkdtempSync(join(tmpdir(), "zettel-journal-"))) - 1];
afterEach(() => dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true })));

describe("the journal file", () => {
  it("is written whole, readable by the server's user, and read back as it was", () => {
    const dir = tmp();
    const written = journal({ run: run({ phase: "rolling-back", step: "stopped", error: "Frist" }), runs: [{ runId: "c".repeat(32), startedAt: at() }], rejected: { runId: "d".repeat(32), reason: "alt", at: at() } });

    writeJournal(dir, written);

    expect(readJournal(dir, TEST_OPEN_FLAGS)).toEqual({ ok: true, value: written });
    if (process.platform !== "win32") expect(statSync(join(dir, "journal.json")).mode & 0o777).toBe(0o644);
    expect(readFileSync(join(dir, "journal.json"), "utf8").endsWith("\n")).toBe(true);
  });

  it("is none where there is no file, and a refusal where there is one that is not a journal", () => {
    const dir = tmp();
    expect(readJournal(dir, TEST_OPEN_FLAGS)).toEqual({ ok: true, value: null });
    writeJournal(dir, journal());
    expect(readJournal(dir, TEST_OPEN_FLAGS)).toMatchObject({ ok: true, value: { run: null } });
  });

  it.each([
    ["not an object", Buffer.from("[]")],
    ["not JSON", Buffer.from("{")],
    ["another version", bytes({ version: 2, run: null, runs: [], rejected: null })],
    ["a phase that is none", bytes({ version: 1, runs: [], rejected: null, run: run({ phase: "bogus" as never }) })],
    ["a run id that is none", bytes({ version: 1, runs: [], rejected: null, run: run({ runId: "../x" }) })],
    ["a version with a line break", bytes({ version: 1, runs: [], rejected: null, run: run({ to: "0.33.0\nX=1" }) })],
    ["an image that is none", bytes({ version: 1, runs: [], rejected: null, run: run({ reference: "evil; rm -rf /" }) })],
    ["a way back with a bad digest", bytes({ version: 1, runs: [], rejected: null, run: run({ previous: { version: "0.32.0", digest: "x" } }) })],
    ["a step that is none", bytes({ version: 1, runs: [], rejected: null, run: run({ step: "sideways" as never }) })],
    ["runs that are no list", bytes({ version: 1, run: null, runs: "x", rejected: null })],
    ["a run with no time", bytes({ version: 1, run: null, runs: [{ runId: "c".repeat(32), startedAt: "gestern" }], rejected: null })],
    ["a rejection with no reason", bytes({ version: 1, run: null, runs: [], rejected: { runId: "c".repeat(32), at: at() } })],
  ])("refuses %s as a whole", (_name, content) => {
    expect(parseJournal(content).ok).toBe(false);
  });
});

describe("mayStartRun", () => {
  it("lets the first run begin", () => {
    expect(mayStartRun(emptyJournal(), null, NOW)).toEqual({ ok: true, value: null });
  });

  it.each(["requested", "pulled", "draining", "switching", "verifying", "rolling-back"] as const)("refuses a second run while one is %s", (phase) => {
    expect(mayStartRun(journal({ run: run({ phase }) }), null, NOW)).toMatchObject({ ok: false, reason: expect.stringContaining("läuft noch") });
  });

  it.each(["done", "rolled-back", "aborted"] as const)("takes the next run after one that is %s", (phase) => {
    expect(mayStartRun(journal({ run: run({ phase }) }), null, NOW).ok).toBe(true);
  });

  it("wants a failed run confirmed by its own id", () => {
    const failed = journal({ run: run({ phase: "failed" }) });

    expect(mayStartRun(failed, null, NOW).ok).toBe(false);
    expect(mayStartRun(failed, "d".repeat(32), NOW).ok).toBe(false);
    expect(mayStartRun(failed, "c".repeat(32), NOW).ok).toBe(true);
  });

  it("counts the runs of the last 24 hours, three at most, to the millisecond", () => {
    const runs = (...agos: number[]) => journal({ runs: agos.map((ago, i) => ({ runId: String(i).repeat(32), startedAt: at(ago) })) });

    expect(mayStartRun(runs(1000, 2000), null, NOW).ok).toBe(true);
    expect(mayStartRun(runs(1000, 2000, 3000), null, NOW).ok).toBe(false);
    expect(mayStartRun(runs(1000, 2000, DAY_MS - 1), null, NOW).ok).toBe(false);
    expect(mayStartRun(runs(1000, 2000, DAY_MS), null, NOW).ok).toBe(true);
  });
});

describe("isHandled", () => {
  it("knows a request that began a run and one that was turned away, and no other", () => {
    const known = journal({ runs: [{ runId: "a".repeat(32), startedAt: at() }], rejected: { runId: "b".repeat(32), reason: "x", at: at() } });

    expect([isHandled(known, "a".repeat(32)), isHandled(known, "b".repeat(32)), isHandled(known, "c".repeat(32))]).toEqual([true, true, false]);
  });
});
