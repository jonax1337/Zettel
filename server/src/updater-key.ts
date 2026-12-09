import tauriConfig from "../../src-tauri/tauri.conf.json";

/** The key that signs the update feeds: the app's updater key, as `tauri.conf.json` has it, embedded when the server is built. */
export const UPDATER_PUBLIC_KEY: string = tauriConfig.plugins.updater.pubkey;
