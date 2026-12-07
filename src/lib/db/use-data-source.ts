// Imported first in main.ts, so the data source is in place before any module can query.
import { installDataSource } from "./data-source";
import { retireDeveloperSwitch, storedConnectionMode } from "$lib/device/connection-mode";

retireDeveloperSwitch();
installDataSource(storedConnectionMode());
