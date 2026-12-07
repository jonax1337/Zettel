import { describe, expect, it } from "vitest";
import type { ServerSetupInfo, SetupAdapter, SetupState } from "$lib/device/server-setup";
import {
  SETUP_STEPS,
  addressOptions,
  adapterOfAddress,
  canRemoveServer,
  canTakeOverData,
  dataChoices,
  desktopDeviceName,
  hasForeignTask,
  hostProblem,
  isInstalled,
  modeOffer,
  nextStep,
  pairedWithThisServer,
  pairingStatus,
  preselectedAddress,
  previousStep,
  profileLabel,
  publicNetworkHint,
  removalBlock,
  resumeStep,
  serverAddress,
  portProblem,
  serverPcFacts,
  setupPending,
  storedAddressIsStale,
  takeOverReplacesData,
  takeOverUnavailableReason,
  type ResumeFacts,
} from "./server-setup-state";

const SETUP_FILE = { version: 1, dataDir: "D:\\Zettel Server", port: 8420, task: "\\Zettel\\Server S-1-5-21" } as const;
const OWN_TASK = { ours: true, autostart: "boot", restarts: true } as const;
const OWN_RULE = { enabled: true, privateOnly: true, program: "C:\\Zettel\\server\\zettel-server.exe", port: 8420 };
const THIS_SERVER = "https://127.0.0.1:8420/";

function installState(patch: Partial<SetupState> = {}): SetupState {
  return { task: OWN_TASK, rule: OWN_RULE, running: true, homeProfile: "private", setup: SETUP_FILE, ...patch };
}

const NOTHING: SetupState = { task: null, rule: null, running: false, homeProfile: "private", setup: null };

function server(state: "open" | "done", patch: Partial<ServerSetupInfo> = {}): ServerSetupInfo {
  return {
    name: "BUERO-PC",
    address: null,
    effectiveAddress: "https://192.168.178.32:8420",
    addressOverridden: false,
    state,
    setupLink: { import: false, address: false },
    ...patch,
  };
}

function facts(patch: Partial<ResumeFacts> = {}): ResumeFacts {
  return { install: installState(), server: server("open"), ...patch };
}

function adapter(patch: Partial<SetupAdapter>): SetupAdapter {
  return {
    name: "Ethernet",
    description: "Realtek PCIe GbE Family Controller",
    addresses: ["192.168.178.32"],
    gateway: "192.168.178.1",
    kind: "home",
    profile: "private",
    ...patch,
  };
}

describe("the steps", () => {
  it("run folder, address, elevated step, data, pairing, mode", () => {
    expect(SETUP_STEPS.map((entry) => entry.step)).toEqual(["folder", "address", "install", "data", "pairing", "switch"]);
  });

  it("lead from one to the next and back, and end at both sides", () => {
    expect(nextStep("folder")).toBe("address");
    expect(nextStep("install")).toBe("data");
    expect(nextStep("pairing")).toBe("switch");
    expect(nextStep("switch")).toBeNull();
    expect(previousStep("address")).toBe("folder");
    expect(previousStep("folder")).toBeNull();
  });
});

