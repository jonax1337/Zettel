/**
 * What the assistant "Diesen PC zum Server machen" decides, apart from showing it: where an interrupted run resumes, what
 * the address step offers, who may take the data over, when this app counts as paired with the server on this PC, when
 * the server may be removed. The component holds the state and shows it; the commands are in `device/server-install.ts`
 * and `device/server-admin.ts`. Nothing here is kept between runs: the state of the setup is read from the PC.
 */
import type { ConnectionMode } from "$lib/device/connection-mode";
import type {
  Autostart,
  FolderState,
  NetworkProfile,
  ServerSetupInfo,
  SetupAdapter,
  SetupState,
} from "$lib/device/server-setup";

/** The port the server listens on for devices unless told otherwise (`DEFAULT_PORT` in `server/src/args.ts`). */
export const DEFAULT_SERVER_PORT = 8420;

/** The address of the server on this PC for this app: the pairing goes over loopback, whatever the PC's address in the network (plan 6.7). */
const LOOPBACK_HOST = "127.0.0.1";
const HTTPS_DEFAULT_PORT = 443;

export type SetupStep = "folder" | "address" | "install" | "data" | "pairing" | "switch";

/** In the order the assistant takes them. */
export const SETUP_STEPS: readonly { step: SetupStep; label: string }[] = [
  { step: "folder", label: "Datenordner" },
  { step: "address", label: "Adresse" },
  { step: "install", label: "Firewall und Autostart" },
  { step: "data", label: "Daten" },
  { step: "pairing", label: "Koppeln" },
  { step: "switch", label: "Verbunden" },
];

export function nextStep(step: SetupStep): SetupStep | null {
  const index = SETUP_STEPS.findIndex((entry) => entry.step === step);
  return SETUP_STEPS[index + 1]?.step ?? null;
}

export function previousStep(step: SetupStep): SetupStep | null {
  const index = SETUP_STEPS.findIndex((entry) => entry.step === step);
  return SETUP_STEPS[index - 1]?.step ?? null;
}

/** What the PC and the server say; everything the resume decision rests on. */
export type ResumeFacts = {
  install: SetupState;
  /** The server's own description; `null` while it does not answer (not running, or starting). */
  server: ServerSetupInfo | null;
};

/** Task and rule of this installation are there, and the file that tells the app where the server's data is. */
export function isInstalled(install: SetupState): boolean {
  return install.task?.ours === true && install.rule !== null && install.setup !== null;
}

/** A task at the place of ours that is not ours: the setup neither changes nor removes it, so the assistant stops. */
export function hasForeignTask(install: SetupState): boolean {
  return install.task !== null && !install.task.ours;
}

/**
 * Where an interrupted assistant goes on, from where task, folder and server stand:
 * nothing set up (or somebody else's task) starts at the data folder; a folder the setup file names but a task or
 * rule that is missing resumes before the elevated step, with that folder; a server that does not answer waits at
 * the elevated step; an open setup that has no address yet (the run ended before it was given) takes it, otherwise the
 * data; a finished one pairs. The pairing in the key store decides nothing here: only the pairing step can tell whether
 * the server still knows its token, and a pairing left from a removed server would offer a switch to one that does not.
 */
export function resumeStep(facts: ResumeFacts): SetupStep {
  const { install, server } = facts;
  if (!isInstalled(install)) {
    return install.setup !== null && !hasForeignTask(install) ? "address" : "folder";
  }
  if (server === null) return "install";
  if (server.state === "done") return "pairing";
  return server.address === null && !server.addressOverridden ? "address" : "data";
}

/** The setup of the server on this PC was begun and is not through: the assistant has something to resume. */
export function setupPending(facts: ResumeFacts): boolean {
  if (facts.install.setup === null && !isInstalled(facts.install)) return false;
  return !isInstalled(facts.install) || facts.server === null || facts.server.state === "open";
}

/** Whether `address` (from the key store) is the pairing this app makes with the server on this PC. */
export function pairedWithThisServer(address: string | null, setup: SetupState["setup"]): boolean {
  if (address === null || setup === null) return false;
  let url: URL;
  try {
    url = new URL(address);
  } catch {
    return false;
  }
  return (
    url.protocol === "https:" &&
    url.hostname === LOOPBACK_HOST &&
    Number(url.port || HTTPS_DEFAULT_PORT) === setup.port
  );
}

// ---- Address ----

export type AddressOption = {
  /** The address of the PC in that network, the one the server's links will carry. */
  address: string;
  label: string;
  /** Why this one is probably not the home network, or a hint about its profile. */
  note: string | null;
  adapter: SetupAdapter;
};

const KIND_NOTES: Record<SetupAdapter["kind"], string | null> = {
  home: null,
  noGateway: "Ohne Gateway: vermutlich ein Kabel ohne Router.",
  vpn: "VPN: Geräte im Heimnetz erreichen diese Adresse meist nicht.",
  virtual: "Virtueller Adapter (Hyper-V, WSL, VirtualBox, VMware): nur für Programme auf diesem PC.",
};

