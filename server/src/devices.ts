import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { writeJsonAtomic } from "./atomic-file";

/** Plan, "Rechte": Desktop may do everything the app can, the phone only the Mobile API. */
export const ROLES = ["desktop", "phone"] as const;
export type Role = (typeof ROLES)[number];
export const isRole = (value: unknown): value is Role => ROLES.includes(value as Role);

export type Device = {
  id: string;
  name: string;
  role: Role;
  platform: string;
  created: string;
  lastSeen: string | null;
  tokenHash: string;
  locked: boolean;
};

/** A device as it leaves the server: without its token hash. */
export type DeviceInfo = Omit<Device, "tokenHash">;

const FILE_VERSION = 1;
/** "Zuletzt gesehen" is written at most this often per device, so a busy device does not rewrite the file on every request. */
export const LAST_SEEN_INTERVAL_MS = 10 * 60_000;
const NAME_MAX_LENGTH = 64;
const PLATFORM_MAX_LENGTH = 32;

export const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

const info = ({ tokenHash: _, ...device }: Device): DeviceInfo => device;

/** Without control and format characters, trimmed and cut to `max`; null when nothing is left. */
export function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.replace(/[\p{Cc}\p{Cf}]/gu, "").trim().slice(0, max).trim();
  return text === "" ? null : text;
}

/**
 * The paired devices in `state/devices.json`, kept outside the database so that tokens never reach a
 * backup or an export. Only the running server writes the file, each time as a whole (temporary
 * file, then rename); a token exists in plain text only in the answer to its pairing.
 */
export class DeviceStore {
  private constructor(
    private readonly path: string,
    private readonly devices: Device[],
  ) {}

  static open(path: string): DeviceStore {
    if (!existsSync(path)) return new DeviceStore(path, []);
    const file = JSON.parse(readFileSync(path, "utf8")) as { version: number; devices: Device[] };
    if (file.version !== FILE_VERSION) throw new Error(`${path}: unbekannte Version ${file.version}`);
    return new DeviceStore(path, file.devices);
  }

  list(): DeviceInfo[] {
    return this.devices.map(info);
  }

  hasRole(role: Role): boolean {
    return this.devices.some((device) => device.role === role);
  }

  byToken(token: string): Device | undefined {
    const hash = hashToken(token);
    return this.devices.find((device) => device.tokenHash === hash);
  }

  /** Adds a device and returns its token, the only time it is known in plain text. */
  add(entry: { name: unknown; role: Role; platform: unknown }, now: number): { device: DeviceInfo; token: string } {
    const token = randomBytes(32).toString("base64url");
    const device: Device = {
      id: randomUUID(),
      name: cleanText(entry.name, NAME_MAX_LENGTH) ?? "Gerät",
      role: entry.role,
      platform: cleanText(entry.platform, PLATFORM_MAX_LENGTH) ?? "unbekannt",
      created: new Date(now).toISOString(),
      lastSeen: null,
      tokenHash: hashToken(token),
      locked: false,
    };
    this.devices.push(device);
    this.save();
    return { device: info(device), token };
  }

  setLocked(id: string, locked: boolean): DeviceInfo | undefined {
    const device = this.devices.find((d) => d.id === id);
    if (!device) return undefined;
    if (device.locked !== locked) {
      device.locked = locked;
      this.save();
    }
    return info(device);
  }

  /** Renames a device; undefined for one that does not exist, and for a name with no characters left. */
  rename(id: string, name: unknown): DeviceInfo | undefined {
    const device = this.devices.find((d) => d.id === id);
    const clean = cleanText(name, NAME_MAX_LENGTH);
    if (!device || clean === null) return undefined;
    if (device.name !== clean) {
      device.name = clean;
      this.save();
    }
    return info(device);
  }

  /** Removes a device for good: its token stops working at once. The device that was removed, or undefined for an unknown id. */
  remove(id: string): DeviceInfo | undefined {
    const at = this.devices.findIndex((d) => d.id === id);
    if (at < 0) return undefined;
    const [device] = this.devices.splice(at, 1);
    try {
      this.save();
    } catch (e) {
      // Memory and file stay what they were: a device the file still holds must not be gone for this run only.
      this.devices.splice(at, 0, device);
      throw e;
    }
    return info(device);
  }

  seen(device: Device, now: number): void {
    if (device.lastSeen !== null && now - Date.parse(device.lastSeen) < LAST_SEEN_INTERVAL_MS) return;
    device.lastSeen = new Date(now).toISOString();
    this.save();
  }

  private save(): void {
    writeJsonAtomic(this.path, { version: FILE_VERSION, devices: this.devices });
  }
}
