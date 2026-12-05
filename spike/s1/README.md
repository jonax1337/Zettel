# Spike S1 (throwaway, not to be merged)

`src/lib/db` on `node:sqlite` against a real file, one `BEGIN IMMEDIATE … COMMIT` per call,
with the desktop app's sqlx pool (tauri-plugin-sql 2.6.0 → sqlx 0.8.6 defaults) as second writer.

    npx vite build --config spike/s1/vite.config.ts
    (cd spike/s1/app-writer && cargo build --release)
    S=/tmp/s1 spike/s1/scenario.sh <delete|wal> <node pause ms> <app tasks> <seconds>

Results: docs/server-und-mobile.md, "Spike-Ergebnisse", S1.
