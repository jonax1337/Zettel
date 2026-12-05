// Spike S4: turns dist/server.cjs into one executable (Node single executable application).
// Run with the Node that is to be shipped: node build.mjs  → dist/zettel-server-s4[.exe]
import { execFileSync } from "node:child_process";
import { copyFileSync, chmodSync, statSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const here = import.meta.dirname;
const dist = resolve(here, "dist");
const exe = resolve(dist, process.platform === "win32" ? "zettel-server-s4.exe" : "zettel-server-s4");
const blob = resolve(dist, "sea-prep.blob");
const run = (cmd, args) => execFileSync(cmd, args, { stdio: "inherit", shell: process.platform === "win32" });

writeFileSync(
  resolve(dist, "sea-config.json"),
  JSON.stringify({
    main: resolve(dist, "server.cjs"),
    output: blob,
    disableExperimentalSEAWarning: true,
    useSnapshot: false,
    useCodeCache: false,
  }),
);
run(process.execPath, ["--experimental-sea-config", resolve(dist, "sea-config.json")]);
copyFileSync(process.execPath, exe);
chmodSync(exe, 0o755);
if (process.platform === "darwin") run("codesign", ["--remove-signature", exe]);
const postject = [
  "--yes",
  "postject@1.0.0-alpha.6",
  exe,
  "NODE_SEA_BLOB",
  blob,
  "--sentinel-fuse",
  "NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2",
];
if (process.platform === "darwin") postject.push("--macho-segment-name", "NODE_SEA");
run("npx", postject);
if (process.platform === "darwin") run("codesign", ["--sign", "-", exe]);

const mb = (p) => Math.round((statSync(p).size / 1024 / 1024) * 10) / 10;
console.log(JSON.stringify({ exe, exeMB: mb(exe), nodeMB: mb(process.execPath), bundleKB: Math.round(statSync(resolve(dist, "server.cjs")).size / 1024) }));
