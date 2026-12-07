import { execFile, spawn, type ChildProcessByStdio } from "node:child_process";
import { existsSync } from "node:fs";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import type { Log } from "./log";

/** How to start `zettel-host`: its executable and any arguments before the subcommand. */
export type HostLauncher = { command: string; args?: string[] };

export type MigrateResult = { applied: number[]; latest: number };

/** Envelope of a `zettel-host serve` response (`src-tauri/host/src/lib.rs`). */
type HostResponse = {
  id: number;
  success: boolean;
  result?: unknown;
  error?: { code: string; message: string };
};

function ensureExists(launcher: HostLauncher): void {
  if (!existsSync(launcher.command)) {
    throw new Error(`zettel-host nicht gefunden: ${launcher.command}. Den Pfad mit --zettel-host angeben.`);
  }
}

/** Runs a one-shot subcommand of zettel-host; `failure` prefixes its stderr when it fails. */
function runOnce(launcher: HostLauncher, args: string[], failure: string): Promise<string> {
  ensureExists(launcher);
  return new Promise((resolve, reject) => {
    execFile(launcher.command, [...(launcher.args ?? []), ...args], { windowsHide: true }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${failure}: ${stderr.trim() || error.message}`));
      else resolve(stdout);
    });
  });
}

/**
 * Brings the database to the current schema with the desktop app's migration registry
 * (`zettel-host migrate`), creating the file if it is missing.
 */
export async function migrateDatabase(launcher: HostLauncher, database: string): Promise<MigrateResult> {
  const stdout = await runOnce(launcher, ["migrate", database], "Migration fehlgeschlagen");
  try {
    const report = JSON.parse(stdout) as MigrateResult;
    return { applied: report.applied, latest: report.latest };
  } catch {
    throw new Error(`zettel-host migrate antwortet unverständlich: ${stdout.trim()}`);
  }
}

export type ApplyRestoreResult = { applied: boolean; warnings: string[] };

/**
 * Applies the full restore that `stage_restore` staged (`zettel-host apply-restore`): the staged database
 * replaces the server's, the previous one stays as `zettel.db.bak`, and the documents come back. The
 * database must not be open. `applied` is false when nothing was staged.
 */
export async function applyRestore(launcher: HostLauncher, dataDir: string, documents?: string): Promise<ApplyRestoreResult> {
  const documentsArgs = documents === undefined ? [] : ["--documents", documents];
  const stdout = await runOnce(launcher, ["apply-restore", "--data", dataDir, ...documentsArgs], "Wiederherstellung fehlgeschlagen");
  try {
    const report = JSON.parse(stdout) as ApplyRestoreResult;
    return { applied: report.applied, warnings: report.warnings };
  } catch {
    throw new Error(`zettel-host apply-restore antwortet unverständlich: ${stdout.trim()}`);
  }
}

/** Writes a new self-signed certificate as `cert.pem` and `key.pem` into `dir` (`zettel-host tls-cert`, never replaces). */
export async function createCertificate(launcher: HostLauncher, dir: string): Promise<void> {
  await runOnce(launcher, ["tls-cert", dir], "Zertifikat lässt sich nicht erzeugen");
}

/**
 * Who a request of `zettel-host serve` comes from: a connected device's call (the default) or the server's
 * own. `zettel-host` checks every path against the folders that caller may name (`path_rules.rs`).
 */
export type HostCaller = "device" | "server";

/** What `zettel-host serve` is started with besides the data directory. */
export type HostStartOptions = {
  /** Documents lie in the data directory unless this names another folder. */
  documents?: string;
  /** The folder with the sidecar, validator and JRE; `zettel-host` searches where it lies unless this names it. */
  resources?: string;
  /** Takes what `zettel-host` writes to stderr, line by line; left out, it goes to the server's own stderr. */
  stderr?: Log;
};

/** A running `zettel-host serve`: one JSON line per request on stdin, one per response on stdout. */
export class HostProcess {
  private readonly pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: Error) => void }>();
  private nextId = 1;
  private exitError: Error | null = null;
  private readonly exited: Promise<void>;

  private constructor(private readonly child: ChildProcessByStdio<Writable, Readable, Readable>) {
    createInterface({ input: child.stdout }).on("line", (line) => this.answer(line));
    this.exited = new Promise((resolve) => {
      child.on("exit", (code, signal) => {
        this.failPending(new Error(`zettel-host wurde beendet (${signal ?? `Code ${code}`}).`));
        resolve();
      });
    });
    child.on("error", (error) => this.failPending(new Error(`zettel-host lässt sich nicht starten: ${error.message}`)));
  }

  /**
   * Starts `zettel-host serve` for the data directory. No window opens for it where the server has no console of its
   * own (Windows).
   */
  static start(launcher: HostLauncher, dataDir: string, options: HostStartOptions = {}): HostProcess {
    ensureExists(launcher);
    const documentsArgs = options.documents === undefined ? [] : ["--documents", options.documents];
    const resourcesArgs = options.resources === undefined ? [] : ["--resources", options.resources];
    const child = spawn(launcher.command, [...(launcher.args ?? []), "serve", "--data", dataDir, ...documentsArgs, ...resourcesArgs], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    const log = options.stderr;
    if (log) createInterface({ input: child.stderr }).on("line", (line) => log(`zettel-host: ${line}`));
    else child.stderr.pipe(process.stderr, { end: false });
    return new HostProcess(child);
  }

  call(command: string, payload: object = {}, caller: HostCaller = "device"): Promise<unknown> {
    if (this.exitError) return Promise.reject(this.exitError);
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.child.stdin.write(`${JSON.stringify({ id, command, payload, caller })}\n`);
    });
  }

  /** Closes stdin, which ends `zettel-host serve`, and waits for the process to exit. */
  async stop(): Promise<void> {
    this.child.stdin.end();
    await this.exited;
  }

  private answer(line: string): void {
    const response = JSON.parse(line) as HostResponse;
    const waiting = this.pending.get(response.id);
    if (!waiting) return;
    this.pending.delete(response.id);
    if (response.success) waiting.resolve(response.result);
    else waiting.reject(new Error(response.error?.message ?? "zettel-host meldet einen Fehler ohne Text."));
  }

  private failPending(error: Error): void {
    this.exitError = error;
    for (const waiting of this.pending.values()) waiting.reject(error);
    this.pending.clear();
  }
}
