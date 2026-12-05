// Imported first in main.ts, so the driver is in place before any module can query.
import { setDbDriver } from "./client";
import { tauriDriver } from "./driver-tauri";

setDbDriver(tauriDriver);
