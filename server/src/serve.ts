import { version } from "../package.json";
import type { ServeArgs } from "./args";
import type { Log } from "./log";
import { startServer } from "./server";
import type { HostLauncher } from "./zettel-host";

/** The automatic backup is looked at once an hour; the settings decide how often it is made. */
const AUTO_BACKUP_CHECK_MS = 3_600_000;

/** Runs the server until SIGINT, SIGTERM or the admin API's stop ends the process (exit code 0). */
export async function serve(args: ServeArgs, zettelHost: HostLauncher, log: Log): Promise<void> {
  log(`Zettel Server ${version}`);
  const server = await startServer({
    dataDir: args.dataDir,
    port: args.port,
    adminPort: args.adminPort,
    transport: args.transport,
    publicUrl: args.publicUrl,
    zettelHost,
    resources: args.resources,
    hostStderr: args.logFile === undefined ? undefined : log,
    desktop: args.desktop,
    autoBackupEveryMs: args.autoBackup ? AUTO_BACKUP_CHECK_MS : undefined,
    log,
  });
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    log("Wird beendet.");
    server.close().then(
      () => process.exit(0),
      (e: unknown) => {
        log(`Beenden fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`);
        process.exit(1);
      },
    );
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  void server.stopRequested.then(stop);
}
