import { existsSync, statSync } from "node:fs";
import { createServer as createHttpServer, type IncomingMessage, type Server } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import type { AddressInfo } from "node:net";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { setDbDriver } from "$lib/db/client";
import { createCallQueue, nodeDriver, openNodeDatabase, YIELD_PAUSE_MS, type CallQueue, type CallRunner, type NodeDatabase } from "$lib/db/driver-node";
import { CURRENT_DB_SCHEMA_VERSION } from "$lib/utils/schema-version";
import { version } from "../package.json";
import { guessNetworkAddress, httpsOrigin } from "./addresses";
import { startAdmin } from "./admin";
import { AdminEventLog } from "./admin-web/events";
import { AdminPassword, type ScryptParams } from "./admin-web/password";
import { SessionStore } from "./admin-web/sessions";
import { folderBytes, storageProbe } from "./admin-web/storage";
import { webPages } from "./admin-web/web-pages";
import { FailureLimiter } from "./attempts";
import { BackupUpload, freeBytesOf, removeLeftoverUploads, UPLOAD_IDLE_TIMEOUT_MS, type FreeBytes } from "./backup-upload";
import {
  BackupService,
  backupFolder,
  checkIntegrity,
  describeIntegrity,
  forgetRestoreRequest,
  PENDING_MARKER,
  refusedStagedRestore,
  scheduleAutoBackups,
  type AutoBackupSchedule,
} from "./backups";
import { CHANGE_HOLD_MS, ChangeFeed, publishWrites } from "./changes";
import { layoutProblem, useHostProcess } from "./core-host";
import { ServerDatabase } from "./database";
import { dataDirAt, prepareDataDir, type DataDir, type DesktopFiles } from "./data-dir";
import { startUploadSweep, sweepUploads, UPLOADS_MAX_BYTES, UPLOADS_MAX_COUNT, UploadBudget } from "./desktop-upload";
import { DeviceStore } from "./devices";
import { finishSetupOrLog, type ApiContext } from "./api-kit";
import { createApi, REQUEST_TIMEOUT_MS, type Api } from "./http";
import type { Log } from "./log";
import { Maintenance } from "./maintenance";
import { PairingCodes } from "./pairing";
import { error, HttpError } from "./reply";
import { SETUP_FILE, SetupStore } from "./setup";
import { SetupLink, setupLinkLines } from "./setup-link";
import { UpdateChannel } from "./update-channel";
import type { FeedSource } from "./update-feed-source";
import { UpdatePreparer } from "./update-prepare";
import { REQUEST_DIR, STATUS_DIR } from "./update-agent/protocol";
import type { UpdateTrust } from "./update-agent/update-trust";
import { retireSnapshot } from "./update-snapshot";
import { loadCertificate } from "./tls";
import { UpdateChecker, UPDATES_FILE, type UpdateCheckOptions } from "./update-check";
import { EMPTY_WEB_ASSETS, type WebAssets } from "./web-assets";
import { applyRestore, HostProcess, migrateDatabase, type HostLauncher } from "./zettel-host";

/** Where the server listens behind a reverse proxy: plain HTTP never reaches the network (plan, "TLS immer"). */
export const LOOPBACK = "127.0.0.1";

/**
 * Node's `requestTimeout` is one value for the whole server: it would cut a backup of several gigabytes over a slow link
 * (plan 6.3), and raising it would give every other request the same time. It is off, and `http.ts` applies Node's 300 s
 * to every route but the backup upload, which is bounded by the time it moves no byte instead.
 */
const NODE_REQUEST_TIMEOUT_OFF = 0;

/**
 * How the server is reached: HTTPS with its own certificate on `listen`, or plain HTTP on the
 * loopback address for a reverse proxy that holds a real certificate.
 */
export type Transport = { kind: "tls"; listen: string } | { kind: "proxy" };

