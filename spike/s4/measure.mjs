// Spike S4: starts the executable N times and measures. node measure.mjs <exe> <zettel-host> <workdir> [runs]
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, rmSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";

const [exe, hostBin, work, runsArg] = process.argv.slice(2);
const runs = Number(runsArg ?? 10);
const data = resolve(work, "data");
const db = resolve(data, "zettel.db");
rmSync(work, { recursive: true, force: true });
mkdirSync(data, { recursive: true });

let t = performance.now();
const migrated = JSON.parse(execFileSync(hostBin, ["migrate", db], { encoding: "utf8" }));
const migrateMs = performance.now() - t;

function once() {
  const start = performance.now();
  return new Promise((ok, fail) => {
    const p = spawn(exe, [hostBin, data, db], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    let err = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (err += d));
    p.on("exit", (code) => {
      if (code !== 0) return fail(new Error(`exit ${code}: ${err}`));
      ok({ wallMs: performance.now() - start, report: JSON.parse(out.trim()), stderr: err });
    });
  });
}

function serve() {
  const start = performance.now();
  return new Promise((ok, fail) => {
    const p = spawn(exe, [hostBin, data, db, "--serve", "0"], { stdio: ["ignore", "pipe", "inherit"] });
    createInterface({ input: p.stdout }).once("line", async (line) => {
      const listeningMs = performance.now() - start;
      const { listening } = JSON.parse(line);
      const res = await fetch(`http://127.0.0.1:${listening}/invoices`);
      const body = await res.json();
      const firstResponseMs = performance.now() - start;
      p.kill("SIGTERM");
      ok({ listeningMs, firstResponseMs, status: res.status, invoices: body.length });
    });
    p.on("error", fail);
  });
}

const results = [];
for (let i = 0; i < runs; i++) results.push(await once());
const wall = results.map((r) => r.wallMs).sort((a, b) => a - b);
const ready = results.map((r) => r.report.readyMs).sort((a, b) => a - b);
const median = (xs) => Math.round(xs[Math.floor(xs.length / 2)] * 10) / 10;
const served = await serve();
const round = (x) => Math.round(x * 10) / 10;

console.log(
  JSON.stringify(
    {
      platform: `${process.platform}-${process.arch}`,
      exeMB: round(statSync(exe).size / 1024 / 1024),
      hostMB: round(statSync(hostBin).size / 1024 / 1024),
      migrate: { latest: migrated.latest, ms: round(migrateMs) },
      runs,
      first: { wallMs: round(results[0].wallMs), readyMs: results[0].report.readyMs },
      median: { wallMs: median(wall), readyMs: median(ready) },
      max: { wallMs: round(wall.at(-1)) },
      report: results.at(-1).report,
      stderr: results[0].stderr.trim(),
      serve: { ...served, listeningMs: round(served.listeningMs), firstResponseMs: round(served.firstResponseMs) },
    },
    null,
    2,
  ),
);
