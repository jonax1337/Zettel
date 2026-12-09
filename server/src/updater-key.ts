import { plugins } from "../../src-tauri/tauri.conf.json";

/** The key that signs the update feeds: the app's updater key, as `tauri.conf.json` has it, embedded when the server is built (only this key, not the rest of the file). */
export const UPDATER_PUBLIC_KEY: string = plugins.updater.pubkey;