export type ServerOptions = {
  dataDir: string;
  port: number;
  transport: Transport;
  /** Port of the admin listener on 127.0.0.1. */
  adminPort: number;
  /** The https address devices use: required behind a proxy, otherwise taken from the listen address. */
  publicUrl?: string;
  zettelHost: HostLauncher;
  /**
   * Companion mode (preview, plan 3.6): the database and documents of a desktop app on this machine.
   * The server does not migrate them, and it leaves the file free between its calls.
   */
  desktop?: DesktopFiles;
  log: Log;
  /** The clock for code validity, failure windows and "zuletzt gesehen"; the tests move it. */
  now?: () => number;
  /** How much the uploads of desktop apps may take together, and how many there may be; the tests lower them. */
  uploadsMaxBytes?: number;
  uploadsMaxCount?: number;
  /**
   * How often the automatic backup is looked at, in milliseconds (once at the start, too). Left out, the
   * server makes none: the command line sets it, tests do not want backups on every start.
   */
  autoBackupEveryMs?: number;
  /** How long a poll for changes waits when nothing changed (`CHANGE_HOLD_MS`); the tests shorten it. */
  changeHoldMs?: number;
  /** The free space of a volume, which a backup upload needs twice over (`freeBytesOf`); the tests name one. */
  freeBytes?: FreeBytes;
  /** How long a request may take to arrive, except the backup upload (`REQUEST_TIMEOUT_MS`); the tests shorten it. */
  requestTimeoutMs?: number;
  /** How long an update waits for requests of devices that are still running (`DRAIN_TIMEOUT_MS`); the tests shorten it. */
  updateDrainMs?: number;
  /**
   * The self-update (`update-channel.ts`): the two volumes of the updater (`/update/request`, `/update/status`), where the signed feed
   * comes from and what it is checked against (the key and repository built into the server), and how often the journal is looked
   * at. The tests name their own folders, trust and source.
   */
  selfUpdate?: { requestDir?: string; statusDir?: string; feed?: FeedSource; trust?: UpdateTrust; pollMs?: number; openFlags?: number | null };
  /** How long a backup upload may move no byte (`UPLOAD_IDLE_TIMEOUT_MS`); the tests shorten it. */
  uploadIdleMs?: number;
  /** `--admin-from-anywhere`: the administration answers clients of any address, not only of the own network (plan 3.7). */
  adminFromAnywhere?: boolean;
  /** The setup and administration pages and assets the build embeds (plan 4.3); left out, the server serves none. */
  web?: WebAssets;
  /** The cost of hashing the administration's password: only the tests lower it, the server takes `SCRYPT_PARAMS`. */
  passwordParams?: ScryptParams;
  /** How many addresses the limiter of the administration tracks (`MAX_TRACKED_ADDRESSES`); the tests make it small. */
  adminLimiterCapacity?: number;
  /** The search for newer releases (`update-check.ts`): the network, the key and whether it runs on a schedule; the command line sets the schedule, tests do not want requests. */
  updates?: UpdateCheckOptions;
};

export type RunningServer = {
  port: number;
  adminPort: number;
  /** The address that goes into pairing links now: `--public-url`, else the stored one, else the guess. */
  readonly address: string;
  /** Of the own certificate; null behind a proxy. */
  fingerprint: string | null;
  /** The backups of the data set; null in companion mode, where the desktop app makes them. */
  backups: BackupService | null;
  /** On while the server is prepared for an update or waits for the updater to confirm it (503 `UPDATING` for devices). */
  maintenance: Maintenance;
  /** The server's side of the self-update: the request, the answer to the updater, the lock of an unconfirmed version. */
  updates: UpdateChannel;
  close(): Promise<void>;
};

function schemaVersion(db: NodeDatabase): number {
  const [row] = db.prepare("PRAGMA user_version").all() as { user_version: number }[];
  return row.user_version;
}

function journalMode(db: NodeDatabase): string {
  const [row] = db.prepare("PRAGMA journal_mode").all() as { journal_mode: string }[];
  return row.journal_mode;
}

/** Why a schema other than this server's is refused, and what to update. */
function schemaMismatch(found: number, desktop: boolean): string {
  const expected = CURRENT_DB_SCHEMA_VERSION;
  if (!desktop) return `Die Datenbank hat Schema ${found}, dieser Server erwartet ${expected}. Server und zettel-host müssen aus demselben Release stammen.`;
  const update = found < expected ? "Die Desktop-App aktualisieren und einmal starten" : "Den Server auf das Release der Desktop-App aktualisieren";
  return `Die Datenbank der Desktop-App hat Schema ${found}, dieser Server erwartet ${expected}. ${update}, dann den Server neu starten.`;
}

