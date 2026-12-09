import { readFileSync } from "node:fs";
import { readImageChoice } from "../update-agent/env-file";
import type { Exec } from "../update-agent/docker";
import { IMAGE_VERSION_LABEL } from "../update-agent/protocol";

/** How an image behaves once the fake daemon starts a container from it. */
export type ImageBehaviour = "healthy" | "unhealthy" | "exits";

const COMPOSE_PREFIX_LENGTH = 7; // compose, --project-directory <dir>, -f <file>, --env-file <file>

/**
 * Docker as the updater sees it, behind `Exec`: images, the one container of the server, the project's `.env`. It answers the
 * commands the updater runs (and fails the test on any other), records every command as the argument array it got, and lets a
 * test decide how an image behaves, which command fails, and what happens at a command (`before`).
 */
export class FakeDocker {
  /** Every command, as given to `execFile`. */
  readonly commands: string[][] = [];
  /** What the registry has: the image reference and the version label of that image. */
  readonly registry = new Map<string, string>();
  readonly pulled = new Set<string>();
  readonly behaviour = new Map<string, ImageBehaviour>();
  /** The commands that fail, by their first words (`compose up`, `pull`), with the message. */
  readonly failing = new Map<string, string>();
  /** Runs before a command is answered; throws to make it fail. */
  before: (args: string[]) => void = () => undefined;
  server = { id: "0123456789ab", version: "0.32.0", running: true, health: "healthy" as string | null };  restarts = 0;

  /** `hostProject`: where the project folder is on the host, which the updater hands to Compose as its project directory. */
  constructor(private readonly hostProject = "/srv/zettel") {}

  /** The commands as strings, with the compose prefix (project directory, files) left out. */
  get lines(): string[] {
    return this.commands.map((args) => (args[0] === "compose" ? ["compose", ...args.slice(COMPOSE_PREFIX_LENGTH)] : args).join(" "));
  }

  readonly exec: Exec = async (file, args) => {
    if (file !== "docker") throw new Error(`Der Updater ruft nur docker auf, nicht ${file}.`);
    const argv = [...args];
    this.commands.push(argv);
    const failure = [...this.failing].find(([prefix]) => this.lines.at(-1)!.startsWith(prefix));
    if (failure) throw new Error(failure[1]);
    this.before(argv);
    return argv[0] === "compose" ? this.compose(argv) : this.docker(argv);
  };

  private docker(args: string[]): string {
    const [command, ...rest] = args;
    if (command === "inspect" && rest[0] === "--format") return this.hostProject;
    if (command === "inspect") {
      const { version, running, health } = this.server;
      return JSON.stringify([{ State: { Running: running, Health: health === null ? undefined : { Status: health } }, Config: { Labels: { [IMAGE_VERSION_LABEL]: version } } }]);
    }
    if (command === "pull") {
      if (!this.registry.has(rest[0])) throw new Error(`manifest for ${rest[0]} not found`);
      this.pulled.add(rest[0]);
      return "";
    }
    if (command === "image" && rest[0] === "inspect") return `${this.registry.get(rest.at(-1)!) ?? ""}\n`;
    if (command === "restart") {
      this.restarts += 1;
      this.server.running = true;
      return rest[0];
    }
    if (command === "rm") return "";
    throw new Error(`Unbekannter docker-Befehl: ${args.join(" ")}`);
  }

  private compose(args: string[]): string {
    const [flag1, , flag2, , flag3, envFile] = args.slice(1, COMPOSE_PREFIX_LENGTH);
    if (flag1 !== "--project-directory" || args[2] !== this.hostProject || flag2 !== "-f" || flag3 !== "--env-file") throw new Error(`Compose ohne Projektordner und Dateien: ${args.join(" ")}`);
    const [sub, ...rest] = args.slice(COMPOSE_PREFIX_LENGTH);
    if (sub === "ps") return `${this.server.id}\n`;
    if (sub === "stop") {
      this.server.running = false;
      return "";
    }
    if (sub === "up" && rest.at(-1) === "zettel") return this.up(envFile);
    if (sub === "run" && rest.includes("update-rollback")) return "";
    if (sub === "run" && rest.includes("handoff")) return "";
    if (sub === "up" && rest.at(-1) === "selbst-update") return "";
    throw new Error(`Unbekannter Compose-Befehl: ${args.join(" ")}`);
  }

  /** `up -d --wait`: starts the container from the image `.env` names, and fails the way Compose does when it does not come up healthy. */
  private up(envFile: string): string {
    const { version } = readImageChoice(readFileSync(envFile, "utf8"));
    if (version === null) throw new Error("Die .env nennt keine Version.");
    const behaviour = this.behaviour.get(version) ?? "healthy";
    this.server = { ...this.server, version, running: behaviour === "healthy" || behaviour === "unhealthy", health: behaviour === "healthy" ? "healthy" : "unhealthy" };
    if (behaviour !== "healthy") throw new Error(`container ${this.server.id} is unhealthy`);
    return "";
  }
}
