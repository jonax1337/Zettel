/**
 * `zettel-server stop` (plan 6.1), `start` and the log file of `serve` (plan 6.6) against a server in its own process: the bundle of `main.ts` runs the command,
 * a second bundle of `serve` (`testing/stoppable-server.ts`) is the server, because `--zettel-host` takes one path
 * and the stand-in for zettel-host is a script.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createInterface } from "node:readline";
import { build } from "vite";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { BUNDLE_NAME, serverBuildConfig } from "../vite.config.ts";

const here = import.meta.dirname;
const FAKE_HOST = resolve(here, "testing/fake-zettel-host.mjs");
let tempDir: string;
let cliBundle: string;
let serverBundle: string;
let running: ChildProcess | null = null;

beforeAll(async () => {
  tempDir = mkdtempSync(join(tmpdir(), "zettel-stop-"));
  // Neither bundle serves a page: no web build is needed to run this test.
  const cli = serverBuildConfig(join(tempDir, "cli"), { web: "empty" });
  const server = serverBuildConfig(join(tempDir, "server"), { web: "empty" });
  await Promise.all([build(cli), build({ ...server, build: { ...server.build, ssr: resolve(here, "testing/stoppable-server.ts") } })]);
  cliBundle = join(tempDir, "cli", BUNDLE_NAME);
  serverBundle = join(tempDir, "server", BUNDLE_NAME);
}, 120_000);

afterEach(async () => {
  if (running?.exitCode === null) {
    const ended = new Promise((done) => running!.once("exit", done));
    running.kill();
    await ended;
  }
  running = null;
});

afterAll(() => rmSync(tempDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));

type ServerProcess = { dataDir: string; pid: number; hostPid: () => number; hostArgs: () => string[]; log: string[]; exited: Promise<number | null> };

/** Starts the server on a new data directory and resolves when it listens (its admin address is the last line of the start). */
async function startServerProcess({ logFile, resources }: { logFile?: string; resources?: string } = {}): Promise<ServerProcess> {
  const folder = mkdtempSync(join(tempDir, "run-"));
  const dataDir = join(folder, "daten");
  const hostPidFile = join(folder, "host.pid");
  const hostArgsFile = join(folder, "host-args.json");
  const child = spawn(process.execPath, [serverBundle, dataDir, FAKE_HOST, logFile ?? "", resources ?? ""], {
    stdio: ["ignore", "pipe", "inherit"],
    env: { ...process.env, FAKE_HOST_PID: hostPidFile, FAKE_HOST_ARGS: hostArgsFile },
  });
  running = child;
  const log: string[] = [];
  const exited = new Promise<number | null>((done) => child.once("exit", (code) => done(code)));
  await new Promise<void>((ready, failed) => {
    createInterface({ input: child.stdout! }).on("line", (line) => {
      log.push(line);
      if (line.includes("Verwaltung auf")) ready();
    });
    void exited.then((code) => failed(new Error(`Server beendet (${code}) vor dem Start`)));
    // With a log file nothing is written to stdout: the same line is looked for in the file.
    if (logFile) void waitForLine(logFile, "Verwaltung auf").then(() => ready(), failed);
  });
  return { dataDir, pid: child.pid!, hostPid: () => Number(readFileSync(hostPidFile, "utf8")), hostArgs: () => JSON.parse(readFileSync(hostArgsFile, "utf8")) as string[], log, exited };
}

async function waitForLine(file: string, text: string): Promise<string> {
  for (let i = 0; i < 1600; i++) {
    const content = existsSync(file) ? readFileSync(file, "utf8") : "";
    if (content.includes(text)) return content;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`${text} steht nach 80 s nicht in ${file}`);
}