/** Opens a database at the current schema and refuses any other. */
function openCurrentDatabase(path: string, desktop: boolean): NodeDatabase {
  const db = openNodeDatabase(path);
  try {
    const version = schemaVersion(db);
    if (version !== CURRENT_DB_SCHEMA_VERSION) throw new Error(schemaMismatch(version, desktop));
    return db;
  } catch (e) {
    // Also a file that is no database at all: left open, it stays locked on Windows.
    db.close();
    throw e;
  }
}

/** What the start did with a staged restore: none was there, it was applied, or it is to be discarded. */
type StagedRestoreOutcome = "none" | "applied" | "discard";

/**
 * A restore that was staged and not applied comes first, before the database opens: the admin's restore,
 * if the server stopped in the middle of it, is finished, and the integrity check runs once the database is
 * open. Any other (`refusedStagedRestore`) is logged and left for `zettel-host serve` to discard. So is a
 * restore that cannot be applied: the server starts on the database it has, and a later start must not apply
 * that old backup over what was written in between.
 */
async function applyStagedRestore(options: ServerOptions, { root, state }: DataDir): Promise<StagedRestoreOutcome> {
  if (!existsSync(join(state, PENDING_MARKER))) {
    forgetRestoreRequest(state);
    return "none";
  }
  const refused = refusedStagedRestore(state);
  if (refused) {
    options.log(`Ein vorbereitetes Backup wird verworfen, nicht eingespielt: ${refused}`);
    forgetRestoreRequest(state);
    return "discard";
  }
  let applied: boolean;
  try {
    const outcome = await applyRestore(options.zettelHost, root);
    applied = outcome.applied;
    if (applied) options.log("Ein vorbereitetes Backup wurde wiederhergestellt; die bisherige Datenbank liegt als zettel.db.bak daneben.");
    for (const warning of outcome.warnings) options.log(`Wiederherstellung: ${warning}`);
  } catch (e) {
    options.log(
      `Ein vorbereitetes Backup ließ sich nicht wiederherstellen; es wird verworfen, und der Server startet mit der vorhandenen Datenbank: ${e instanceof Error ? e.message : String(e)}`,
    );
    forgetRestoreRequest(state);
    return "discard";
  }
  forgetRestoreRequest(state);
  return applied ? "applied" : "none";
}

