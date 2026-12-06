import { execute, select } from "./client";

/**
 * An operation the Zettel Server took over from a phone's outbox (docs/server-und-mobile.md,
 * "Genau-einmal"): written in the same transaction as the operation, so a repetition of the same
 * `opId` finds it and gets the stored result instead of a second entry.
 */
export type ClientOp = {
  opId: string;
  deviceId: string;
  kind: string;
  /** JSON of the answer given when the operation was applied. */
  result: string;
  appliedAt: number;
};

type ClientOpRow = { op_id: string; device_id: string; kind: string; result: string; applied_at: number };

export async function findClientOp(opId: string): Promise<ClientOp | null> {
  const [row] = await select<ClientOpRow>("SELECT * FROM client_ops WHERE op_id = ?", [opId]);
  return row ? { opId: row.op_id, deviceId: row.device_id, kind: row.kind, result: row.result, appliedAt: row.applied_at } : null;
}

export async function recordClientOp(op: ClientOp): Promise<void> {
  await execute("INSERT INTO client_ops (op_id, device_id, kind, result, applied_at) VALUES (?, ?, ?, ?, ?)", [
    op.opId,
    op.deviceId,
    op.kind,
    op.result,
    op.appliedAt,
  ]);
}
