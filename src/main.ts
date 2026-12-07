// Installs the data source (local database or Zettel Server) before anything below can query.
import "./lib/db/use-data-source";
import { mount } from "svelte";
import { getCurrentWebviewWindow } from "./lib/device/window";
// Must load before the router so its hashchange listener runs first and can hold back a blocked navigation.
import "./lib/utils/unsaved-guard.svelte";
import App from "./App.svelte";
import "./app.css";
import "./lib/theme.svelte";
import { isTauri } from "./lib/device/updater";
import { startAfterCarryOver } from "./lib/device/connection-mode";
import { toast } from "./lib/ui";

// The window starts hidden (tauri.conf.json) so the blank webview and the
// window-state resize stay invisible; reveal it once the app is mounted, and
// also if mounting throws, so the error is not hidden behind an invisible window.
// WebView2 may not have painted yet when the window appears, so its default
// white background is first replaced with the theme background.
async function revealWindow() {
  if (!isTauri()) return;
  const appWindow = getCurrentWebviewWindow();
  const background = getComputedStyle(document.documentElement)
    .getPropertyValue("--background")
    .trim();
  try {
    if (background) await appWindow.setBackgroundColor(background);
  } catch (err) {
    console.error("Fensterhintergrund konnte nicht gesetzt werden:", err);
  }
  try {
    await appWindow.show();
    await appWindow.setFocus();
  } catch (err) {
    console.error("Fenster konnte nicht angezeigt werden:", err);
  }
}

function mountApp() {
  try {
    mount(App, {
      target: document.getElementById("app")!,
    });
  } finally {
    void revealWindow();
  }
}

void startAfterCarryOver(mountApp).then((outcome) => {
  if (outcome !== "waited") return;
  toast.warning(
    "Betriebsart noch nicht übernommen",
    "Der Schlüsselspeicher hat nicht rechtzeitig geantwortet. Zettel startet in der bisherigen Betriebsart und übernimmt die gewählte beim nächsten Start.",
  );
});
