/**
 * `zettel-server stop` (plan 6.1) against a server in its own process: the bundle of `main.ts` runs the command,
 * a second bundle of `serve` (`testing/stoppable-server.ts`) is the server, because `--zettel-host` takes one path
 * and the stand-in for zettel-host is a script.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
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
  const cli = serverBuildConfig(join(tempDir, "cli"));
  const server = serverBuildConfig(join(tempDir, "server"));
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

type ServerProcess = { dataDir: string; pid: number; hostPid: () => number; log: string[]; exited: Promise<number | null> };

/** Starts the server on a new data directory and resolves when it listens (its admin address is the last line of the start). */
async function startServerProcess(): Promise<ServerProcess> {
  const folder = mkdtempSync(join(tempDir, "run-"));
  const dataDir = join(folder, "daten");
  const hostPidFile = join(folder, "host.pid");
  const child = spawn(process.execPath, [serverBundle, dataDir, FAKE_HOST], { stdio: ["ignore", "pipe", "inherit"], env: { ...process.env, FAKE_HOST_PID: hostPidFile } });
  running = child;
  const log: string[] = [];
  const exited = new Promise<number | null>((done) => child.once("exit", (code) => done(code)));
  await new Promise<void>((ready, failed) => {
    createInterface({ input: child.stdout! }).on("line", (line) => {
      log.push(line);
      if (line.includes("Verwaltung auf")) ready();
    });
    void exited.then((code) => failed(new Error(`Server beendet (${code}) vor dem Start`)));
  });
  return { dataDir, pid: child.pid!, hostPid: () => Number(readFileSync(hostPidFile, "utf8")), log, exited };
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
