# Spike S2 (throwaway, not to be merged)

Generated wrappers for core modules (`vite-plugin-core.ts`, manifest in `manifest.ts`),
devalue on the wire (`codec.ts`), local / HTTP / round-trip switch (`transport.ts`),
a Node server whose call table comes from the same manifest (`server.ts`).

    npx vitest run --config spike/s2/vitest.transport.config.ts   # DB tests through encode/decode
    npx vite build --config spike/s2/vite.server.config.ts && node spike/s2/seed.mjs migrate /tmp/z.db
    node spike/s2/dist/server.mjs /tmp/z.db 8787
    npx vite --config spike/s2/vite.ui.config.ts   # /spike/s2/harness/index.html?transport=remote
    npx vite-node spike/s2/survey.ts; npx vite-node spike/s2/analyze-typed.ts

Results: docs/server-und-mobile.md, "Spike-Ergebnisse", S2.