function runCli(...args: string[]): Promise<{ code: number | null; output: string }> {
  return new Promise((done) => {
    const child = spawn(process.execPath, [cliBundle, ...args], { stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.once("close", (code) => done({ code, output }));
  });
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** The command ends with 0 only once the server's process is gone, and so does the server, which has ended zettel-host by then. */
async function expectEnded(server: ServerProcess, stop: { code: number | null; output: string }): Promise<void> {
  expect(stop).toMatchObject({ code: 0, output: expect.stringContaining("Der Server ist beendet.") });
  // Not after `server.exited`: the command itself has to have waited.
  expect(isRunning(server.pid)).toBe(false);
  expect(await Promise.race([server.exited, new Promise((resolve) => setTimeout(() => resolve("still running"), 10_000))])).toBe(0);
  expect(server.log).toEqual(expect.arrayContaining([expect.stringContaining("Beenden über die Verwaltung angefordert.")]));
  expect(isRunning(server.hostPid())).toBe(false);
}

describe("zettel-server stop", () => {
  it("ends the server of a data directory with exit code 0 and takes zettel-host down with it", async () => {
    const server = await startServerProcess();
    expect(isRunning(server.hostPid())).toBe(true);

    await expectEnded(server, await runCli("stop", "--data", server.dataDir));
  });

  it("finds the data directory in a server-setup.json", async () => {
    const server = await startServerProcess();
    const setupFile = join(server.dataDir, "..", "server-setup.json");
    writeFileSync(setupFile, JSON.stringify({ version: 1, dataDir: "daten", port: 8420 }));

    await expectEnded(server, await runCli("stop", "--setup-file", setupFile));
  });

  it("fails when the server-setup.json is there but no server runs", async () => {
    const setupFile = join(tempDir, "no-server-setup.json");
    writeFileSync(setupFile, JSON.stringify({ version: 1, dataDir: join(tempDir, "nowhere"), port: 8420 }));

    const stop = await runCli("stop", "--setup-file", setupFile);

    expect(stop).toMatchObject({ code: 1, output: expect.stringContaining("Der Server läuft nicht auf diesem Datenverzeichnis") });
  });

  it("does nothing without the server-setup.json, and says so", async () => {
    const server = await startServerProcess();

    const stop = await runCli("stop", "--setup-file", join(server.dataDir, "..", "server-setup.json"));

    expect(stop).toMatchObject({ code: 0, output: expect.stringContaining("Nichts zu beenden") });
    expect(running?.exitCode).toBeNull();
    expect(isRunning(server.hostPid())).toBe(true);
  });
});

describe("zettel-server start", () => {
  it("does nothing without the server-setup.json, and says so", async () => {
    const start = await runCli("start", "--setup-file", join(tempDir, "no-such-server-setup.json"));

    expect(start).toMatchObject({ code: 0, output: expect.stringContaining("Nichts zu starten") });
  });

  it("fails when the file names no task", async () => {
    const setupFile = join(tempDir, "no-task-server-setup.json");
    writeFileSync(setupFile, JSON.stringify({ version: 1, dataDir: join(tempDir, "nowhere"), port: 8420 }));

    const start = await runCli("start", "--setup-file", setupFile);

    expect(start).toMatchObject({ code: 1, output: expect.stringContaining("nennt keine Aufgabe") });
  });

  it("fails with the reason when the task cannot be started", async () => {
    const setupFile = join(tempDir, "no-such-task-server-setup.json");
    writeFileSync(setupFile, JSON.stringify({ version: 1, dataDir: join(tempDir, "nowhere"), port: 8420, task: "\\Zettel\\Server S-1-5-21-0-0-0-0" }));

    const start = await runCli("start", "--setup-file", setupFile);

    expect(start.code).toBe(1);
    expect(start.output).toMatch(process.platform === "win32" ? /schtasks/ : /nur unter Windows/);
  });
});

/** The bundle of main.ts with its output kept apart, and `env`/`nodeArgs` for the process. */
function runCliOn(args: string[], { nodeArgs = [], env = {} }: { nodeArgs?: string[]; env?: Record<string, string> } = {}): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((done) => {
    const child = spawn(process.execPath, [...nodeArgs, cliBundle, ...args], { stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...env } });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.once("close", (code) => done({ code, stdout, stderr }));
  });
}

describe("zettel-server serve errors without a console", () => {
  const STAMPED = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z /;

  it("writes an error in the arguments to the log file when there is one, and nothing to the console", async () => {
    const logFile = join(tempDir, "args-error", "server.log");
    mkdirSync(join(tempDir, "args-error"));

    const run = await runCliOn(["serve", "--data", join(tempDir, "args-error", "daten"), "--port", "kein-port", "--log-file", logFile]);

    expect(run).toMatchObject({ code: 1, stdout: "", stderr: "" });
    expect(readFileSync(logFile, "utf8")).toMatch(new RegExp(`^${STAMPED.source}Start fehlgeschlagen: .*Port`, "m"));
  });

  it("writes it to stderr without a log file", async () => {
    const run = await runCliOn(["serve", "--data", join(tempDir, "args-error-console"), "--port", "kein-port"]);

    expect(run.code).toBe(1);
    expect(run.stdout).toBe("");
    expect(run.stderr).toContain("Port");
  });

  it.each([
    ["throw", "uncaughtException", "Error: geworfen von außen"],
    ["reject", "unhandledRejection", "Error: abgelehnt von außen"],
  ])("writes an error that nothing catches (%s) to the log file before the process ends", async (mode, origin, message) => {
    const folder = join(tempDir, `crash-${mode}`);
    mkdirSync(folder);
    const logFile = join(folder, "server.log");

    const run = await runCliOn(
      ["serve", "--data", join(folder, "daten"), "--behind-proxy", "--public-url", "https://zettel.example.test", "--port", "0", "--admin-port", "0", "--no-auto-backup", "--zettel-host", process.execPath, "--log-file", logFile],
      { nodeArgs: ["--import", pathToFileURL(resolve(here, "testing/crash-after-start.mjs")).href], env: { CRASH_MODE: mode } },
    );

    // Node's own report on stderr stays (a console shows it); the log file is what a program without one has.
    expect(run.stdout).toBe("");
    expect(run.code).not.toBe(0);
    const text = readFileSync(logFile, "utf8");
    expect(text).toMatch(new RegExp(`^${STAMPED.source}Nicht abgefangener Fehler \\(${origin}\\): ${message}\\n\\s+at `, "m"));
  }, 60_000);
});

describe("zettel-server serve --log-file", () => {
  it("writes the log of the server to the file, readable, and ends on stop", async () => {
    const logFile = join(tempDir, "log-run", "state", "server.log");
    mkdirSync(join(tempDir, "log-run", "state"), { recursive: true });
    const resources = join(tempDir, "Programme", "Zettel");
    const server = await startServerProcess({ logFile, resources });

    expect(server.hostArgs()).toEqual(["serve", "--data", server.dataDir, "--resources", resources]);
    await runCli("stop", "--data", server.dataDir);
    await server.exited;

    const lines = readFileSync(logFile, "utf8").split("\n").filter(Boolean);
    expect(lines.every((line) => /^\d{4}-\d{2}-\d{2}T[\d:.]+Z \S/.test(line))).toBe(true);
    expect(lines.map((line) => line.slice(25))).toEqual(
      expect.arrayContaining([expect.stringMatching(/^Zettel Server \d/), expect.stringContaining("Bereit auf"), expect.stringContaining("Wird beendet.")]),
    );
    expect(server.log).toEqual([]);
  }, 90_000);
});
