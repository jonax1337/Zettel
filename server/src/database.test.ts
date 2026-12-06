import { describe, expect, it } from "vitest";
import { createCallQueue, openNodeDatabase } from "$lib/db/driver-node";
import { ServerDatabase } from "./database";
import { HttpError } from "./reply";

/** Each open is a new database that knows how often it was opened. */
function database(failOpenFrom = Infinity) {
  let opened = 0;
  const server = new ServerDatabase(
    () => {
      if (++opened >= failOpenFrom) throw new Error("Datei beschädigt");
      const db = openNodeDatabase(":memory:");
      db.exec(`CREATE TABLE t (v); INSERT INTO t VALUES (${opened})`);
      return db;
    },
    (db) => createCallQueue(db),
  );
  server.connect();
  const generation = () => server.core.read(async () => (server.connection.prepare("SELECT v FROM t").all() as { v: number }[])[0].v);
  return { server, generation };
}

const refusal = (e: unknown) => (e instanceof HttpError ? e.reply : e);

describe("ServerDatabase", () => {
  it("lets the calls accepted before a replacement finish first, and refuses the ones after it", async () => {
    const { server, generation } = database();
    const order: string[] = [];
    const slow = server.core.write(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      order.push("accepted call");
    });

    const replacing = server.replace(async () => {
      order.push("replacement");
      server.disconnect();
    });
    const refused = await generation().catch(refusal);
    await Promise.all([slow, replacing]);

    expect(order).toEqual(["accepted call", "replacement"]);
    expect(refused).toMatchObject({ status: 503, body: { error: { code: "RESTORING" } } });
    expect(await generation()).toBe(2);
  });

  it("opens the database again when the replacement fails after it closed it, and takes calls again", async () => {
    const { server, generation } = database();

    await expect(
      server.replace(async () => {
        server.disconnect();
        throw new Error("Abbruch");
      }),
    ).rejects.toThrow("Abbruch");

    expect(await generation()).toBe(2);
  });

  it("keeps the open database when the replacement fails before it closed it", async () => {
    const { server, generation } = database();

    await expect(server.replace(async () => { throw new Error("Abbruch"); })).rejects.toThrow("Abbruch");

    expect(await generation()).toBe(1);
  });

  it("answers 503 UNAVAILABLE, not an error of the file, when the database cannot be opened after a replacement", async () => {
    const { server, generation } = database(2);

    await expect(server.replace(async () => server.disconnect())).rejects.toThrow("Datei beschädigt");

    expect(await generation().catch(refusal)).toMatchObject({ status: 503, body: { error: { code: "UNAVAILABLE" } } });
    await expect(Promise.resolve().then(() => server.connection.prepare("SELECT 1"))).rejects.toThrow("nicht geöffnet");
  });

  it("runs one replacement at a time", async () => {
    const { server } = database();
    const first = server.replace(() => new Promise((resolve) => setTimeout(resolve, 20)));

    await expect(server.replace(async () => undefined)).rejects.toMatchObject({ reply: { status: 503 } });
    await first;
  });
});
