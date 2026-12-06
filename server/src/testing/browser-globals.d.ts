// The server's tests import `src/lib/device/upload.ts` (the real `pathForCore`), whose types reach the
// desktop app's device code. That code checks for a browser; the server has none, so it only needs the name.
declare const window: object;
