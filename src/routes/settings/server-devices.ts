import type { ServerDevice } from "$lib/device/core-server";
import type { StatusTable } from "$lib/ui";
import { formatDateTime } from "$lib/utils/date";

export type DeviceRow = {
  device: ServerDevice;
  /** The server does not let a device lock itself, so this one offers no lock. */
  own: boolean;
  roleLabel: string;
  lastSeen: string;
  /** What the button does; none for this app's own device. */
  action: "lock" | "unlock" | null;
};

const ROLE_LABEL: Record<ServerDevice["role"], string> = { desktop: "Desktop", phone: "Handy" };

export const DEVICE_STATUS: StatusTable<"active" | "locked"> = {
  active: { label: "Aktiv", variant: "paid" },
  locked: { label: "Gesperrt", variant: "late" },
};

/** The list as the settings show it; `ownId` is this app's entry (null when the server did not say). */
export function deviceRows(devices: ServerDevice[], ownId: string | null): DeviceRow[] {
  return devices.map((device) => {
    const own = device.id === ownId;
    return {
      device,
      own,
      roleLabel: ROLE_LABEL[device.role],
      lastSeen: device.lastSeen ? formatDateTime(Date.parse(device.lastSeen) / 1000) : "noch nie",
      action: own ? null : device.locked ? "unlock" : "lock",
    };
  });
}
