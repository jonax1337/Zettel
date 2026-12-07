import { execFile } from "node:child_process";
import { windowsTool } from "./data-dir";

/** Runs `schtasks.exe` with these arguments; the tests put another in its place. */
export type RunSchtasks = (args: string[]) => Promise<void>;

const runSchtasks: RunSchtasks = (args) =>
  new Promise((resolve, reject) => {
    execFile(windowsTool("schtasks.exe"), args, { windowsHide: true }, (error, stdout, stderr) => {
      if (error) reject(new Error(`schtasks ${args.join(" ")}: ${(stderr || stdout || error.message).trim()}`));
      else resolve();
    });
  });

/**
 * Starts the task of the Task Scheduler that the Windows assistant set up (`\Zettel\Server <SID>`, the `task` of
 * `server-setup.json`): the server of the app that was just installed over the old one. The user may start their own
 * task without an administrator (spike S6).
 */
export async function startTask(name: string, run: RunSchtasks = runSchtasks, platform: NodeJS.Platform = process.platform): Promise<void> {
  if (platform !== "win32") throw new Error("Die Aufgabenplanung gibt es nur unter Windows.");
  await run(["/Run", "/TN", name]);
}
