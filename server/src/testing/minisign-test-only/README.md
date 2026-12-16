Public key, feed and signature for the tests of `minisign.ts` and `server-feed.mjs` only.

The key pair was made for this fixture with `pnpm tauri signer generate --ci -p "" -w <file>`, and the feed was signed with
`pnpm tauri signer sign -f <file> -p "" --app-version 0.32.0 server.json`, the way server-image.yml signs the real feed. The private
key was thrown away; it is not the key of the updater, and nothing outside the tests trusts this public key.
