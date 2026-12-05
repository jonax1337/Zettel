import { describe, expect, it } from "vitest";
import { HOST_COMMAND_ARGS, HOST_COMMANDS } from "./host";
import { rustArguments } from "./testing/rust-commands";

const SOURCES = import.meta.glob<string>(["../**/*.ts", "../**/*.svelte", "!../**/*.test.ts"], {
  query: "?raw",
  import: "default",
  eager: true,
});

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