/** Discards a staged restore the start did not apply; one left behind is refused again at the next start. */
async function discardStagedRestore(host: HostProcess, log: Log): Promise<void> {
  try {
    await host.call("discard_pending_restore", {}, "server");
  } catch (e) {
    log(`Die verworfene Wiederherstellung ließ sich nicht wegräumen: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Brings the server's own database to the current schema with `zettel-host` (creates it if missing; a new file comes out as `wal`). */
async function migrateOwnDatabase(options: ServerOptions, path: string): Promise<void> {
  const { applied, latest } = await migrateDatabase(options.zettelHost, path);
  options.log(applied.length > 0 ? `Datenbank auf Schema ${latest} gebracht (${applied.length} Migrationen).` : `Datenbank aktuell (Schema ${latest}).`);
}

/** Checks the desktop app's database and documents folder; they are never created or migrated here: that is the app's job on its own start. */
function checkDesktopFiles({ database, documents }: DesktopFiles, log: Log): void {
  if (!existsSync(database)) throw new Error(`Begleitbetrieb: Die Datenbank ${database} gibt es nicht. --db zeigt auf die zettel.db der Desktop-App.`);
  if (!existsSync(documents) || !statSync(documents).isDirectory()) {
    throw new Error(`Begleitbetrieb: Den Ordner ${documents} gibt es nicht. --documents zeigt auf den Dokumente-Ordner der Desktop-App.`);
  }
  log("Begleitbetrieb (Vorschau): Datenbank und Dokumente der Desktop-App, keine Migration.");
}

/**
 * Core calls on the desktop app's file: after each a pause in which the app gets the lock, and in each
 * the schema checked again, because the app migrates the file when a newer version of it starts.
 */
function desktopCallQueue(db: NodeDatabase): CallQueue {
  const queue = createCallQueue(db, { pauseMs: YIELD_PAUSE_MS });
  const checked =
    (run: CallRunner): CallRunner =>
    (call) =>
      run(() => {
        const version = schemaVersion(db);
        if (version !== CURRENT_DB_SCHEMA_VERSION) throw new HttpError(error(503, "SCHEMA_CHANGED", schemaMismatch(version, true)));
        return call();
      });
  return { write: checked(queue.write), read: checked(queue.read), exclusive: checked(queue.exclusive) };
}

function listen(server: Server, port: number, address: string): Promise<number> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, address, () => {
      server.off("error", reject);
      resolve((server.address() as AddressInfo).port);
    });
  });
}

const urlHost = (address: string) => (address.includes(":") ? `[${address}]` : address);

/** `publicUrl` checked, or null when the address is to be taken from the listen address. */
function checkedPublicUrl(options: ServerOptions): string | null {
  if (options.publicUrl === undefined) {
    if (options.transport.kind === "proxy") {
      throw new Error("Hinter einem Proxy braucht der Server --public-url, die https-Adresse, unter der Geräte den Proxy erreichen.");
    }
    return null;
  }
  return httpsOrigin(options.publicUrl, "--public-url");
}

/** `https://<listen>:<port>`; on all interfaces a guess among this machine's addresses, with the candidates. */
function listenAddressUrl(listen: string, port: number): { url: string; candidates: string[] | null } {
  if (listen !== "0.0.0.0" && listen !== "::") return { url: `https://${urlHost(listen)}:${port}`, candidates: null };
  const candidates = Object.values(networkInterfaces())
    .flat()
    .filter((a) => a && a.family === "IPv4" && !a.internal)
    .map((a) => a!.address);
  return { url: `https://${guessNetworkAddress(candidates) ?? LOOPBACK}:${port}`, candidates };
}

/** The last X-Forwarded-For entry: the one the proxy added. */
function forwardedClient(req: IncomingMessage): string | undefined {
  const forwarded = req.headers["x-forwarded-for"];
  return (Array.isArray(forwarded) ? forwarded.join(",") : forwarded)?.split(",").at(-1)?.trim() || undefined;
}

/**
 * The address failed attempts count against. Behind a proxy every connection comes from 127.0.0.1,
 * so there it is the last X-Forwarded-For entry, the one the proxy added; with TLS that header is
 * the client's own word and ignored.
 */
function clientAddressFor(transport: Transport): (req: IncomingMessage) => string {
  return (req) => (transport.kind === "proxy" ? forwardedClient(req) : undefined) ?? req.socket.remoteAddress ?? "unbekannt";
}

/**
 * The address of a client of the administration (plan 3.7). Behind a proxy that names no client there is none, not the
 * proxy's own loopback address, which every client would pass as a local one (wiring note 2).
 */
function adminAddressFor(transport: Transport): (req: IncomingMessage) => string | null {
  return (req) => (transport.kind === "proxy" ? (forwardedClient(req) ?? null) : (req.socket.remoteAddress ?? null));
}

type Listener = { server: Server; address: string; url: (port: number) => string; fingerprint: string | null };

/** The HTTPS server with the own certificate (created on the first start), or HTTP for a proxy. */
async function createListener(options: ServerOptions, tlsDir: string, api: Api): Promise<Listener> {
  const { transport, log } = options;
  const withContinue = <S extends Server>(server: S): S => server.on("checkContinue", api.checkContinue);
  if (transport.kind === "proxy") {
    return {
      server: withContinue(createHttpServer({ requestTimeout: NODE_REQUEST_TIMEOUT_OFF }, api)),
      address: LOOPBACK,
      url: (port) => `http://${LOOPBACK}:${port} (hinter einem Reverse Proxy)`,
      fingerprint: null,
    };
  }
  const { certificate, created } = await loadCertificate(options.zettelHost, tlsDir);
  if (created) log(`Zertifikat erzeugt: ${tlsDir}`);
  log(`Zertifikat (SHA-256): ${certificate.fingerprint}`);
  return {
    server: withContinue(createHttpsServer({ cert: certificate.cert, key: certificate.key, requestTimeout: NODE_REQUEST_TIMEOUT_OFF }, api)),
    address: transport.listen,
    url: (port) => `https://${urlHost(transport.listen)}:${port}`,
    fingerprint: certificate.fingerprint,
  };
}

/**
 * Starts the server on its data directory: migrates the database through `zettel-host` (in companion
 * mode only checks the desktop app's; the journal mode stays what the file has), connects the core to
 * it, starts `zettel-host serve` for the host commands and listens, with TLS or behind a proxy.
 */
export async function startServer(options: ServerOptions): Promise<RunningServer> {
  const { log } = options;
  const now = options.now ?? Date.now;
  const { desktop } = options;
  // Checked before anything is created: in companion mode the folders would land in the app's documents.
  const overlap = layoutProblem({ ...dataDirAt(options.dataDir), ...desktop });
  if (overlap) throw new Error(overlap);
  const dir = prepareDataDir(options.dataDir, desktop);
  const publicUrl = checkedPublicUrl(options);
  const devicesFile = join(dir.state, "devices.json");
  // The start that creates the database sets the server up (plan 6.1); a folder the user made empty counts.
  const isNew = desktop === undefined && !existsSync(dir.database) && !existsSync(devicesFile);
  // Before anything can create the database or consume a staged restore: a crash from here on leaves a new
  // server open instead of set up, and a file that cannot be read stops the start while everything is intact.
  const setupFile = join(dir.state, SETUP_FILE);
  const setup = isNew ? SetupStore.create(setupFile) : SetupStore.open(setupFile);
  const devices = DeviceStore.open(devicesFile);
  // Both files are read before anything starts: a password file or event log that cannot be used stops the start with its message,
  // not a server that lets everybody in or forgets what happened (wiring note 10).
  const adminPassword = AdminPassword.open(join(dir.state, "admin-password.json"), options.passwordParams);
  const adminEvents = AdminEventLog.open(join(dir.state, "admin-events.json"));
  const maintenance = new Maintenance();
  const updateCheck = UpdateChecker.open(join(dir.state, UPDATES_FILE), {
    version, now, log, fetch: options.updates?.fetch, publicKey: options.updates?.publicKey, paused: () => maintenance.active,
  });
  // A desktop app that is paired ended the setup, also when writing that down failed back then.
  if (desktop === undefined && devices.hasRole("desktop")) finishSetupOrLog({ setup, log }, "eine Desktop-App ist schon gekoppelt");
  // The link of an open setup (plan 6.2): in memory only, new with every start, never in companion mode, and never
  // once any device is paired: the log can be read by more than the owner, and a paired server has its owner.
  // Nor after a backup was imported over the link: that server got its data, and a link in the log would let whoever
  // reads it replace them again.
  const awaitsFirstDevice = desktop === undefined && setup.state === "open" && devices.list().length === 0;
  const setupLink = awaitsFirstDevice && !setup.imported ? new SetupLink(now()) : null;
  // What a desktop app uploaded before is not waited for any more; its core call would find nothing.
  const uploadBudget = new UploadBudget(options.uploadsMaxBytes ?? UPLOADS_MAX_BYTES, options.uploadsMaxCount ?? UPLOADS_MAX_COUNT);
  sweepUploads(dir.desktopUploads, now(), 0, uploadBudget);

  let stagedRestore: StagedRestoreOutcome = "none";
  if (desktop) checkDesktopFiles(desktop, log);
  else {
    stagedRestore = await applyStagedRestore(options, dir);
    await migrateOwnDatabase(options, dir.database);
  }
  const changes = new ChangeFeed();
  const database = new ServerDatabase(
    () => {
      const db = openCurrentDatabase(dir.database, desktop !== undefined);
      // A restored file is a copy made by VACUUM INTO, which comes out in the default journal mode.
      if (!desktop) db.exec("PRAGMA journal_mode = WAL");
      return db;
    },
    (db) => publishWrites(desktop ? desktopCallQueue(db) : createCallQueue(db), () => db, changes),
  );
  const db = database.connect();
  log(`Datenbank: ${dir.database} (Journal ${journalMode(db)})`);
  // Started normally, this version is the one that runs: the snapshot it took before an update is out of date from here on.
  const outdated = desktop === undefined ? retireSnapshot(dir, version, new Date(now())) : null;
  if (outdated) log(`Der Snapshot vor einem Update, der nicht stattfand oder zurückgerollt wurde, ist veraltet und liegt nun in ${outdated}.`);
  setDbDriver(nodeDriver(database.connection));
  if (stagedRestore === "applied") for (const line of describeIntegrity(await checkIntegrity(database.core))) log(line);
  const closeDatabase = () => {
    setDbDriver(null);
    database.disconnect();
  };

  const stopUploadSweep = startUploadSweep(dir.desktopUploads, now, log, undefined, uploadBudget);
  let hostProcess: HostProcess | null = null;
  try {
    let listeningUrl = "";
    const places = { documents: desktop?.documents ?? dir.documents };
    const freeBytes = options.freeBytes ?? freeBytesOf;
    const pairing = { address: () => publicUrl ?? setup.address ?? listeningUrl, publicUrl, fingerprint: null as string | null };
    const ctx: ApiContext = {
      core: database.core,
      uploads: { dir: dir.uploads, inFlight: new Set() },
      desktopUploads: {
        dir: dir.desktopUploads,
        budget: uploadBudget,
        now,
        logoDir: join(dir.documents, "Logo"),
        logosInUse: () => (db.prepare("SELECT logo_path FROM settings WHERE logo_path IS NOT NULL").all() as { logo_path: string }[]).map((row) => row.logo_path),
      },
      devices,
      setup,
      setupLink,
      backups: null,
      backupUpload: null,
      updates: null,
      updateCheck,
      admin: {
        password: adminPassword,
        sessions: new SessionStore(),
        events: adminEvents,
        limiter: new FailureLimiter({ onFull: "refuse", capacity: options.adminLimiterCapacity }),
        address: adminAddressFor(options.transport),
        fromAnywhere: options.adminFromAnywhere ?? false,
        origin: options.transport.kind === "proxy" ? { kind: "proxy", publicOrigin: publicUrl! } : { kind: "tls" },
        transport: options.transport.kind,
        startedAt: now(),
        autoBackup: desktop === undefined && options.autoBackupEveryMs !== undefined,
        storage: storageProbe({
          database: desktop?.database ?? dir.database,
          documents: () => places.documents,
          backupFolder: () => backupFolder(places.documents),
          backupBytes: () => ctx.backups?.list().reduce((sum, backup) => sum + backup.size, 0) ?? 0,
          freeBytes: () => freeBytes(dir.root),
          now,
        }),
      },
      web: webPages(options.web ?? EMPTY_WEB_ASSETS),
      codes: new PairingCodes(),
      limiter: new FailureLimiter(),
      now,
      requestTimeoutMs: options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS,
      log,
      server: { version, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone },
      pairing,
      clientAddress: clientAddressFor(options.transport),
      companion: desktop !== undefined,
      changes,
      maintenance,
      changeHoldMs: options.changeHoldMs ?? CHANGE_HOLD_MS,
    };
    // Before the server listens: a start into an update the updater has not confirmed keeps devices out from the first request.
    const selfUpdate = options.selfUpdate ?? {};
    const updates = new UpdateChannel(
      ctx,
      {
        requestDir: selfUpdate.requestDir ?? REQUEST_DIR,
        statusDir: selfUpdate.statusDir ?? STATUS_DIR,
        stateDir: dir.state,
        feed: selfUpdate.feed ?? updateCheck,
        trust: selfUpdate.trust,
        pollMs: selfUpdate.pollMs,
        openFlags: selfUpdate.openFlags,
      },
      version,
    );
    ctx.updates = updates;
    if (desktop === undefined) updates.lockUnconfirmedRun();
    const listener = await createListener(options, dir.tls, createApi(ctx));
    const { server } = listener;
    pairing.fingerprint = listener.fingerprint;

    hostProcess = HostProcess.start(options.zettelHost, dir.root, desktop?.documents);
    if (stagedRestore === "discard") await discardStagedRestore(hostProcess, log);
    const documents = String(await hostProcess.call("get_documents_root", {}, "server"));
    useHostProcess(hostProcess, { documents, uploads: dir.uploads, cache: dir.cache, archives: dir.archives, desktopUploads: dir.desktopUploads });
    places.documents = documents;
    log(`Dokumente: ${documents}`);
    const backups = desktop ? null : new BackupService({ database, changes, host: hostProcess, launcher: options.zettelHost, root: dir.root, state: dir.state, documents, now, log });
    if (backups) {
      // Before the first request: an upload that was half received when the last run ended is no backup.
      const leftovers = removeLeftoverUploads(backupFolder(documents));
      if (leftovers.length > 0) log(`Nicht eingespielte hochgeladene Backups gelöscht: ${leftovers.join(", ")}`);
      ctx.backups = backups;
      ctx.backupUpload = new BackupUpload({ backups, folder: backupFolder(documents), now, log, freeBytes, idleMs: options.uploadIdleMs ?? UPLOAD_IDLE_TIMEOUT_MS });
    }
    const port = await listen(server, options.port, listener.address);
    const listening = publicUrl === null ? listenAddressUrl(listener.address, port) : { url: publicUrl, candidates: null };
    listeningUrl = listening.url;
    const running = hostProcess;
    const update = new UpdatePreparer(ctx, {
      database,
      dir,
      drainTimeoutMs: options.updateDrainMs,
      measure: async () => {
        const sizes = await ctx.admin.storage();
        // The probe sums the documents in the background and may not have the number yet; an update needs the real one.
        const documents = sizes.documents ?? (await folderBytes(places.documents, backupFolder(places.documents)));
        return { database: sizes.database, documents, free: sizes.free };
      },
    });
    // The container's health check. It must not queue behind a core call (a backup holds the queue for minutes) or a call of
    // zettel-host (it answers one request at a time, so a long render would hold it): a server busy is still a server alive.
    const health = () => {
      if (!server.listening) throw new Error("Der Server nimmt keine Verbindungen an.");
      // Not the lock of a new version that waits for the updater's word: it is healthy, and the updater waits for exactly that.
      if (ctx.maintenance.preparing) throw new Error("Der Server wird gerade aktualisiert und nimmt keine Anfragen von Geräten an.");
      // A restore closes the database for a moment and opens it again: that is healthy.
      if (!database.isOpen && database.halt !== "RESTORING") throw new Error("Die Datenbank des Servers ist nicht geöffnet.");
    };
    const admin = await startAdmin(ctx, { backups, update, health }, options.adminPort, dir.state).catch(async (e: unknown) => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      throw e;
    });
    if (desktop === undefined) updates.start(update);
    log(`Bereit auf ${listener.url(port)}`);
    log(
      publicUrl === null && setup.address !== null
        ? `Adresse für Geräte: ${setup.address} (aus ${SETUP_FILE}; --public-url geht vor)`
        : listening.candidates
          ? `Adresse für Geräte: ${listeningUrl} (geraten aus ${listening.candidates.join(", ") || "keiner Netzwerkadresse"}; festlegen mit --public-url)`
          : `Adresse für Geräte: ${listeningUrl}`,
    );
    log(`Verwaltung im Browser: ${listeningUrl}/admin (nur aus dem eigenen Netz${options.adminFromAnywhere ? ", --admin-from-anywhere hebt das auf" : ""}); Steuerkanal der Kommandozeile auf http://127.0.0.1:${admin.port}`);
    if (!adminPassword.isSet && !setupLink) log(`Kein Passwort der Verwaltung gesetzt: zettel-server admin-password --data ${options.dataDir}`);
    if (awaitsFirstDevice && setup.imported) {
      log(`Backup eingespielt, kein Einrichtungslink mehr; erstes Gerät mit „zettel-server pair --data ${options.dataDir} --role desktop“ koppeln.`);
    }
    if (setupLink) {
      const guessed = publicUrl === null && setup.address === null && listening.candidates !== null;
      for (const line of setupLinkLines({ address: pairing.address(), token: setupLink.token, fingerprint: listener.fingerprint, guessed })) log(line);
    }
    const schedule: AutoBackupSchedule | null =
      backups && options.autoBackupEveryMs !== undefined ? scheduleAutoBackups(backups, options.autoBackupEveryMs, log) : null;
    const updateSchedule = options.updates?.schedule ? updateCheck.schedule() : null;
    return {
      port,
      adminPort: admin.port,
      get address() {
        return pairing.address();
      },
      fingerprint: listener.fingerprint,
      backups,
      maintenance: ctx.maintenance,
      updates,
      async close() {
        updates.stop();
        await schedule?.stop();
        await updateSchedule?.stop();
        // A waiting poll would hold server.close() until its time is up.
        changes.release();
        await admin.close();
        await new Promise<void>((resolve) => server.close(() => resolve()));
        stopUploadSweep();
        useHostProcess(null);
        await running.stop();
        closeDatabase();
      },
    };
  } catch (e) {
    stopUploadSweep();
    useHostProcess(null);
    await hostProcess?.stop();
    closeDatabase();
    throw e;
  }
}
