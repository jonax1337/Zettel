/**
 * The Zettel Server of `connected.test.ts`, bundled like the real one and run in its own process:
 * behind a (pretend) proxy on the data directory `argv[2]`, with `fake-zettel-host.mjs` (`argv[3]`)
 * as zettel-host. Pairs a desktop app through the admin listener and the pairing route, prints the
 * port and the token as one line of JSON, and ends when stdin closes.
 */
import { join } from "node:path";
import { ADMIN_HEADER, readAdminAccess } from "../admin";
import { LOOPBACK, startServer, type RunningServer } from "../server";

const [dataDir, fakeHost] = process.argv.slice(2);

async function postJson(url: string, body: unknown, headers: Record<string, string> = {}): Promise<Record<string, string>> {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`${url}: ${res.status} ${await res.text()}`);
  return (await res.json()) as Record<string, string>;
}

async function pairDesktop(server: RunningServer): Promise<string> {
  const admin = readAdminAccess(join(dataDir, "state"));
  const { code } = await postJson(`http://${LOOPBACK}:${admin.port}/api/codes`, { role: "desktop" }, { [ADMIN_HEADER]: admin.key });
  const { token } = await postJson(`http://${LOOPBACK}:${server.port}/api/v1/pair`, { code, deviceName: "Desktop-Test", platform: "windows" });
  return token;
}

startServer({
  dataDir,
  port: 0,
  adminPort: 0,
  transport: { kind: "proxy" },
  publicUrl: "https://zettel.example.test",
  zettelHost: { command: process.execPath, args: [fakeHost, "--mode", "ok"] },
  log: () => {},
})
  .then(async (server) => {
    process.stdout.write(`${JSON.stringify({ port: server.port, token: await pairDesktop(server) })}\n`);
    process.stdin.on("end", () => void server.close().then(() => process.exit(0)));
    process.stdin.resume();
  })
  .catch((e: unknown) => {
    console.error(e);
    process.exit(1);
  });
