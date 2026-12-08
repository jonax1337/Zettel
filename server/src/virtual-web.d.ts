declare module "virtual:zettel-web" {
  import type { WebAssets } from "./web-assets";
  /** The setup and administration pages with their assets, read from the build of `server/web` when the server is bundled. */
  const assets: WebAssets;
  export default assets;
}
