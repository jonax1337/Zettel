/**
 * `zettel-server update-agent`: the updater's process, and `update-agent handoff`, the container that replaces it
 * (`docs/server-updates.md`, 3). Wires the real Docker, the real volumes and the trust built into this image.
 */
import { randomBytes } from "node:crypto";
import { hostname } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { stdoutLog } from "../log";
import { UpdateAgent, DEFAULT_TIMING } from "./agent";
import { Docker, execDocker, projectSource } from "./docker";
import { HEARTBEAT_MS, REQUEST_DIR, STATUS_DIR } from "./protocol";
import { builtInTrust } from "./update-trust";

export type UpdateAgentOptions = { project: string; handoff: boolean; version: string };

async function openDocker(project: string): Promise<Docker> {
  return new Docker(execDocker, await projectSource(execDocker, hostname(), project), project);
}

/** The container that exists to start the new updater: it recreates the service and exits. */
async function handOff(project: string): Promise<void> {
  await (await openDocker(project)).recreateUpdater();
}

async function runAgent({ project, version }: UpdateAgentOptions): Promise<void> {
  const agent = new UpdateAgent({
    requestDir: REQUEST_DIR,
    statusDir: STATUS_DIR,
    projectDir: project,
    docker: await openDocker(project),
    trust: builtInTrust(),
    ownVersion: version,
    now: Date.now,
    sleep: (ms) => sleep(ms),
    newRunId: () => randomBytes(16).toString("hex"),
    log: stdoutLog,
  });
  stdoutLog(`Updater ${version} läuft.`);
  const beat = () => {
    try {
      agent.heartbeat();
    } catch (e) {
      stdoutLog(`Der Herzschlag ließ sich nicht schreiben: ${e instanceof Error ? e.message : String(e)}`);
    }
  };
  beat();
  setInterval(beat, HEARTBEAT_MS).unref();
  // Whatever step runs is idempotent: a stop in the middle is a restart that carries on from the journal.
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => {
      stdoutLog("Wird beendet.");
      process.exit(0);
    });
  }
  for (;;) {
    try {
      await agent.tick();
    } catch (e) {
      stdoutLog(`Fehler im Updater: ${e instanceof Error ? e.message : String(e)}`);
    }
    await sleep(DEFAULT_TIMING.pollMs);
  }
}

export async function runUpdateAgent(options: UpdateAgentOptions): Promise<void> {
  if (options.handoff) return handOff(options.project);
  return runAgent(options);
}
