import { device } from "./commands";

/** Where the installer put `zettel-cli`; null when this installation ships none (development, AppImage). */
export function cliPath(): Promise<string | null> {
  return device.call("cli_path");
}
