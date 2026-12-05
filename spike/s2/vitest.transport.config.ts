// Spike S2: the DB tests of the core modules a second time, through encode/decode.
import { defineConfig, mergeConfig } from "vitest/config";
import base from "../../vite.config";
import { coreWrappers } from "./vite-plugin-core";

export default defineConfig(async (env) => {
  const merged = mergeConfig(await (base as (e: typeof env) => Promise<object>)(env), {
    plugins: [coreWrappers("test")],
    test: {
      include: [
        "src/lib/db/time-entries.test.ts",
        "spike/s2/wrapper-probe.test.ts",
        "src/lib/db/time-billing.test.ts",
        "src/lib/db/time-release.test.ts",
        "src/lib/db/project-overview.test.ts",
      ],
      setupFiles: ["spike/s2/roundtrip-setup.ts"],
    },
  });
  // mergeConfig concatenates arrays; the transport run takes only these files.
  merged.test.include = [
    "src/lib/db/time-entries.test.ts",
    "spike/s2/wrapper-probe.test.ts",
    "src/lib/db/time-billing.test.ts",
    "src/lib/db/time-release.test.ts",
    "src/lib/db/project-overview.test.ts",
  ];
  return merged;
});
