// Imported first in main.ts, so the data source is in place before any module can query.
import { installDataSource } from "./data-source";
import { carryOverStoredMode, runningConnectionMode } from "$lib/device/connection-mode";
import { relaunchApp } from "$lib/device/relaunch";

installDataSource(runningConnectionMode());

carryOverStoredMode()
  .then((restart) => (restart ? relaunchApp() : undefined))
  .catch((e) => console.error("Restarting into the carried-over connection mode failed", e));
