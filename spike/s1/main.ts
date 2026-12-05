// Spike S1 (throwaway). Usage:
//   node dist/s1.mjs migrate <db>
//   node dist/s1.mjs work <db> <seconds>
//   node dist/s1.mjs check <db>
import { openDatabase, runCall, stats } from "./driver-node";
import { createCustomer } from "$lib/db/queries";
import { createProject } from "$lib/db/projects";
import {
  createTimeEntry,
  deleteTimeEntry,
  getRunningTimer,
  listTimeEntries,
  startTimer,
  stopTimer,
} from "$lib/db/time-entries";
import { createInvoice, issueInvoice, listInvoices } from "$lib/db/invoices";

const MIGRATIONS = import.meta.glob<string>("../../src/lib/db/migrations/*.sql", {
  query: "?raw",
  import: "default",
  eager: true,
});

const [mode, path, secondsArg, pauseArg, walArg] = process.argv.slice(2);
const pauseMs = Number(pauseArg ?? 0);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function migrate() {
  const db = openDatabase(path);
  if (walArg === "wal" || secondsArg === "wal") db.exec("PRAGMA journal_mode=WAL");
  for (const file of Object.keys(MIGRATIONS).sort()) db.exec(MIGRATIONS[file]);
  const [{ user_version }] = db.prepare("PRAGMA user_version").all() as { user_version: number }[];
  const [{ journal_mode }] = db.prepare("PRAGMA journal_mode").all() as { journal_mode: string }[];
  console.log(JSON.stringify({ migrated: Object.keys(MIGRATIONS).length, user_version, journal_mode }));
}

async function work() {
  openDatabase(path);
  const seconds = Number(secondsArg ?? 10);
  const customerId = await runCall(() =>
    createCustomer({
      name: "Spike GmbH",
      street: "Weg 1",
      postalCode: "12345",
      city: "Berlin",
      country: "DE",
      email: null,
      phone: null,
      vatId: null,
      notes: null,
      contactPerson: null,
    } as never),
  );
  const projectId = await runCall(() => createProject({ customerId, name: "Spike", hourlyRateCent: 9000 }));

  // A call that fails half-way must leave nothing behind.
  const before = (await runCall(() => listTimeEntries({}))).length;
  await runCall(async () => {
    await createTimeEntry({
      projectId,
      entryDate: Math.floor(Date.now() / 1000),
      description: "rolled back",
      timing: { mode: "duration", durationMinutes: 5 },
    });
    throw new Error("Absichtlich");
  }).catch(() => undefined);
  const after = (await runCall(() => listTimeEntries({}))).length;
  if (after !== before) throw new Error(`rollback failed: ${before} -> ${after}`);

  const end = Date.now() + seconds * 1000;
  let entries = 0;
  let invoices = 0;
  const latencies: number[] = [];
  while (Date.now() < end) {
    const t0 = performance.now();
    const id = await runCall(() =>
      createTimeEntry({
        projectId,
        entryDate: Math.floor(Date.now() / 1000),
        description: "node",
        timing: { mode: "duration", durationMinutes: 15 },
      }),
    );
    entries++;
    if (entries % 5 === 0) await runCall(() => deleteTimeEntry(id));
    if (!(await runCall(() => getRunningTimer()))) await runCall(() => startTimer(projectId, "Timer"));
    else await runCall(() => stopTimer());
    if (entries % 10 === 0) {
      const draft = await runCall(() =>
        createInvoice({
          customerId,
          issueDate: Math.floor(Date.now() / 1000),
          deliveryDate: null,
          dueDate: Math.floor(Date.now() / 1000) + 14 * 86400,
          notes: null,
          paymentTerms: null,
          reverseChargeType: "none",
          supplyKind: "services",
          items: [{ description: "Arbeit", quantity: 1.5, unit: "Std", unitPrice: 9000, vatRate: 19 }],
        } as never),
      );
      await runCall(() => issueInvoice(draft));
      invoices++;
    }
    await runCall(() => listInvoices({}));
    await runCall(() => listTimeEntries({}));
    latencies.push(performance.now() - t0);
    if (pauseMs) await sleep(pauseMs);
  }
  latencies.sort((a, b) => a - b);
  const p = (q: number) => latencies[Math.min(latencies.length - 1, Math.floor(q * latencies.length))].toFixed(1);
  console.log(
    JSON.stringify({
      node: process.version,
      entries,
      invoices,
      calls: stats.calls,
      rollbacks: stats.rollbacks,
      maxBeginWaitMs: stats.maxBeginWaitMs.toFixed(1),
      avgBeginWaitMs: (stats.totalBeginWaitMs / stats.calls).toFixed(2),
      loopMs: { p50: p(0.5), p99: p(0.99), max: p(1) },
    }),
  );
}

async function check() {
  const db = openDatabase(path);
  const q = (s: string) => db.prepare(s).all();
  console.log(
    JSON.stringify({
      timeEntries: q("SELECT COUNT(*) AS n FROM time_entries"),
      invoicesIssued: q("SELECT COUNT(*) AS n FROM invoices WHERE number NOT LIKE 'DRAFT-%'"),
      duplicateNumbers: q("SELECT number, COUNT(*) c FROM invoices GROUP BY number HAVING c > 1"),
      seals: q("SELECT COUNT(*) AS n FROM invoice_seals"),
      runningTimers: q("SELECT COUNT(*) AS n FROM time_entries WHERE started_at IS NOT NULL AND ended_at IS NULL"),
      integrity: q("PRAGMA integrity_check"),
      fk: q("PRAGMA foreign_key_check"),
    }),
  );
}

const run = { migrate, work, check }[mode as "migrate" | "work" | "check"];
run().catch((e) => {
  console.error("FEHLER", e);
  process.exit(1);
});
