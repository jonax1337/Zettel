Certificate and key for the server's tests only, written once by `zettel-host tls-cert`.
`fake-zettel-host.mjs` hands them out; no server outside the tests ever uses them.
