import { afterEach, describe, expect, it, vi } from "vitest";

const unregister = vi.fn();
const cancel = vi.fn();
const onBackButtonPress = vi.fn(async (_onPress: () => void) => ({ unregister }));

vi.mock("@tauri-apps/api/app", () => ({ onBackButtonPress }));
vi.mock("@tauri-apps/plugin-barcode-scanner", () => ({
  Format: { QRCode: "QR_CODE" },
  cancel,
  checkPermissions: async () => "granted",
  openAppSettings: vi.fn(),
  requestPermissions: async () => "granted",
  scan: async () => ({ content: "zettel://pair" }),
}));

async function scanWithUserAgent(userAgent: string) {
  vi.stubGlobal("navigator", { userAgent });
  vi.stubGlobal("document", { documentElement: { classList: { add: vi.fn(), remove: vi.fn() } } });
  vi.resetModules();
  const { scanQrCode } = await import("./scanner.svelte");
  return scanQrCode();
}

describe("scanQrCode", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("registers the back-button listener on Android, cancels the scan when it fires, and releases it", async () => {
    const result = await scanWithUserAgent("Mozilla/5.0 (Linux; Android 15)");
    expect(result).toEqual({ kind: "scanned", content: "zettel://pair" });
    expect(onBackButtonPress).toHaveBeenCalledOnce();
    const [onPress] = onBackButtonPress.mock.calls[0];
    onPress();
    expect(cancel).toHaveBeenCalledOnce();
    expect(unregister).toHaveBeenCalledOnce();
  });

  it("scans on iOS without a back-button listener, which iOS cannot register", async () => {
    const result = await scanWithUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)");
    expect(result).toEqual({ kind: "scanned", content: "zettel://pair" });
    expect(onBackButtonPress).not.toHaveBeenCalled();
  });
});
