import { describe, expect, it } from "vitest";
import { migratedDatabase } from "./sqlite-test-db";

const insert = "INSERT INTO client_ops (op_id, device_id, kind, result, applied_at) VALUES (?, 'device-1', 'time.create', ?, 1)";
const OP_ID = "0b6e4c6e-5c1a-4d8e-9d1f-2f1e0c7a9b10";

describe("client_ops", () => {
  it("keeps one row per operation id, so the server can answer a repetition with the stored result", () => {
    const db = migratedDatabase();
    db.prepare(insert).run(OP_ID, '{"id":3}');

    expect(() => db.prepare(insert).run(OP_ID, '{"id":4}')).toThrow(/UNIQUE constraint failed: client_ops.op_id/);
    expect(db.prepare("SELECT result FROM client_ops WHERE op_id = ?").all(OP_ID)).toEqual([{ result: '{"id":3}' }]);
  });

  it("takes only JSON as result and an id of at most 64 characters", () => {
    const db = migratedDatabase();

    expect(() => db.prepare(insert).run(OP_ID, "angewendet")).toThrow(/CHECK constraint failed/);
    expect(() => db.prepare(insert).run("x".repeat(65), "{}")).toThrow(/CHECK constraint failed/);
    expect(() => db.prepare(insert).run("", "{}")).toThrow(/CHECK constraint failed/);
  });

  it("has no audit trigger", () => {
    const db = migratedDatabase();

    expect(db.prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'client_ops'").all()).toEqual([]);
  });
});
