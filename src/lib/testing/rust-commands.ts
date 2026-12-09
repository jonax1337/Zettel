// Test helper: reads the Tauri commands from the Rust sources. Imported only by tests.
const RUST = import.meta.glob<string>("../../../src-tauri/src/**/*.rs", {
  query: "?raw",
  import: "default",
  eager: true,
});

/** Parameters Tauri fills itself rather than from the invoke arguments. */
const INJECTED = /^(AppHandle|State<|Window|WebviewWindow|Webview)/;

const camelCase = (name: string) => name.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

/** The invoke argument names of a Rust command, from its signature. */
export function rustArguments(command: string): string[] | null {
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

/** The commands the app registers in `generate_handler!` (lib.rs), without the module path. */
export function registeredCommands(): string[] {
  const lib = RUST["../../../src-tauri/src/lib.rs"];
  const handler = /generate_handler!\[([^\]]*)\]/.exec(lib);
  if (!handler) throw new Error("generate_handler! not found in lib.rs");
  return handler[1]
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "")
    .map((entry) => entry.split("::").pop()!);
}
