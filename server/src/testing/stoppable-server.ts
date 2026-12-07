/**
 * The Zettel Server of `stop.test.ts`, bundled like the real one and run in its own process: `serve` of
 * `main.ts` on the data directory `argv[2]`, behind a (pretend) proxy, with `fake-zettel-host.mjs` (`argv[3]`) as
 * zettel-host. Ends like the real one does: on SIGINT, SIGTERM or the admin API's stop.
 */
import { parseCommand } from "../args";
import { serve } from "../serve";

const [dataDir, fakeHost] = process.argv.slice(2);
const args = parseCommand(["serve", "--data", dataDir, "--behind-proxy", "--public-url", "https://zettel.example.test", "--port", "0", "--admin-port", "0", "--no-auto-backup"]);

if (args.command !== "serve") throw new Error("serve erwartet");
serve(args, { command: process.execPath, args: [fakeHost, "--mode", "ok"] }).catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
