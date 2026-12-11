import { onBackButtonPress } from "@tauri-apps/api/app";
import { Format, cancel, checkPermissions, openAppSettings, requestPermissions, scan } from "@tauri-apps/plugin-barcode-scanner";
import { isAndroid } from "./platform";

export { openAppSettings };

/** What a scan ended with: the QR code's text, a cancel, or a camera the app may not use. */
export type ScanResult = { kind: "scanned"; content: string } | { kind: "cancelled" } | { kind: "no-camera" };

/** The message a cancelled scan rejects with (Android and iOS). */
const CANCELLED = "cancelled";
/** On <html> while scanning: the page turns transparent so the camera behind the webview shows. */
const SCANNING_CLASS = "scanning";

/** Whether the camera is showing, for the overlay with the cancel button. */
export const scanner = $state({ active: false });

export const cancelScan = () => cancel();

export async function scanQrCode(): Promise<ScanResult> {
  let permission = await checkPermissions();
  if (permission !== "granted" && permission !== "denied") permission = await requestPermissions();
  if (permission !== "granted") return { kind: "no-camera" };

  // Without this the back button would navigate the page behind the camera instead of closing it.
  // iOS has no back button, and its missing app plugin rejects the listener.
  const backButton = isAndroid ? await onBackButtonPress(() => void cancel()) : null;
  scanner.active = true;
  document.documentElement.classList.add(SCANNING_CLASS);
  try {
    const { content } = await scan({ windowed: true, formats: [Format.QRCode] });
    return { kind: "scanned", content };
  } catch (error) {
    const message = rejectionMessage(error);
    if (message === CANCELLED) return { kind: "cancelled" };
    throw new Error(message);
  } finally {
    document.documentElement.classList.remove(SCANNING_CLASS);
    scanner.active = false;
    await backButton?.unregister();
  }
}

/** A mobile plugin rejects with `{ message }`, not with an Error or a string. */
function rejectionMessage(error: unknown): string {
  if (typeof error === "object" && error !== null && "message" in error) return String(error.message);
  return String(error);
}