/** One option per address, in the order of the adapters (the home network first). */
export function addressOptions(adapters: readonly SetupAdapter[]): AddressOption[] {
  return adapters.flatMap((adapter) =>
    adapter.addresses.map((address) => ({
      address,
      label: `${adapter.name}: ${address}`,
      note: KIND_NOTES[adapter.kind],
      adapter,
    })),
  );
}

/** The home network's address is preselected; without one the user chooses (or types a name). */
export function preselectedAddress(options: readonly AddressOption[]): string | null {
  return options.find((option) => option.adapter.kind === "home")?.address ?? null;
}

const HOST_PATTERN = /^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$/;
const MAX_HOST_LENGTH = 253;

const MAX_PORT = 65535;

/** Why `text` cannot be the port the server listens on; `null` when it can. */
export function portProblem(text: string): string | null {
  const port = Number(text.trim());
  return text.trim() !== "" && Number.isInteger(port) && port >= 1 && port <= MAX_PORT
    ? null
    : "Der Port ist eine ganze Zahl von 1 bis 65535.";
}

/** Why `text` cannot be the name of this PC in the home network; `null` when it can. */
export function hostProblem(text: string): string | null {
  const host = text.trim();
  if (host === "") return "Bitte gib einen Namen oder eine Adresse an.";
  if (host.length > MAX_HOST_LENGTH || !HOST_PATTERN.test(host)) {
    return "Bitte nur den Namen oder die Adresse eintragen, ohne https:// und ohne Port, etwa zettel.heim.";
  }
  return null;
}

/** `https://<host>:<port>`, the origin the server's links and the phone's pairing carry. */
export function serverAddress(host: string, port: number): string {
  return `https://${host.trim()}:${port}`;
}

const IPV4_PATTERN = /^\d{1,3}(\.\d{1,3}){3}$/;

/**
 * The stored address names an IPv4 address that no adapter of this PC has any more (the router gave it another one).
 * A name in the home network (`zettel.heim`) is never stale: the PC's adapters say nothing about it.
 */
export function storedAddressIsStale(stored: string | null, adapters: readonly SetupAdapter[]): boolean {
  if (stored === null) return false;
  let host: string;
  try {
    host = new URL(stored).hostname;
  } catch {
    return false;
  }
  if (!IPV4_PATTERN.test(host)) return false;
  return !adapters.some((adapter) => adapter.addresses.includes(host));
}

/** The adapter whose address `address` (`https://<host>:<port>`) is; `undefined` for a name or an address of no adapter. */
export function adapterOfAddress(address: string | null, adapters: readonly SetupAdapter[]): SetupAdapter | undefined {
  if (address === null) return undefined;
  try {
    const host = new URL(address).hostname;
    return adapters.find((adapter) => adapter.addresses.includes(host));
  } catch {
    return undefined;
  }
}

const PROFILE_LABELS: Record<NetworkProfile, string> = {
  private: "Privat",
  public: "Öffentlich",
  domain: "Domäne",
};

export function profileLabel(profile: NetworkProfile | null): string {
  return profile === null ? "unbekannt" : PROFILE_LABELS[profile];
}

/** The firewall rule opens the port for private networks only, so a public home network keeps phones out. */
export function publicNetworkHint(profile: NetworkProfile | null): string | null {
  return profile === "public"
    ? "Windows stuft dein Netzwerk als öffentlich ein. Die Firewall-Regel gilt nur für private Netzwerke, deshalb erreicht ein Handy den Server nicht. Stelle das Netzwerkprofil in den Windows-Einstellungen auf „Privat“; Zettel ändert die Einstufung nicht."
    : null;
}

// ---- Data ----

export type DataChoice = "takeOver" | "empty";

export type DataContext = {
  /** The app works on the sandbox data set; `null` when that could not be read (then nothing is taken over). */
  sandbox: boolean | null;
  /** The app works on a server's data, not on a database of this PC. */
  connected: boolean;
};

/**
 * Taking the data over backs up the data set of this PC and restores it into the server. The sandbox holds test data, a
 * connected app holds none of its own (the backup would be a server's): both can only start empty, and so can an app
 * that cannot tell whether it works on the sandbox.
 */
export function canTakeOverData(context: DataContext): boolean {
  return context.sandbox === false && !context.connected;
}

export function dataChoices(context: DataContext): DataChoice[] {
  return canTakeOverData(context) ? ["takeOver", "empty"] : ["empty"];
}

export function takeOverUnavailableReason(context: DataContext): string | null {
  if (canTakeOverData(context)) return null;
  if (context.connected) {
    return "Diese App arbeitet gerade mit den Daten eines Zettel Servers. Auf diesem PC liegen keine eigenen Daten, die sie übernehmen könnte.";
  }
  return context.sandbox === null
    ? "Zettel konnte nicht feststellen, ob diese App mit der Sandbox arbeitet. Deshalb fängt der Server leer an."
    : "In der Sandbox liegen nur Testdaten. Sie lassen sich nicht auf den Server übernehmen, der Server fängt leer an.";
}

