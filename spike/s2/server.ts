// Spike S2: POST /rpc with the call table generated from the same manifest.
// @ts-expect-error no @types/node
import { createServer } from "node:http";
// @ts-expect-error virtual module
import { FINGERPRINT, TABLE } from "virtual:core-table";
import { decode, encode, type RpcRequest, type RpcResult } from "./codec";
import { openDatabase, runCall } from "./driver-node";

const [path, portArg] = process.argv.slice(2);
openDatabase(path);
const table = TABLE as Record<string, (...a: unknown[]) => Promise<unknown>>;

createServer(async (req: any, res: any) => {
  if (req.method !== "POST" || req.url !== "/rpc") return res.writeHead(404).end();
  let body = "";
  for await (const chunk of req) body += chunk;
  let request: RpcRequest;
  try {
    request = decode<RpcRequest>(body);
  } catch {
    return res.writeHead(400).end();
  }
  if (request.v !== FINGERPRINT) {
    return res.writeHead(409, { "content-type": "application/json" }).end(JSON.stringify({ server: FINGERPRINT, app: request.v }));
  }
  const results: RpcResult[] = [];
  for (const call of request.calls) {
    const fn = Object.hasOwn(table, call.fn) ? table[call.fn] : undefined;
    if (!fn) {
      results.push({ id: call.id, ok: false, error: { message: `Unbekannte Funktion ${call.fn}` } });
      continue;
    }
    try {
      results.push({ id: call.id, ok: true, value: await runCall(() => fn(...call.args)) });
    } catch (e) {
      results.push({ id: call.id, ok: false, error: { message: e instanceof Error ? e.message : String(e) } });
    }
    console.log(call.fn, results.at(-1)!.ok ? "ok" : "error");
  }
  res.writeHead(200, { "content-type": "text/plain" }).end(encode({ results }));
}).listen(Number(portArg ?? 8787), "127.0.0.1", () =>
  console.log(`rpc on 127.0.0.1:${portArg ?? 8787}, ${Object.keys(table).length} functions, v=${FINGERPRINT}`),
);
