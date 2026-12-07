/**
 * The Zettel Server of `stop.test.ts`, bundled like the real one and run in its own process: `serve` of
 * `main.ts` on the data directory `argv[2]`, behind a (pretend) proxy, with `fake-zettel-host.mjs` (`argv[3]`) as
 * zettel-host, its log in the file `argv[4]` and the folder of the resources `argv[5]` when there are some (an empty
 * `argv` entry for none). Ends like the real one does: on SIGINT, SIGTERM or the admin API's stop.
 */
import { parseCommand } from "../args";
import { logTo } from "../log";
import { serve } from "../serve";

const [dataDir, fakeHost, logFile, resources] = process.argv.slice(2);
const optional = (name: string, value: string | undefined) => (value ? [name, value] : []);
const args = parseCommand([
  "serve", "--data", dataDir, "--behind-proxy", "--public-url", "https://zettel.example.test", "--port", "0", "--admin-port", "0", "--no-auto-backup",
  ...optional("--log-file", logFile),
  ...optional("--resources", resources),
]);

if (args.command !== "serve") throw new Error("serve erwartet");
serve(args, { command: process.execPath, args: [fakeHost, "--mode", "ok"] }, logTo(args.logFile)).catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