/**
 * The takeover replaces data the server has: a device is paired already (the setup link can no longer import), or the
 * folder held the data of a server. The server keeps its earlier state as a backup first.
 */
export function takeOverReplacesData(server: ServerSetupInfo | null, folder: FolderState | null): boolean {
  return folder === "existingServerData" || server?.setupLink.import === false;
}

export const TAKEOVER_REPLACES_NOTE =
  "An diesem Server ist schon ein Gerät gekoppelt, oder sein Ordner enthielt Daten. Die Übernahme ersetzt seine Daten durch die Daten dieses PCs; der Server sichert seinen bisherigen Stand vorher als Backup in seinem Backup-Ordner.";

// ---- Pairing ----

export type PairingStatus =
  | { kind: "none" }
  | { kind: "this" }
  /** Paired with another server; `canUnpair` only while the run works on local data. */
  | { kind: "other"; address: string; canUnpair: boolean };

export function pairingStatus(
  pairedAddress: string | null,
  setup: SetupState["setup"],
  runningMode: ConnectionMode,
): PairingStatus {
  if (pairedAddress === null) return { kind: "none" };
  if (pairedWithThisServer(pairedAddress, setup)) return { kind: "this" };
  return { kind: "other", address: pairedAddress, canUnpair: runningMode === "local" };
}

/** What the server list shows for this app. */
export function desktopDeviceName(serverName: string): string {
  return `Desktop-App auf ${serverName}`;
}

// ---- Mode ----

export type ModeOffer =
  /** This run already works on the server. */
  | "connected"
  /** The next start will; nothing to choose, only the restart. */
  | "restartOnly"
  | "offer";

export function modeOffer(runningMode: ConnectionMode, nextMode: ConnectionMode): ModeOffer {
  if (runningMode === "connected") return "connected";
  return nextMode === "connected" ? "restartOnly" : "offer";
}

// ---- The server on this PC ----

export type RemovalContext = {
  install: SetupState;
  pairedAddress: string | null;
  runningMode: ConnectionMode;
  nextMode: ConnectionMode;
};

/** There is something to remove: the file of the setup, or a task that is ours. */
export function hasServerSetup(install: SetupState): boolean {
  return install.setup !== null || install.task?.ours === true;
}

/**
 * Why "Entfernen" is not offered; `null` when it is. A server this app works on (this run, or the next start) stays
 * until the app is back on local data, restart included.
 */
export function removalBlock(context: RemovalContext): string | null {
  if (!pairedWithThisServer(context.pairedAddress, context.install.setup)) return null;
  if (context.runningMode === "connected" || context.nextMode === "connected") {
    return "Diese App arbeitet mit dem Server auf diesem PC. Stelle unter „Lokal oder verbunden“ auf Lokal um und starte Zettel neu; danach lässt er sich entfernen.";
  }
  return null;
}

export function canRemoveServer(context: RemovalContext): boolean {
  return hasServerSetup(context.install) && removalBlock(context) === null;
}

const AUTOSTART_LABELS: Record<Autostart, string> = {
  boot: "Beim Start des PCs",
  logon: "Bei deiner Anmeldung: Der Server läuft nur, solange du angemeldet bist",
  other: "Die Aufgabe wurde geändert",
};

export type StateFact = { label: string; value: string; warn: boolean };

/** What "Server auf diesem PC" lists: state, task, rule, network profile. */
export function serverPcFacts(install: SetupState): StateFact[] {
  const task = install.task;
  const rule = install.rule;
  return [
    install.running
      ? { label: "Zustand", value: "Läuft", warn: false }
      : { label: "Zustand", value: "Läuft nicht", warn: true },
    task === null
      ? { label: "Aufgabe", value: "Fehlt", warn: true }
      : !task.ours
        ? { label: "Aufgabe", value: "Gehört nicht zu dieser Zettel-Installation", warn: true }
        : {
            label: "Aufgabe",
            value: task.restarts ? AUTOSTART_LABELS[task.autostart] : `${AUTOSTART_LABELS[task.autostart]}; ohne Neustart nach einem Absturz`,
            warn: task.autostart !== "boot" || !task.restarts,
          },
    rule === null
      ? { label: "Firewall-Regel", value: "Fehlt", warn: true }
      : {
          label: "Firewall-Regel",
          value: `${rule.enabled ? "Port " + (rule.port ?? "?") : "Ausgeschaltet"}, ${rule.privateOnly ? "nur private Netzwerke" : "nicht auf private Netzwerke beschränkt"}`,
          warn: !rule.enabled || !rule.privateOnly,
        },
    {
      label: "Netzwerkprofil",
      value: profileLabel(install.homeProfile),
      warn: install.homeProfile === "public",
    },
  ];
}
