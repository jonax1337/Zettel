import type { ConnectionView } from "$lib/device/connection-state";

/** What the notice over the pages says and offers for a link that is not usable. */
export type ConnectionNotice = {
  title: string;
  /** The server's or the app's own reason, as Rust worded it. */
  message: string;
  /** What the app does about it, so the user knows whether to wait. */
  hint: string;
  /** The device has to pair again (a locked or unknown device lands back at pairing). */
  pairing: boolean;
  /** Label of the button that asks the server now; none where asking would only be turned away. */
  retry: string | null;
};

/** The notice for a state, or null while the link is usable (or not known yet). */
export function connectionNotice(view: ConnectionView): ConnectionNotice | null {
  switch (view.state) {
    case "connected":
    case "checking":
      return null;
    case "unreachable":
      return {
        title: "Keine Verbindung zum Zettel Server",
        message: view.message,
        hint: "Zettel versucht es weiter. Solange die Verbindung fehlt, lässt sich nichts speichern und nichts öffnen.",
        pairing: false,
        retry: "Jetzt versuchen",
      };
    case "refused":
      return {
        title: "Der Zettel Server antwortet nicht wie erwartet",
        message: view.message,
        hint: "Zettel fragt nicht von selbst nach. Solange das so bleibt, lässt sich nichts speichern und nichts öffnen.",
        pairing: false,
        retry: "Erneut prüfen",
      };
    case "locked":
      return {
        title: "Diese Desktop-App ist gesperrt",
        message: view.message,
        hint: "Entsperren lässt sie sich in der Verwaltung des Servers im Browser (Geräte) oder am Server mit „zettel-server devices --unlock“. Mit einem neuen Code kann sie auch neu koppeln.",
        pairing: true,
        retry: "Erneut prüfen",
      };
    case "unpaired":
      return {
        title: "Zettel muss neu koppeln",
        message: view.message,
        hint: "Einen Kopplungscode erzeugt „zettel-server pair --role desktop“ am Server.",
        pairing: true,
        retry: null,
      };
  }
}
