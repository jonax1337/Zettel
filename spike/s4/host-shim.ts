// Replaces src/lib/host.ts in the spike bundle: host.call over `zettel-host serve`, one JSON line each way.
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { join } from "node:path";

type Pending = { resolve: (v: unknown) => void; reject: (e: Error) => void };
let child: ChildProcessWithoutNullStreams | null = null;
let nextId = 1;
const pending = new Map<number, Pending>();

export function startHost(binary: string, dataDir: string): void {
  child = spawn(binary, ["serve", "--data", dataDir], { stdio: ["pipe", "pipe", "inherit"] });
  createInterface({ input: child.stdout }).on("line", (line) => {
    const msg = JSON.parse(line) as { id: number; success: boolean; result?: unknown; error?: { message: string } };
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    if (msg.success) p.resolve(msg.result);
    else p.reject(new Error(msg.error?.message ?? "Host-Fehler"));
  });
}

export function stopHost(): void {
  child?.stdin.end();
}

export const host = {
  call<T = unknown>(command: string, payload: Record<string, unknown> = {}): Promise<T> {
    if (!child) return Promise.reject(new Error("Kein Host gestartet."));
    const id = nextId++;
    return new Promise<T>((resolve, reject) => {
      pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      child!.stdin.write(JSON.stringify({ id, command, payload }) + "\n");
    });
  },
};

export const joinHostPath = (...paths: string[]): Promise<string> => Promise.resolve(join(...paths));
