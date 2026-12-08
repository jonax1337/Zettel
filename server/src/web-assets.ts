/** One file of the built web app as the build embeds it (`webAssets` in `vite.config.ts`): its content type, its bytes as base64 and whether its name carries a content hash. */
export type WebAsset = { type: string; body: string; immutable: boolean };

/** Route to file: `/setup` and `/admin`, the two pages, and `/assets/<hashed name>`. */
export type WebAssets = Readonly<Record<string, WebAsset>>;

/** For a server that serves no page (tests that never ask for one). */
export const EMPTY_WEB_ASSETS: WebAssets = {};
