import { version } from "../package.json";
import type { ServeArgs } from "./args";
import { stdoutLog } from "./log";
import { startServer } from "./server";
import type { WebAssets } from "./web-assets";
import type { HostLauncher } from "./zettel-host";

/** The automatic backup is looked at once an hour; the settings decide how often it is made. */
const AUTO_BACKUP_CHECK_MS = 3_600_000;

/** Runs the server until SIGINT or SIGTERM ends the process (exit code 0). */
export async function serve(args: ServeArgs, zettelHost: HostLauncher, web: WebAssets): Promise<void> {
  stdoutLog(`Zettel Server ${version}`);
  const server = await startServer({
    dataDir: args.dataDir,
    port: args.port,
    adminPort: args.adminPort,
    transport: args.transport,
    publicUrl: args.publicUrl,
    zettelHost,
    desktop: args.desktop,
    autoBackupEveryMs: args.autoBackup ? AUTO_BACKUP_CHECK_MS : undefined,
    adminFromAnywhere: args.adminFromAnywhere,
    updates: { schedule: true },
    web,
    log: stdoutLog,
  });
  let stopping = false;
  const stop = () => {
    if (stopping) return;
    stopping = true;
    stdoutLog("Wird beendet.");
    server.close().then(
      () => process.exit(0),
      (e: unknown) => {
        stdoutLog(`Beenden fehlgeschlagen: ${e instanceof Error ? e.message : String(e)}`);
        process.exit(1);
      },
    );
  };
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}
