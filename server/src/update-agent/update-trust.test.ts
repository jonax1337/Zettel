import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { releaseUpdateTrust, serverBuildConfig } from "../../vite.config";
import { RELEASE_REPOSITORY, builtInTrust } from "./update-trust";

describe("what a release trusts an update to be", () => {
  it("is the key of the app's updater and the repository of the image on GHCR", () => {
    const config = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../../src-tauri/tauri.conf.json"), "utf8"));

    expect(releaseUpdateTrust()).toEqual({ publicKey: config.plugins.updater.pubkey, repository: "ghcr.io/jonax1337/zettel-server" });
    expect(RELEASE_REPOSITORY).toBe("ghcr.io/jonax1337/zettel-server");
  });

  it("is compiled into the bundle: the release's by default, another only when the build is told", () => {
    const defined = (trust?: { publicKey: string; repository: string }) => JSON.parse(JSON.parse(serverBuildConfig(undefined, { web: "empty", trust }).define!.__ZETTEL_UPDATE_TRUST__));

    expect(defined()).toEqual(releaseUpdateTrust());
    expect(defined({ publicKey: "k", repository: "localhost:5000/zettel-server" })).toEqual({ publicKey: "k", repository: "localhost:5000/zettel-server" });
  });

  it("is not there in a run from source: the updater does not start on a key nobody compiled in", () => {
    expect(() => builtInTrust()).toThrow();
  });
});
