/**
 * What the server and the updater (`update-agent`) agree on, `docs/server-updates.md`, 3. They never talk: the updater has
 * no network, and the two volumes are the whole channel, one writer each:
 *   /update/request (the server writes, the updater reads it): request.json, server.json, server.json.sig, server-status.json
 *   /update/status  (the updater writes, the server reads it): journal.json, agent.json
 * Everything one side reads of the other is checked here, value by value, before anything uses it.
 */
import { isStrictVersion } from "./versions";

/** Changes when what the two sides write or expect of each other changes; the server asks for a matching updater. */
export const UPDATE_PROTOCOL = 1;
/** The shape of the compose file the self-update works with (`x-zettel-compose` in server/docker-compose.yml, `COMPOSE_REVISION` of server-feed.mjs). */
export const COMPOSE_REVISION = 2;

export const REQUEST_DIR = "/update/request";
export const STATUS_DIR = "/update/status";
/** Where the updater finds the folder of the compose file and `.env`. */
export const PROJECT_DIR = "/projekt";

export const REQUEST_FILE = "request.json";
export const FEED_FILE = "server.json";
export const SIGNATURE_FILE = "server.json.sig";
export const SERVER_STATUS_FILE = "server-status.json";
export const JOURNAL_FILE = "journal.json";
export const AGENT_FILE = "agent.json";

export const IMAGE_VERSION_LABEL = "org.opencontainers.image.version";
export const ZETTEL_SERVICE = "zettel";
export const UPDATER_SERVICE = "selbst-update";

export const RUN_ID_PATTERN = /^[0-9a-f]{32}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;
/** An image digest as the feed and Docker write it. */
export const DIGEST_PATTERN = /^sha256:[0-9a-f]{64}$/;

/** What the updater says of itself every `HEARTBEAT_MS`; the server wants it younger than `HEARTBEAT_FRESH_MS` before it asks for an update. */
export const HEARTBEAT_MS = 30_000;
export const HEARTBEAT_FRESH_MS = 120_000;
/** The server's word that it is held for the run, refreshed while it is; the updater switches only on a fresh one. */
export const SERVER_STATUS_FRESH_MS = 20_000;

/** One run at a time, and no more than this many in 24 hours (counted in the journal). */
export const MAX_RUNS_PER_DAY = 3;
export const DAY_MS = 24 * 60 * 60 * 1000;

export type Result<T> = { ok: true; value: T } | { ok: false; reason: string };
const accept = <T>(value: T): Result<T> => ({ ok: true, value });
const refuse = (reason: string): Result<never> => ({ ok: false, reason });

export const isRunId = (value: unknown): value is string => typeof value === "string" && RUN_ID_PATTERN.test(value);
export const isDigest = (value: unknown): value is string => typeof value === "string" && DIGEST_PATTERN.test(value);
export const isSha256Hex = (value: unknown): value is string => typeof value === "string" && SHA256_HEX.test(value);

/** The JSON object in a file, or why it is none. Prototype-less: a file cannot plant `__proto__`. */
export function parseObject(bytes: Buffer, what: string): Result<Record<string, unknown>> {
  let value: unknown;
  try {
    value = JSON.parse(bytes.toString("utf8"));
  } catch {
    return refuse(`${what} ist keine gültige JSON-Datei.`);
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return refuse(`${what} ist kein JSON-Objekt.`);
  return accept(Object.assign(Object.create(null) as Record<string, unknown>, value));
}

const isTime = (value: unknown): value is string => typeof value === "string" && value.length <= 40 && !Number.isNaN(Date.parse(value));

/** request.json: what the server asks for. The version and the digest to update to come from the signed feed, never from here. */
export type UpdateRequest = { protocol: number; runId: string; version: string; feedSha256: string; confirmFailed: string | null };

export function parseRequest(bytes: Buffer): Result<UpdateRequest> {
  const parsed = parseObject(bytes, REQUEST_FILE);
  if (!parsed.ok) return parsed;
  const { protocol, runId, version, feedSha256, confirmFailed } = parsed.value;
  if (protocol !== UPDATE_PROTOCOL) return refuse(`${REQUEST_FILE} spricht das Protokoll ${String(protocol)}, der Updater ${UPDATE_PROTOCOL}.`);
  if (!isRunId(runId)) return refuse(`${REQUEST_FILE} nennt keine gültige Kennung des Laufs.`);
  if (!isStrictVersion(version)) return refuse(`${REQUEST_FILE} nennt keine gültige Version.`);
  if (!isSha256Hex(feedSha256)) return refuse(`${REQUEST_FILE} nennt keine gültige Prüfsumme des Feeds.`);
  if (confirmFailed !== undefined && confirmFailed !== null && !isRunId(confirmFailed)) return refuse(`${REQUEST_FILE} nennt keine gültige Kennung des bestätigten Laufs.`);
  return accept({ protocol, runId, version, feedSha256, confirmFailed: confirmFailed ?? null });
}

/** server-status.json: the server's answer to a journal in `draining`. */
export type ServerStatus = { runId: string; held: boolean; from: string | null; snapshot: string | null; error: string | null; at: string };

const MAX_TEXT = 500;
/** Text of another party for a log line, the journal or a screen: control characters gone, at most `MAX_TEXT` long; null for anything but a string. */
export const plain = (value: unknown): string | null => (typeof value === "string" ? value.replace(/[^\P{C}\t]/gu, " ").slice(0, MAX_TEXT) : null);

export function parseServerStatus(bytes: Buffer): Result<ServerStatus> {
  const parsed = parseObject(bytes, SERVER_STATUS_FILE);
  if (!parsed.ok) return parsed;
  const { runId, held, from, snapshot, error, at } = parsed.value;
  if (!isRunId(runId) || typeof held !== "boolean" || !isTime(at)) return refuse(`${SERVER_STATUS_FILE} hat nicht die erwartete Form.`);
  return accept({ runId, held, from: isStrictVersion(from) ? from : null, snapshot: plain(snapshot), error: plain(error), at });
}

/** agent.json: the updater's heartbeat. */
export type AgentBeat = { protocol: number; composeRevision: number; version: string; at: string };

export function parseAgentBeat(bytes: Buffer): Result<AgentBeat> {
  const parsed = parseObject(bytes, AGENT_FILE);
  if (!parsed.ok) return parsed;
  const { protocol, composeRevision, version, at } = parsed.value;
  if (typeof protocol !== "number" || typeof composeRevision !== "number" || !isStrictVersion(version) || !isTime(at)) return refuse(`${AGENT_FILE} hat nicht die erwartete Form.`);
  return accept({ protocol, composeRevision, version, at });
}

export const ageMs = (at: string, now: number): number => now - Date.parse(at);