describe("resumeStep", () => {
  it("starts at the data folder when nothing is set up", () => {
    expect(resumeStep(facts({ install: NOTHING, server: null }))).toBe("folder");
  });

  it("resumes before the elevated step, with the folder, when the file is there but the task is missing", () => {
    expect(resumeStep(facts({ install: installState({ task: null }), server: null }))).toBe("address");
  });

  it("resumes before the elevated step when only the firewall rule is missing", () => {
    expect(resumeStep(facts({ install: installState({ rule: null }) }))).toBe("address");
  });

  it("starts over at the folder when a task that is not ours stands in the way", () => {
    const install = installState({ task: { ours: false, autostart: "boot", restarts: true }, setup: null });
    expect(hasForeignTask(install)).toBe(true);
    expect(resumeStep(facts({ install, server: null }))).toBe("folder");
  });

  it("starts over at the folder when the task is ours but no file says where the data is", () => {
    expect(resumeStep(facts({ install: installState({ setup: null }), server: null }))).toBe("folder");
  });

  it("waits at the elevated step while a set-up server does not answer", () => {
    expect(resumeStep(facts({ server: null }))).toBe("install");
  });

  it("takes the data while the setup of the server is open and has its address", () => {
    expect(resumeStep(facts({ server: server("open", { address: "https://192.168.178.32:8420" }) }))).toBe("data");
  });

  it("skips the data for good once the server's setup is done", () => {
    expect(resumeStep(facts({ server: server("done") }))).toBe("pairing");
  });

  it("asks for the address of an open server that has none yet", () => {
    expect(resumeStep(facts({ server: server("open", { address: null }) }))).toBe("address");
  });

  it("does not ask for an address that the server's start has given (`--public-url`)", () => {
    expect(resumeStep(facts({ server: server("open", { address: null, addressOverridden: true }) }))).toBe("data");
  });
});

describe("setupPending", () => {
  it("is not for a PC where no setup was begun", () => {
    expect(setupPending(facts({ install: NOTHING, server: null }))).toBe(false);
  });

  it("is for a setup that has the file but not the task, or a server that does not answer, or an open setup", () => {
    expect(setupPending(facts({ install: installState({ task: null }), server: null }))).toBe(true);
    expect(setupPending(facts({ server: null }))).toBe(true);
    expect(setupPending(facts({ server: server("open") }))).toBe(true);
  });

  it("is not for a finished setup", () => {
    expect(setupPending(facts({ server: server("done") }))).toBe(false);
  });
});

describe("portProblem", () => {
  it("takes the ports of a computer", () => {
    for (const text of ["8420", " 1 ", "65535"]) expect(portProblem(text), text).toBeNull();
  });

  it("refuses everything else", () => {
    for (const text of ["", "0", "65536", "84.20", "abc", "-1"]) expect(portProblem(text), text).not.toBeNull();
  });
});

describe("isInstalled", () => {
  it("needs our task, the rule and the file", () => {
    expect(isInstalled(installState())).toBe(true);
    expect(isInstalled(installState({ task: null }))).toBe(false);
    expect(isInstalled(installState({ rule: null }))).toBe(false);
    expect(isInstalled(installState({ setup: null }))).toBe(false);
    expect(isInstalled(installState({ task: { ours: false, autostart: "boot", restarts: true } }))).toBe(false);
  });
});

describe("pairedWithThisServer", () => {
  it("is the loopback address with the port of the setup", () => {
    expect(pairedWithThisServer(THIS_SERVER, SETUP_FILE)).toBe(true);
    expect(pairedWithThisServer("https://127.0.0.1:8420", SETUP_FILE)).toBe(true);
  });

  it("is not another port, host, scheme or no pairing at all", () => {
    expect(pairedWithThisServer("https://127.0.0.1:9000/", SETUP_FILE)).toBe(false);
    expect(pairedWithThisServer("https://192.168.178.32:8420/", SETUP_FILE)).toBe(false);
    expect(pairedWithThisServer("https://localhost:8420/", SETUP_FILE)).toBe(false);
    expect(pairedWithThisServer("http://127.0.0.1:8420/", SETUP_FILE)).toBe(false);
    expect(pairedWithThisServer(null, SETUP_FILE)).toBe(false);
    expect(pairedWithThisServer(THIS_SERVER, null)).toBe(false);
    expect(pairedWithThisServer("kein link", SETUP_FILE)).toBe(false);
  });

  it("takes the default HTTPS port for an address without one", () => {
    expect(pairedWithThisServer("https://127.0.0.1/", { ...SETUP_FILE, port: 443 })).toBe(true);
  });
});

