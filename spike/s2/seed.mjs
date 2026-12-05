// Spike S2: migrate a fresh file, then seed through the RPC endpoint itself.
import { DatabaseSync } from "node:sqlite";
import { readdirSync, readFileSync } from "node:fs";
import { stringify, parse } from "devalue";
const [cmd, a, b] = process.argv.slice(2);
if (cmd === "migrate") {
  const db = new DatabaseSync(a);
  const dir = "src/lib/db/migrations";
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) db.exec(readFileSync(`${dir}/${f}`, "utf8"));
  db.close();
} else {
  const [url, v] = [a, b];
  let id = 1;
  const call = async (fn, ...args) => {
    const r = await fetch(url, { method: "POST", body: stringify({ v, calls: [{ id: id++, fn, args }] }) });
    if (r.status !== 200) return { status: r.status, body: await r.text() };
    return parse(await r.text()).results[0];
  };
  const c = await call("db/queries.createCustomer", { name: "Beispiel GmbH", street: "Weg 1", postalCode: "10115", city: "Berlin", country: "DE", email: null, phone: null, vatId: null, notes: null, contactPerson: null });
  const p = await call("db/projects.createProject", { customerId: c.value, name: "Website", hourlyRateCent: 9000 });
  const now = Math.floor(Date.now() / 1000);
  await call("db/time-entries.createTimeEntry", { projectId: p.value, entryDate: now, description: "Konzept per RPC", timing: { mode: "duration", durationMinutes: 90 } });
  // listTimeEntries() with no argument: undefined must reach the default parameter.
  const list = await call("db/time-entries.listTimeEntries", undefined);
  console.log("list:", list.ok, list.value.length, list.value[0]?.description, typeof list.value[0]?.entryDate);
  console.log("error text:", JSON.stringify(await call("db/time-entries.updateTimeEntry", 999, { projectId: p.value, entryDate: now, description: "x", timing: { mode: "duration", durationMinutes: 1 } })));
  console.log("unknown fn:", JSON.stringify(await call("db/client.execute", "DROP TRIGGER x")));
  const wrong = await fetch(url, { method: "POST", body: stringify({ v: "alt", calls: [] }) });
  console.log("wrong version:", wrong.status, await wrong.text());
}
