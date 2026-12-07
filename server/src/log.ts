import { appendFileSync, existsSync, mkdirSync, renameSync, statSync } from "node:fs";
import { dirname } from "node:path";

/** One line of the server's log; the log goes to stdout, one event per line, or to a file (`--log-file`). */
export type Log = (line: string) => void;

const stamped = (line: string): string => `${new Date().toISOString()} ${line}\n`;

export const stdoutLog: Log = (line) => {
  process.stdout.write(stamped(line));
};

/** The log `--log-file` asks for: that file, or stdout when there is none. */
export const logTo = (logFile: string | undefined): Log => (logFile === undefined ? stdoutLog : fileLog(logFile));

/**
 * Writes the error that ends the process to `log`, before Node ends it. Node reports it on stderr, which a program
 * without a console (the server of the Windows installer) does not have, so nothing would say why it stopped.
 * `uncaughtExceptionMonitor` also sees an unhandled promise rejection (origin `unhandledRejection`) and does not
 * stop Node's own handling; the log is written synchronously, so the line is in the file when the process ends.
 */
export function logFatalErrors(log: Log, emitter: { on(event: "uncaughtExceptionMonitor", listener: (error: Error, origin: NodeJS.UncaughtExceptionOrigin) => void): unknown } = process): void {
  emitter.on("uncaughtExceptionMonitor", (error, origin) => {
    log(`Nicht abgefangener Fehler (${origin}): ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
  });
}

/** A log file never grows past this: the next line starts a new file and the full one stays as `<name>.1`. */
export const LOG_FILE_MAX_BYTES = 1_048_576;

/**
 * The log in a file, for a server that has no console (the Task Scheduler starts it, and the executable in
 * the Windows installer is a program without a console window). The file is created with its last folder
 * on the first line; the folders above must exist, so that the log never makes the data directory before the
 * server has prepared it. A line that cannot be written goes to stdout instead, with the reason once: a log
 * that fails must not stop the server.
 */
export function fileLog(path: string, maxBytes = LOG_FILE_MAX_BYTES): Log {
  let size = existsSync(path) ? statSync(path).size : 0;
  let folderMade = false;
  let failed = false;

  function toStdout(reason: unknown, text: string): void {
    if (!failed) {
      failed = true;
      process.stdout.write(stamped(`Die Protokolldatei ${path} lässt sich nicht schreiben: ${reason instanceof Error ? reason.message : String(reason)}`));
    }
    process.stdout.write(text);
  }

  return (line) => {
    const text = stamped(line);
    const bytes = Buffer.byteLength(text);
    try {
      if (!folderMade) {
        mkdirSync(dirname(path), { mode: 0o700 });
      }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") return toStdout(e, text);
    }
    folderMade = true;
    try {
      if (size > 0 && size + bytes > maxBytes) {
        try {
          renameSync(path, `${path}.1`);
          size = 0;
        } catch {
          // The earlier file cannot be replaced (an editor holds it open, say): the log keeps growing, and no line is lost.
        }
      }
      appendFileSync(path, text);
      size += bytes;
    } catch (e) {
      toStdout(e, text);
    }
  };
}