describe("the address step", () => {
  const adapters = [
    adapter({}),
    adapter({ name: "Ethernet 2", addresses: ["10.0.0.7"], gateway: null, kind: "noGateway", profile: null }),
    adapter({ name: "Tailscale", addresses: ["100.64.0.2"], gateway: null, kind: "vpn", profile: null }),
    adapter({ name: "vEthernet (WSL)", addresses: ["172.30.64.1", "172.30.64.2"], gateway: null, kind: "virtual", profile: null }),
  ];

  it("lists every address with its adapter and says what a VPN or a virtual one is", () => {
    const options = addressOptions(adapters);

    expect(options.map((option) => option.address)).toEqual(["192.168.178.32", "10.0.0.7", "100.64.0.2", "172.30.64.1", "172.30.64.2"]);
    expect(options[0].note).toBeNull();
    expect(options[1].note).toMatch(/Gateway/);
    expect(options[2].note).toMatch(/VPN/);
    expect(options[3].note).toMatch(/Virtuell/);
  });

  it("preselects the home network, none when there is none", () => {
    expect(preselectedAddress(addressOptions(adapters))).toBe("192.168.178.32");
    expect(preselectedAddress(addressOptions(adapters.slice(1)))).toBeNull();
    expect(preselectedAddress([])).toBeNull();
  });

  it("builds the address from a host and the port", () => {
    expect(serverAddress("192.168.178.32", 8420)).toBe("https://192.168.178.32:8420");
    expect(serverAddress(" zettel.heim ", 9000)).toBe("https://zettel.heim:9000");
  });

  it("takes a name in the home network", () => {
    expect(hostProblem("zettel.heim")).toBeNull();
    expect(hostProblem("buero-pc")).toBeNull();
    expect(hostProblem("192.168.178.32")).toBeNull();
  });

  it("refuses an empty entry, a scheme, a port, a path and spaces", () => {
    for (const text of ["", "  ", "https://zettel.heim", "zettel.heim:8420", "zettel.heim/x", "zettel heim", "-zettel", "zettel."]) {
      expect(hostProblem(text), text).not.toBeNull();
    }
  });
});

describe("adapterOfAddress", () => {
  const adapters = [adapter({}), adapter({ name: "WLAN", addresses: ["192.168.2.45"], profile: "public" })];

  it("finds the adapter that has the address", () => {
    expect(adapterOfAddress("https://192.168.2.45:8420", adapters)?.name).toBe("WLAN");
  });

  it("finds none for a name, an unknown address or no address", () => {
    expect(adapterOfAddress("https://zettel.heim:8420", adapters)).toBeUndefined();
    expect(adapterOfAddress("https://10.9.9.9:8420", adapters)).toBeUndefined();
    expect(adapterOfAddress(null, adapters)).toBeUndefined();
  });
});

describe("storedAddressIsStale", () => {
  const adapters = [adapter({})];

  it("is an IPv4 address that no adapter has any more", () => {
    expect(storedAddressIsStale("https://192.168.178.40:8420", adapters)).toBe(true);
  });

  it("is not an address an adapter still has", () => {
    expect(storedAddressIsStale("https://192.168.178.32:8420", adapters)).toBe(false);
  });

  it("is never a name in the home network, which the adapters say nothing about", () => {
    expect(storedAddressIsStale("https://zettel.heim:8420", adapters)).toBe(false);
  });

  it("is not when no address is stored", () => {
    expect(storedAddressIsStale(null, adapters)).toBe(false);
  });
});

describe("the network profile", () => {
  it("names the profiles in German", () => {
    expect(profileLabel("private")).toBe("Privat");
    expect(profileLabel("public")).toBe("Öffentlich");
    expect(profileLabel("domain")).toBe("Domäne");
    expect(profileLabel(null)).toBe("unbekannt");
  });

  it("warns about a public home network only", () => {
    expect(publicNetworkHint("public")).toMatch(/öffentlich/);
    expect(publicNetworkHint("private")).toBeNull();
    expect(publicNetworkHint("domain")).toBeNull();
    expect(publicNetworkHint(null)).toBeNull();
  });
});

