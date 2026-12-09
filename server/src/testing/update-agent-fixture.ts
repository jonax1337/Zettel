import { createHash, randomBytes } from "node:crypto";
import { constants, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { UpdateAgent, type AgentTiming } from "../update-agent/agent";
import { Docker } from "../update-agent/docker";
import { readJournal, type Journal } from "../update-agent/journal";
import { COMPOSE_REVISION, FEED_FILE, REQUEST_FILE, SERVER_STATUS_FILE, SIGNATURE_FILE, UPDATE_PROTOCOL } from "../update-agent/protocol";
import { SAFE_OPEN_FLAGS } from "../update-agent/safe-read";
import { RELEASE_REPOSITORY, type UpdateTrust } from "../update-agent/update-trust";
import { FakeDocker } from "./fake-docker";
import { testSigner } from "./minisign-signer";

/** The flags the updater opens files with; where the system has no safe ones (Windows), the plain flag, so that the rest of the tests run. */
export const TEST_OPEN_FLAGS = SAFE_OPEN_FLAGS ?? constants.O_RDONLY;

export const FROM = "0.32.0";
export const TO = "0.33.0";
export const DIGEST = `sha256:${"ab".repeat(32)}`;
export const ENV_BEFORE = ["# Zettel", "COMPOSE_PROFILES=selbst-update", "ZETTEL_VERSION=0.32.0", "DOCKER_SOCKET=/run/user/1000/docker.sock", ""].join("\n");

export const imageOf = (version: string, digest = DIGEST) => `${RELEASE_REPOSITORY}:${version}@${digest}`;

const FAST: AgentTiming = { pollMs: 1000, drainWaitMs: 60_000, verifyMs: 5_000, startWaitSeconds: 900, rollbackBackoffMs: [1_000, 2_000] };

export type FeedFields = { version: string; image: string; digest: string; composeRevision: number; minSelfUpdateFrom: string; notes: string; pubDate: string };

/** An updater with its volumes, a project folder, a fake Docker and a clock that only the updater's sleeps move. */
export function agentFixture({ ownVersion = FROM }: { ownVersion?: string } = {}) {
  const root = mkdtempSync(join(tmpdir(), "zettel-updater-"));
  const [requestDir, statusDir, projectDir] = ["request", "status", "project"].map((name) => join(root, name));
  for (const dir of [requestDir, statusDir, projectDir]) mkdirSync(dir);
  writeFileSync(join(projectDir, "compose.yml"), `name: zettel\nx-zettel-compose: ${COMPOSE_REVISION}\n`);
  writeFileSync(join(projectDir, ".env"), ENV_BEFORE);

  const signer = testSigner();
  const trust: UpdateTrust = { publicKey: signer.publicKey, repository: RELEASE_REPOSITORY };
  const docker = new FakeDocker();
  docker.server.version = FROM;
  docker.registry.set(imageOf(TO), TO);
  const clock = { now: Date.UTC(2026, 11, 9, 12) };
  const logged: string[] = [];
  /** What the server does while the updater waits for it: set by the test, called at every sleep. */
  const whileWaiting = { act: () => {} };

  const agent = (overrides: Partial<ConstructorParameters<typeof UpdateAgent>[0]> = {}) =>
    new UpdateAgent({
      requestDir, statusDir, projectDir,
      docker: new Docker(docker.exec, "/srv/zettel", projectDir),
      trust, ownVersion,
      now: () => clock.now,
      sleep: async (ms) => {
        clock.now += ms;
        whileWaiting.act();
      },
      newRunId: () => randomBytes(16).toString("hex"),
      log: (line) => logged.push(line),
      timing: FAST,
      openFlags: TEST_OPEN_FLAGS,
      ...overrides,
    });

  const feedFields = (overrides: Partial<FeedFields> = {}): FeedFields => ({
    version: TO, image: RELEASE_REPOSITORY, digest: DIGEST, composeRevision: COMPOSE_REVISION, minSelfUpdateFrom: "0.32.0", notes: "Hinweise", pubDate: new Date(clock.now).toISOString(), ...overrides,
  });

  /** A feed as the release builds it, signed with the test key unless told otherwise. */
  function feed(overrides: Partial<FeedFields> = {}, signedFor?: { file?: string; version?: string }) {
    const fields = feedFields(overrides);
    const json = Buffer.from(`${JSON.stringify(fields, null, 2)}\n`);
    return { json, signature: signer.signFeed(json, { file: signedFor?.file ?? FEED_FILE, version: signedFor?.version ?? fields.version }) };
  }

  /** What the server writes into the request volume: the feed first, the request last. */
  function request({ runId = randomBytes(16).toString("hex"), version = TO, signed = feed(), confirmFailed = null }: { runId?: string; version?: string; signed?: { json: Buffer; signature: string }; confirmFailed?: string | null } = {}) {
    writeFileSync(join(requestDir, FEED_FILE), signed.json);
    writeFileSync(join(requestDir, SIGNATURE_FILE), signed.signature);
    writeFileSync(join(requestDir, REQUEST_FILE), JSON.stringify({ protocol: UPDATE_PROTOCOL, runId, version, feedSha256: createHash("sha256").update(signed.json).digest("hex"), confirmFailed }));
    return runId;
  }

  /** The server's word, as it writes it once it has prepared. */
  const serverHeld = (runId: string, at = clock.now) =>
    writeFileSync(join(requestDir, SERVER_STATUS_FILE), JSON.stringify({ runId, held: true, from: FROM, snapshot: "/data/update-snapshots/pre-0.32.0", error: null, at: new Date(at).toISOString() }));
  const serverFailed = (runId: string, error: string) =>
    writeFileSync(join(requestDir, SERVER_STATUS_FILE), JSON.stringify({ runId, held: false, from: null, snapshot: null, error, at: new Date(clock.now).toISOString() }));

  const journal = (): Journal => {
    const read = readJournal(statusDir, TEST_OPEN_FLAGS);
    if (!read.ok || read.value === null) throw new Error(`Kein Journal: ${read.ok ? "fehlt" : read.reason}`);
    return read.value;
  };
  const run = () => journal().run!;
  const env = () => readFileSync(join(projectDir, ".env"), "utf8");

  return {
    root, requestDir, statusDir, projectDir, signer, trust, docker, clock, logged, whileWaiting, agent, feed, request, serverHeld, serverFailed, journal, run, env,
    cleanup: () => rmSync(root, { recursive: true, force: true }),
  };
}

export type AgentFixture = ReturnType<typeof agentFixture>;
