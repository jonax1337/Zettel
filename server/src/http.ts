import type { IncomingMessage, ServerResponse } from "node:http";
import type { Log } from "./log";

/** Mobile API versions this server speaks (plan: "Mobile-API v1"). */
export const API_VERSIONS = [1] as const;

type Reply = { status: number; body: unknown; headers?: Record<string, string> };

const error = (status: number, code: string, message: string, headers?: Record<string, string>): Reply => ({
  status,
  body: { error: { code, message } },
  headers,
});

function route(method: string, path: string): Reply {
  if (path === "/api/v1/meta") {
    // Without a token only the supported versions; name, version and role follow with devices (3.2).
    if (method !== "GET") return error(405, "METHOD_NOT_ALLOWED", "Nur GET ist erlaubt.", { allow: "GET" });
    return { status: 200, body: { apiVersions: API_VERSIONS } };
  }
  return error(404, "NOT_FOUND", "Diesen Endpunkt gibt es nicht.");
}

/** The path of the request target, or null when it is none (`//`, `http://[`). */
function requestPath(target: string | undefined): string | null {
  try {
    return new URL(target ?? "/", "http://localhost").pathname;
  } catch {
    return null;
  }
}

/** Answers one request as JSON and logs method, path, status and duration (never the query or body). */
export function handleRequest(req: IncomingMessage, res: ServerResponse, log: Log): void {
  const started = performance.now();
  const method = req.method ?? "GET";
  const path = requestPath(req.url);
  let reply: Reply;
  try {
    reply = path === null ? error(400, "BAD_REQUEST", "Ungültiges Anfrageziel.") : route(method, path);
  } catch (e) {
    log(`Fehler bei ${method} ${path}: ${e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
    reply = error(500, "INTERNAL", "Interner Fehler des Servers.");
  }
  res.writeHead(reply.status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
    ...reply.headers,
  });
  res.end(JSON.stringify(reply.body));
  log(`${method} ${path ?? "(ungültiges Ziel)"} ${reply.status} ${Math.round(performance.now() - started)} ms`);
}