describe("the data step", () => {
  const local = { sandbox: false, connected: false };

  it("offers taking the data over and starting empty on this PC's own data", () => {
    expect(canTakeOverData(local)).toBe(true);
    expect(dataChoices(local)).toEqual(["takeOver", "empty"]);
    expect(takeOverUnavailableReason(local)).toBeNull();
  });

  it("offers only an empty start from the sandbox", () => {
    expect(canTakeOverData({ sandbox: true, connected: false })).toBe(false);
    expect(dataChoices({ sandbox: true, connected: false })).toEqual(["empty"]);
    expect(takeOverUnavailableReason({ sandbox: true, connected: false })).toMatch(/Sandbox/);
  });

  it("offers only an empty start while it is not known whether the sandbox is active", () => {
    const unknown = { sandbox: null, connected: false };
    expect(canTakeOverData(unknown)).toBe(false);
    expect(dataChoices(unknown)).toEqual(["empty"]);
    expect(takeOverUnavailableReason(unknown)).toMatch(/nicht feststellen/);
  });

  it("names the connected app, not the sandbox, as the reason when it is both", () => {
    expect(takeOverUnavailableReason({ sandbox: true, connected: true })).toMatch(/Zettel Servers/);
  });

  it("warns that the takeover replaces data when a device is paired or the folder held a server's data", () => {
    expect(takeOverReplacesData(server("open", { setupLink: { import: false, address: false } }), "new")).toBe(true);
    expect(takeOverReplacesData(server("open", { setupLink: { import: true, address: true } }), "existingServerData")).toBe(true);
    expect(takeOverReplacesData(server("open", { setupLink: { import: true, address: true } }), "empty")).toBe(false);
    expect(takeOverReplacesData(server("open", { setupLink: { import: true, address: true } }), null)).toBe(false);
  });

  it("offers only an empty start to a connected app, which holds no data of its own", () => {
    expect(canTakeOverData({ sandbox: false, connected: true })).toBe(false);
    expect(dataChoices({ sandbox: false, connected: true })).toEqual(["empty"]);
    expect(takeOverUnavailableReason({ sandbox: false, connected: true })).toMatch(/Zettel Servers/);
  });
});

describe("pairingStatus", () => {
  it("is none without a pairing", () => {
    expect(pairingStatus(null, SETUP_FILE, "local")).toEqual({ kind: "none" });
  });

  it("is this for the pairing with the server on this PC", () => {
    expect(pairingStatus(THIS_SERVER, SETUP_FILE, "connected")).toEqual({ kind: "this" });
  });

  it("lets a local app unpair from another server, a connected one not", () => {
    const other = "https://192.168.178.50:8420/";
    expect(pairingStatus(other, SETUP_FILE, "local")).toEqual({ kind: "other", address: other, canUnpair: true });
    expect(pairingStatus(other, SETUP_FILE, "connected")).toEqual({ kind: "other", address: other, canUnpair: false });
  });

  it("names the app's entry in the server's device list after the server's PC", () => {
    expect(desktopDeviceName("BUERO-PC")).toBe("Desktop-App auf BUERO-PC");
  });
});

describe("modeOffer", () => {
  it("offers the switch to a local app that stays local", () => {
    expect(modeOffer("local", "local")).toBe("offer");
  });

  it("only restarts when the next start is connected already", () => {
    expect(modeOffer("local", "connected")).toBe("restartOnly");
  });

  it("has nothing to offer a connected run", () => {
    expect(modeOffer("connected", "connected")).toBe("connected");
    expect(modeOffer("connected", "local")).toBe("connected");
  });
});

