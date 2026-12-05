import { describe, expect, it } from "vitest";
import { HOST_COMMANDS } from "$lib/host";
import { rustArguments, registeredCommands } from "$lib/testing/rust-commands";
import { DEVICE_COMMAND_ARGS, LOCAL_ONLY_COMMAND_ARGS } from "./commands";

const SOURCES = import.meta.glob<string>(["/src/**/*.ts", "/src/**/*.svelte", "!/src/**/*.test.ts"], {
  query: "?raw",
  import: "default",
  eager: true,
});

/** The only places that may talk to Tauri directly. */
const TAURI_ALLOWED = [/\/lib\/device\//, /\/lib\/host\.ts$/, /\/lib\/db\/driver-tauri\.ts$/];

const DEVICE_COMMANDS = Object.keys(DEVICE_COMMAND_ARGS) as (keyof typeof DEVICE_COMMAND_ARGS)[];
const LOCAL_ONLY_COMMANDS = Object.keys(LOCAL_ONLY_COMMAND_ARGS) as (keyof typeof LOCAL_ONLY_COMMAND_ARGS)[];

describe("device commands", () => {
  it.each(DEVICE_COMMANDS)("%s takes the arguments its Rust command declares", (command) => {
    expect(rustArguments(command)).toEqual([...DEVICE_COMMAND_ARGS[command]]);
  });

  it.each(LOCAL_ONLY_COMMANDS)("local-only %s takes the arguments its Rust command declares", (command) => {
    expect(rustArguments(command)).toEqual([...LOCAL_ONLY_COMMAND_ARGS[command]]);
  });

  it("every registered command is exactly one of host, device or local-only", () => {
    const listed = [...HOST_COMMANDS, ...DEVICE_COMMANDS, ...LOCAL_ONLY_COMMANDS];
    expect(new Set(listed).size).toBe(listed.length);
    expect([...listed].sort()).toEqual([...registeredCommands()].sort());
  });

  it("only device/, host.ts and the Tauri database driver import @tauri-apps", () => {
    const offenders = Object.entries(SOURCES)
      .filter(([path]) => !TAURI_ALLOWED.some((allowed) => allowed.test(path)))
      .filter(([, source]) => /(?:from\s+|import\s*\(\s*)["']@tauri-apps\//.test(source))
      .map(([path]) => path);
    expect(offenders).toEqual([]);
  });

  it("are invoked only through device.call", () => {
    const deviceCommands = new Set<string>([...DEVICE_COMMANDS, ...LOCAL_ONLY_COMMANDS]);
    const offenders: string[] = [];
    for (const [path, source] of Object.entries(SOURCES)) {
      if (path.endsWith("/lib/device/commands.ts")) continue;
      for (const call of source.matchAll(/\binvoke\s*(?:<[^>]*>)?\s*\(\s*["'`](\w+)["'`]/g)) {
        if (deviceCommands.has(call[1])) offenders.push(`${path}: ${call[1]}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
