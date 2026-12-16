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
const ROLLBACK_NAME = "zettel-update-rollback";
/** The project name the compose file gives (`name: zettel`) and the labels Compose puts on what it creates. */
const COMPOSE_LABELS = ["com.docker.compose.project=zettel", `com.docker.compose.service=${ZETTEL_SERVICE}`, "com.docker.compose.oneoff=False"];
const REPO_DIGEST = /^[a-z0-9][a-z0-9./:_-]*@(sha256:[0-9a-f]{64})$/;
const DOCKER = "docker";

export type ContainerState = { running: boolean; health: string | null; version: string | null };

type InspectedContainer = {
  Image?: string;
  State?: { Running?: boolean; Health?: { Status?: string } };
  Config?: { Labels?: Record<string, string> };
};

/** The mount of the project folder in this container: where on the host it comes from, which Compose needs as its project directory. */
export async function projectSource(exec: Exec, hostname: string, mount = PROJECT_DIR): Promise<string> {
  const format = `{{ range .Mounts }}{{ if eq .Destination "${mount}" }}{{ .Source }}{{ end }}{{ end }}`;
  const source = (await exec(DOCKER, ["inspect", "--type", "container", "--format", format, hostname])).trim();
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

  /** The container of the server, running or not; a one-off container of the same service (`compose run`, the rollback) is not it. */
  private async containerId(): Promise<string> {
    const filters = COMPOSE_LABELS.flatMap((label) => ["--filter", `label=${label}`]);
    const id = (await this.exec(DOCKER, ["ps", "-a", "-q", ...filters])).trim();
    if (!CONTAINER_ID.test(id)) throw new Error(`Der Container des Servers ist nicht eindeutig zu finden (${JSON.stringify(id)}).`);
    return id;
  }

  private async inspectContainer(): Promise<InspectedContainer | undefined> {
    const [container] = JSON.parse(await this.exec(DOCKER, ["inspect", "--type", "container", await this.containerId()])) as InspectedContainer[];
    return container;
  }

  async inspectServer(): Promise<ContainerState> {
    const container = await this.inspectContainer();
    return { running: container?.State?.Running === true, health: container?.State?.Health?.Status ?? null, version: container?.Config?.Labels?.[IMAGE_VERSION_LABEL] ?? null };
  }

  /** The digest the image of the running server has in `repository` (the registry it came from), null when it has none there, as an image that was loaded from a file. */
  async runningDigest(repository: string): Promise<string | null> {
    const image = (await this.inspectContainer())?.Image;
    if (!image || !/^sha256:[0-9a-f]{64}$/.test(image)) throw new Error("Das Image des laufenden Servers ist nicht zu bestimmen.");
    const digests = JSON.parse(await this.exec(DOCKER, ["image", "inspect", "--format", "{{ json .RepoDigests }}", image])) as unknown;
    if (!Array.isArray(digests)) return null;
    for (const entry of digests) {
      const match = typeof entry === "string" ? REPO_DIGEST.exec(entry) : null;
      if (match && entry.slice(0, entry.indexOf("@")) === repository) return match[1];
    }
    return null;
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

  /**
   * `update-rollback` of the image `.env` names, in a container of its own with the volumes of the server, while the server is stopped.
   * The container has a name: when an updater was killed while it ran, the daemon goes on with it, and the next one waits for it
   * instead of starting a second one on the same data.
   */
  async rollbackData(): Promise<void> {
    const earlier = (await this.exec(DOCKER, ["ps", "-a", "-q", "--filter", `name=^${ROLLBACK_NAME}$`])).trim();
    if (earlier !== "" && (await this.earlierRollbackSucceeded())) return;
    await this.compose(["run", "--rm", "--no-deps", "-T", "--user", SERVER_UID, "--name", ROLLBACK_NAME, ZETTEL_SERVICE, "update-rollback", "--data", "/data"]);
  }

  /**
   * Waits for the rollback container an earlier updater left behind, removes it and tells whether it ran to exit code 0. One that never
   * started (the updater died between Compose's create and start) did nothing, though `docker wait` answers 0 for it at once.
   */
  private async earlierRollbackSucceeded(): Promise<boolean> {
    const status = (await this.exec(DOCKER, ["inspect", "--type", "container", "--format", "{{ .State.Status }}", ROLLBACK_NAME]).catch(() => "")).trim();
    const exitCode = status === "created" ? "" : (await this.exec(DOCKER, ["wait", ROLLBACK_NAME]).catch(() => "")).trim();
    await this.exec(DOCKER, ["rm", "-f", ROLLBACK_NAME]).catch(() => undefined);
    return exitCode === "0";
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
