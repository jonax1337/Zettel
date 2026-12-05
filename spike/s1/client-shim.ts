// Replaces src/lib/db/client.ts in the spike bundle: same exports, node driver underneath.
import { execute, select } from "./driver-node";

export { execute, select };

export function toSqlBool(value: boolean | null | undefined): 0 | 1 {
  return value ? 1 : 0;
}

export function containsPattern(term: string): string | null {
  const trimmed = term.trim();
  return trimmed === "" ? null : `%${trimmed}%`;
}

export async function insert(query: string, bindings: unknown[] = []): Promise<number> {
  const { lastInsertId } = await execute(query, bindings);
  return lastInsertId;
}

export function isSandboxActive(): Promise<boolean> {
  return Promise.resolve(false);
}
