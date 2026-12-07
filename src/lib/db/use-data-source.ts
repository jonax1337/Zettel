// Imported first in main.ts, so the data source is in place before any module can query.
import { installDataSource } from "./data-source";
import { runningConnectionMode } from "$lib/device/connection-mode";

installDataSource(runningConnectionMode());
