# Spike S4 (throwaway, not to be merged)

The server as one executable: `src/lib` core (all 74 modules of `CORE_MODULES`) bundled by Vite into
one CommonJS file, packed into a Node 24 single executable application (SEA) with `node:sqlite`.
`host.call` goes to `zettel-host serve` (JSON lines); `zettel-host migrate` creates the database.

    node spike/s4/gen-core.mjs
    pnpm exec vite build -c spike/s4/vite.config.ts
    node spike/s4/build.mjs                      # with the Node that is to be shipped
    node spike/s4/measure.mjs <exe> <zettel-host> <workdir> 20

`.github/workflows/spike-s4.yml` does the same on Windows, macOS and Linux.