describe("Entfernen", () => {
  const context = (patch: Partial<Parameters<typeof canRemoveServer>[0]> = {}) => ({
    install: installState(),
    pairedAddress: null,
    runningMode: "local" as const,
    nextMode: "local" as const,
    ...patch,
  });

  it("is offered for a server set up here that this app does not work on", () => {
    expect(canRemoveServer(context())).toBe(true);
    expect(removalBlock(context())).toBeNull();
  });

  it("is offered while this app is only paired with it and stays local", () => {
    expect(canRemoveServer(context({ pairedAddress: THIS_SERVER }))).toBe(true);
  });

  it("waits for the switch to local while this run is connected to it", () => {
    const connected = context({ pairedAddress: THIS_SERVER, runningMode: "connected", nextMode: "connected" });
    expect(canRemoveServer(connected)).toBe(false);
    expect(removalBlock(connected)).toMatch(/Lokal/);
  });

  it("waits for the restart after the switch to local, too", () => {
    expect(canRemoveServer(context({ pairedAddress: THIS_SERVER, runningMode: "connected", nextMode: "local" }))).toBe(false);
  });

  it("waits while the next start is connected to it", () => {
    expect(canRemoveServer(context({ pairedAddress: THIS_SERVER, nextMode: "connected" }))).toBe(false);
  });

  it("is not held up by a connection to another server", () => {
    expect(canRemoveServer(context({ pairedAddress: "https://192.168.178.50:8420/", runningMode: "connected", nextMode: "connected" }))).toBe(true);
  });

  it("is not offered when nothing was set up", () => {
    expect(canRemoveServer(context({ install: NOTHING }))).toBe(false);
  });

  it("is offered for what a failed setup left, a file without a task", () => {
    expect(canRemoveServer(context({ install: installState({ task: null }) }))).toBe(true);
  });
});

describe("serverPcFacts", () => {
  const byLabel = (facts: ReturnType<typeof serverPcFacts>) => Object.fromEntries(facts.map((fact) => [fact.label, fact]));

  it("describes a server that runs from the start of the PC in a private network", () => {
    const facts = byLabel(serverPcFacts(installState()));

    expect(facts["Zustand"]).toEqual({ label: "Zustand", value: "Läuft", warn: false });
    expect(facts["Aufgabe"].value).toBe("Beim Start des PCs");
    expect(facts["Aufgabe"].warn).toBe(false);
    expect(facts["Firewall-Regel"].value).toBe("Port 8420, nur private Netzwerke");
    expect(facts["Netzwerkprofil"]).toEqual({ label: "Netzwerkprofil", value: "Privat", warn: false });
  });

  it("says that a logon task runs the server only while the user is logged on", () => {
    const facts = byLabel(serverPcFacts(installState({ task: { ours: true, autostart: "logon", restarts: true } })));

    expect(facts["Aufgabe"].value).toMatch(/nur, solange du angemeldet bist/);
    expect(facts["Aufgabe"].warn).toBe(true);
  });

  it("flags what is missing, off or public", () => {
    const facts = byLabel(
      serverPcFacts(installState({ task: null, rule: { ...OWN_RULE, enabled: false }, running: false, homeProfile: "public" })),
    );

    expect(facts["Zustand"]).toMatchObject({ value: "Läuft nicht", warn: true });
    expect(facts["Aufgabe"]).toMatchObject({ value: "Fehlt", warn: true });
    expect(facts["Firewall-Regel"]).toMatchObject({ value: "Ausgeschaltet, nur private Netzwerke", warn: true });
    expect(facts["Netzwerkprofil"]).toMatchObject({ value: "Öffentlich", warn: true });
  });

  it("flags a task of somebody else's and a rule that is not private only", () => {
    const facts = byLabel(
      serverPcFacts(installState({ task: { ours: false, autostart: "boot", restarts: true }, rule: { ...OWN_RULE, privateOnly: false } })),
    );

    expect(facts["Aufgabe"].value).toMatch(/nicht zu dieser Zettel-Installation/);
    expect(facts["Firewall-Regel"]).toMatchObject({ value: "Port 8420, nicht auf private Netzwerke beschränkt", warn: true });
  });
});
