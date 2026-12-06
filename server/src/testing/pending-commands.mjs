// The host commands the real zettel-host still refuses as NOT_AVAILABLE, read from its PENDING list
// (src-tauri/host/src/commands.rs) so that the stand-in and the tests cannot drift from it: when a
// package moves a command out of PENDING, the stand-in answers it again and the tests expect that.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const COMMANDS = resolve(import.meta.dirname, "../../../src-tauri/host/src/commands.rs");

export function pendingHostCommands() {
  const block = /pub static PENDING[^=]*=\s*&\[([\s\S]*?)\n\];/.exec(readFileSync(COMMANDS, "utf8"))?.[1];
  const commands = [...(block ?? "").matchAll(/\(\s*"(\w+)",\s*"([^"]*)"\s*\)/g)].map(([, name, follows]) => ({ name, follows }));
  if (commands.length === 0) throw new Error("Die PENDING-Liste von zettel-host ist nicht mehr zu lesen (src-tauri/host/src/commands.rs).");
  return commands;
}
