/** One line of the server's log; the log goes to stdout, one event per line. */
export type Log = (line: string) => void;

export const stdoutLog: Log = (line) => {
  process.stdout.write(`${new Date().toISOString()} ${line}\n`);
};
