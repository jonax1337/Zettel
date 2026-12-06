// Hands a file, folder or link to the operating system (viewer, file manager, browser). A file of the
// data set goes through `./download`, which fetches it first when the data lives on a server.
export { openPath, openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
