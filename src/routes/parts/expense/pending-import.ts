/** The expense list hands a receipt to the editor, which opens on another route. */
export type PendingImport = {
  path: string;
  /** A receipt from the Eingang folder leaves it once the expense is saved. */
  fromInbox: boolean;
};

let pending: PendingImport | null = null;

export function setPendingImport(next: PendingImport): void {
  pending = next;
}

export function takePendingImport(): PendingImport | null {
  const taken = pending;
  pending = null;
  return taken;
}

/**
 * Runs the import once the data it matches against has loaded, whether or not loading
 * succeeded, and not at all when the editor was left in the meantime.
 */
export async function importWhenReady(
  path: string,
  ready: Promise<unknown>,
  isAlive: () => boolean,
  run: (path: string) => void | Promise<void>,
): Promise<void> {
  await ready.catch(() => undefined);
  if (isAlive()) await run(path);
}
