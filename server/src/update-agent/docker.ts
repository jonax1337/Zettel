/**
 * The Docker commands the updater runs, as argument arrays for `execFile` and never as a shell line: nothing it reads of a
 * file or an image is ever parsed by a shell. `Exec` is the one seam; the tests put a fake daemon behind it.
 */
import { execFile } from "node:child_process";
import { IMAGE_VERSION_LABEL, PROJECT_DIR, UPDATER_SERVICE, ZETTEL_SERVICE } from "./protocol";

/** Runs `file` with `args` and answers its standard output; rejects with the error text when it exits with anything but 0. */
export type Exec = (file: string, args: readonly string[], options?: { timeoutMs?: number }) => Promise<string>;

const OUTPUT_LIMIT_BYTES = 8 * 1024 * 1024;
/** A pull of a large image over a slow line, a start that waits for a migration: longer than any of them takes. */
const COMMAND_TIMEOUT_MS = 30 * 60_000;

export const execDocker: Exec = (file, args, { timeoutMs = COMMAND_TIMEOUT_MS } = {}) =>
  new Promise((resolve, reject) => {
    execFile(file, [...args], { maxBuffer: OUTPUT_LIMIT_BYTES, timeout: timeoutMs, encoding: "utf8" }, (error, stdout, stderr) => {
      if (error) reject(new Error(`${file} ${args.slice(0, 4).join(" ")}: ${(stderr || error.message).trim().slice(-1000)}`));
      else resolve(stdout);
    });
  });

/** The uid of the server's user in the image; the rollback runs as it, so that what it writes belongs to the server. */
const SERVER_UID = "10001";
const CONTAINER_ID = /^[0-9a-f]{12,64}$/;
const HANDOFF_NAME = "zettel-update-handoff";
const DOCKER = "docker";

export type ContainerState = { running: boolean; health: string | null; version: string | null };

/** The mount of the project folder in this container: where on the host it comes from, which Compose needs as its project directory. */
export async function projectSource(exec: Exec, hostname: string, mount = PROJECT_DIR): Promise<string> {
  const format = `{{ range .Mounts }}{{ if eq .Destination "${mount}" }}{{ .Source }}{{ end }}{{ end }}`;
  const source = (await exec(DOCKER, ["inspect", "--format", format, hostname])).trim();
  if (!source.startsWith("/") || /[\0\r\n]/.test(source)) throw new Error(`Der Ordner von ${mount} auf dem Host ist nicht zu bestimmen (docker inspect nennt ${JSON.stringify(source)}).`);
  return source;
}

export class Docker {
  /** `projectDirectory` is the folder on the host (`projectSource`); the files are read through `mount`, where this container has them. */
  constructor(
    private readonly exec: Exec,
    private readonly projectDirectory: string,
    private readonly mount = PROJECT_DIR,
  ) {}

  private compose(args: readonly string[], options?: { timeoutMs?: number }): Promise<string> {
    const project = ["--project-directory", this.projectDirectory, "-f", `${this.mount}/compose.yml`, "--env-file", `${this.mount}/.env`];
    return this.exec(DOCKER, ["compose", ...project, ...args], options);
  }

  /** The container of the server, running or not. */
  private async containerId(): Promise<string> {
    const id = (await this.compose(["ps", "-a", "-q", ZETTEL_SERVICE])).trim();
    if (!CONTAINER_ID.test(id)) throw new Error(`Der Container des Servers ist nicht eindeutig zu finden (${JSON.stringify(id)}).`);
    return id;
  }

  async inspectServer(): Promise<ContainerState> {
    const [container] = JSON.parse(await this.exec(DOCKER, ["inspect", await this.containerId()])) as {
      State?: { Running?: boolean; Health?: { Status?: string } };
      Config?: { Labels?: Record<string, string> };
    }[];
    return { running: container?.State?.Running === true, health: container?.State?.Health?.Status ?? null, version: container?.Config?.Labels?.[IMAGE_VERSION_LABEL] ?? null };
  }

  /** The version of the image the server runs, from its label. */
  async runningVersion(): Promise<string> {
    const { version } = await this.inspectServer();
    if (version === null) throw new Error("Das Image des Servers trägt keine Version (Label org.opencontainers.image.version).");
    return version;
  }

  pull(reference: string): Promise<string> {
    return this.exec(DOCKER, ["pull", reference]);
  }

  async imageVersion(reference: string): Promise<string> {
    return (await this.exec(DOCKER, ["image", "inspect", "--format", `{{ index .Config.Labels "${IMAGE_VERSION_LABEL}" }}`, reference])).trim();
  }

  /** Starts the server on the image `.env` names and waits until it is healthy; Compose exits with an error when it is not within `waitSeconds`. */
  up(waitSeconds: number): Promise<string> {
    return this.compose(["up", "-d", "--no-deps", "--pull", "never", "--wait", "--wait-timeout", String(waitSeconds), ZETTEL_SERVICE], { timeoutMs: (waitSeconds + 120) * 1000 });
  }

  stop(): Promise<string> {
    return this.compose(["stop", ZETTEL_SERVICE]);
  }

  /** `update-rollback` of the image `.env` names, in a container of its own with the volumes of the server, while the server is stopped. */
  rollbackData(): Promise<string> {
    return this.compose(["run", "--rm", "--no-deps", "-T", "--user", SERVER_UID, ZETTEL_SERVICE, "update-rollback", "--data", "/data"]);
  }

  /** The abort of a held server: it starts again, in the version it is, and its snapshot goes stale. */
  async restartServer(): Promise<void> {
    await this.exec(DOCKER, ["restart", await this.containerId()]);
  }

  /** A container that replaces this one: recreating oneself dies in the middle (exit 137), the other one does it from outside. */
  async startHandoff(): Promise<void> {
    await this.exec(DOCKER, ["rm", "-f", HANDOFF_NAME]).catch(() => undefined);
    await this.compose(["run", "-d", "--rm", "--no-deps", "--name", HANDOFF_NAME, UPDATER_SERVICE, "update-agent", "handoff"]);
  }

  /** What the handoff container does: the updater service on the image `.env` names now. */
  recreateUpdater(): Promise<string> {
    return this.compose(["up", "-d", "--no-deps", "--pull", "never", UPDATER_SERVICE]);
  }
}
