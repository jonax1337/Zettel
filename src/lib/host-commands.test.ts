import { describe, expect, it } from "vitest";
import { HOST_COMMAND_ARGS, HOST_COMMANDS } from "./host";

const RUST = import.meta.glob<string>("../../src-tauri/src/**/*.rs", {
  query: "?raw",
  import: "default",
  eager: true,
});

const SOURCES = import.meta.glob<string>(["../**/*.ts", "../**/*.svelte", "!../**/*.test.ts"], {
  query: "?raw",
  import: "default",
  eager: true,
});

/** Parameters Tauri fills itself rather than from the invoke arguments. */
const INJECTED = /^(AppHandle|State<|Window|WebviewWindow|Webview)/;

const camelCase = (name: string) => name.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

/** The invoke argument names of a Rust command, from its signature. */
function rustArguments(command: string): string[] | null {
  for (const source of Object.values(RUST)) {
    const match = new RegExp(
      String.raw`#\[tauri::command[^\]]*\]\s*(?:pub(?:\(crate\))?\s+)?(?:async\s+)?fn\s+${command}\s*(?:<[^>]*>)?\s*\(([^)]*)\)`,
    ).exec(source);
    if (!match) continue;
    return match[1]
      .split(/,(?![^<]*>)/)
      .map((param) => param.trim())
      .filter((param) => param !== "")
      .map((param) => {
        const [name, type] = param.replace(/^mut\s+/, "").split(/:\s*/);
        return { name, type: type ?? "" };
      })
      .filter(({ type }) => !INJECTED.test(type))
      .map(({ name }) => camelCase(name));
  }
  return null;
}

describe("host commands", () => {
  it.each(HOST_COMMANDS)("%s takes the arguments its Rust command declares", (command) => {
    expect(rustArguments(command)).toEqual([...HOST_COMMAND_ARGS[command]]);
  });

  it("are listed for zettel-host in host-commands.json (update with `pnpm test -- -u host-commands`)", async () => {
    const fixture = {
      note: "Generated from HOST_COMMAND_ARGS in src/lib/host.ts by host-commands.test.ts; the commands zettel-host must offer.",
      commands: HOST_COMMANDS.map((name) => ({ name, args: [...HOST_COMMAND_ARGS[name]] })),
    };
    await expect(JSON.stringify(fixture, null, 2) + "\n").toMatchFileSnapshot("./host-commands.json");
  });

  it("are invoked only through host.ts", () => {
    const hostCommands = new Set<string>(HOST_COMMANDS);
    const offenders: string[] = [];
    for (const [path, source] of Object.entries(SOURCES)) {
      if (path.endsWith("/lib/host.ts")) continue;
      for (const call of source.matchAll(/\binvoke\s*(?:<[^>]*>)?\s*\(\s*([^,)\s]+)/g)) {
        const literal = /^["'`](\w+)["'`]$/.exec(call[1]);
        // A computed command name could be a host command; route it through host.call.
        if (!literal || hostCommands.has(literal[1])) offenders.push(`${path}: invoke(${call[1]}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
