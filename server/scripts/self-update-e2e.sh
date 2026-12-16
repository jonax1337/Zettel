#!/usr/bin/env bash
# The self-update against a real Docker daemon (server.yml, job "self-update-e2e"; docs/server-updates.md, 3). It takes the daemon of the
# machine, the ports 5000 and 8420, the compose project zettel and the volumes zettel-daten, zettel-update-auftrag and zettel-update-stand:
# run it in CI, or locally only in a Linux container on a daemon where nothing else uses them (docs/server-updates.md, E2E-Job).
#
#   self-update-e2e.sh prepare   builds and pushes the images, starts the project with the updater, sets the server up
#   self-update-e2e.sh run       the scenarios: update and handoff, rejections, broken update with a kill of the updater in the way back,
#                                kill of the updater while the new server starts, the limit of runs, a way back that fails
#   self-update-e2e.sh logs      what is left to look at after a failure (never the setup token)
#   self-update-e2e.sh cleanup
#
# The images come from a local registry (localhost:5000, plain HTTP is allowed there). The server of these images trusts a throwaway key
# and that registry (package.mjs --update-trust with ZETTEL_TEST_TRUST=1), so what is tested is the shipped code on a feed made here.
# The sidecar, the validator and the JRE are stubs: nothing of the update needs them, and they take the longest to build.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
E2E="${RUNNER_TEMP:-/tmp}/e2e"
REPO=localhost:5000/zettel-server
REGISTRY=zettel-e2e-registry
# The registry image by digest (the index of registry:2 on Docker Hub, fetched 2026-12-09): a test of the updater is not to move with a tag.
REGISTRY_IMAGE=registry:2@sha256:a3d8aaa63ed8681a604f1dea0aa03f100d5895b6a58ace528858a7b332415373
PROJECT="$E2E/project"
PORT=8420
# V1 is installed, V2 the update that works, V3 the one that does not start (made from V2), V4 another that works, V5 one that
# stops after a while without touching the data (made from V4).
V1=0.99.0
V2=0.99.1
V3=0.99.2
V4=0.99.3
V5=0.99.4
SCRIPTS="$ROOT/server/scripts"
TAURI="node $ROOT/node_modules/@tauri-apps/cli/tauri.js"
export TAURI_SIGNING_PRIVATE_KEY_PASSWORD=test-only

fail() { echo "::error::$*"; exit 1; }
ready() { local tries="$1"; shift; for _ in $(seq 1 "$tries"); do "$@" && return 0; sleep 1; done; return 1; }
compose() { (cd "$PROJECT" && docker compose "$@"); }
image_of() { echo "$REPO:$1"; }
digest_of() { docker image inspect -f '{{index .RepoDigests 0}}' "$(image_of "$1")" | sed 's/.*@//'; }
env_value() { sed -n "s/^$1=//p" "$PROJECT/.env"; }

# The journal and the heartbeat of the updater, read from the volume with a throwaway container so that they are there whatever restarts.
status_file() { docker run --rm --entrypoint cat -v zettel-update-stand:/s:ro "$(image_of "$V1")" "/s/$1"; }
journal() { status_file journal.json 2>/dev/null || echo '{}'; }
heartbeat_there() { status_file agent.json 2>/dev/null | grep -q '"protocol"'; }
link_logged() { compose logs --no-log-prefix zettel | grep -qF "mit der Warnung des Browsers"; }
first_server_ready() { docker logs zettel-first 2>&1 | grep -qF "Bereit auf"; }
updater_version_is() { test "$(running_version selbst-update)" = "$1"; }
handoff_gone() { ! docker ps -a --format '{{.Names}}' | grep -qx zettel-update-handoff; }
env_stat() { stat -c '%u:%g %a' "$PROJECT/.env"; }
updater_restarted() { # <container> <restart count before>
  [ "$(docker inspect -f '{{.RestartCount}}' "$1")" -gt "$2" ] && [ "$(docker inspect -f '{{.State.Running}}' "$1")" = true ]
}
journal_value() { journal | jq -r "$1"; }
wait_for() { # <seconds> <what> <jq expression that is true when it is there>
  local deadline=$((SECONDS + $1))
  until [ "$(journal | jq -r "$3" 2>/dev/null)" = true ]; do
    [ "$SECONDS" -lt "$deadline" ] || { echo "::error::Nach $1 s fehlt: $2"; journal | jq . || true; return 1; }
    sleep 1
  done
}

# --- images -------------------------------------------------------------------------------------------------------------------

make_keys() {
  mkdir -p "$E2E/keys"
  for name in test other; do
    $TAURI signer generate --ci -p "$TAURI_SIGNING_PRIVATE_KEY_PASSWORD" -w "$E2E/keys/$name.key" > /dev/null
  done
  node -e 'const fs=require("fs");const [pub,out]=process.argv.slice(1);fs.writeFileSync(out,JSON.stringify({publicKey:fs.readFileSync(pub,"utf8").trim(),repository:process.argv[3]}))' \
    "$E2E/keys/test.key.pub" "$E2E/trust.json" "$REPO"
}

stub_tools() {
  mkdir -p "$E2E/stubs/sidecar" "$E2E/stubs/validator" "$E2E/stubs/jre/bin"
  : > "$E2E/stubs/sidecar/zettel-sidecar"
  : > "$E2E/stubs/validator/validator.jar"
  : > "$E2E/stubs/validator/scenarios.xml"
  printf '#!/bin/sh\nexit 0\n' > "$E2E/stubs/jre/bin/java"
  chmod +x "$E2E/stubs/jre/bin/java"
}

build_version() { # <version>: the release folder of a server that says it is this version, pushed to the local registry
  local version="$1"
  (cd "$ROOT" && node -e 'const fs=require("fs");const p="server/package.json";const j=JSON.parse(fs.readFileSync(p,"utf8"));j.version=process.argv[1];fs.writeFileSync(p,JSON.stringify(j,null,2)+"\n")' "$version")
  ZETTEL_TEST_TRUST=1 node "$SCRIPTS/package.mjs" --zettel-host "$ROOT/src-tauri/target/release/zettel-host" --sidecar "$E2E/stubs/sidecar" \
    --validator "$E2E/stubs/validator" --jre "$E2E/stubs/jre" --update-trust "$E2E/trust.json" --out "$E2E/out-$version"
  docker build -f "$ROOT/server/Dockerfile" --build-arg VERSION="$version" -t "$(image_of "$version")" "$E2E/out-$version/zettel-server-$version-linux-x86_64"
  docker push "$(image_of "$version")" > /dev/null
  (cd "$ROOT" && git checkout -- server/package.json)
}

build_broken() { # V3: starts, ruins the data it was given, and stops: what a rollback has to take back
  mkdir -p "$E2E/broken"
  cat > "$E2E/broken/Dockerfile" <<EOF
FROM $(image_of "$V2")
LABEL org.opencontainers.image.version="$V3"
USER root
ENTRYPOINT ["sh", "-c", "echo ruined > /data/state/setup.json; echo ruined > /data/zettel.db; exit 1"]
EOF
  docker build -t "$(image_of "$V3")" "$E2E/broken"
  docker push "$(image_of "$V3")" > /dev/null
}

build_flaky() { # V5: starts, waits a little, and stops, with the data as it found it; the way back must work from the snapshot alone
  mkdir -p "$E2E/flaky"
  cat > "$E2E/flaky/Dockerfile" <<EOF
FROM $(image_of "$V4")
LABEL org.opencontainers.image.version="$V5"
ENTRYPOINT ["sh", "-c", "sleep 20; exit 1"]
EOF
  docker build -t "$(image_of "$V5")" "$E2E/flaky"
  docker push "$(image_of "$V5")" > /dev/null
}

make_feed() { # <version> <image> <digest> <key name> <out dir>: server.json and server.json.sig
  local version="$1" image="$2" digest="$3" key="$4" out="$5"
  mkdir -p "$out"
  node -e 'const [version,image,digest,out]=process.argv.slice(1);require("fs").writeFileSync(out,JSON.stringify({version,image,digest,composeRevision:2,minSelfUpdateFrom:"0.32.0",notes:"end-to-end",pubDate:new Date().toISOString()},null,2)+"\n")' \
    "$version" "$image" "$digest" "$out/server.json"
  TAURI_SIGNING_PRIVATE_KEY="$(cat "$E2E/keys/$key.key")" $TAURI signer sign --app-version "$version" "$out/server.json" > /dev/null
}

# --- the project ---------------------------------------------------------------------------------------------------------------

prepare() {
  rm -rf "$E2E"
  mkdir -p "$E2E"
  make_keys
  stub_tools
  docker run -d --name "$REGISTRY" -p 5000:5000 "$REGISTRY_IMAGE" > /dev/null
  ready 30 curl -sf http://localhost:5000/v2/ || fail "Die lokale Registry antwortet nicht."
  build_version "$V1"
  build_version "$V2"
  build_broken
  build_version "$V4"
  build_flaky

  # The compose file of the release V1, as the user has it, with the registry in the place of GHCR (the one change of the test).
  mkdir -p "$PROJECT"
  sed 's#ghcr.io/jonax1337/zettel-server#'"$REPO"'#' "$E2E/out-$V1/zettel-server-$V1-docker-compose.yml" > "$PROJECT/compose.yml"
  printf 'COMPOSE_PROFILES=selbst-update\nZETTEL_VERSION=%s\nZETTEL_DIGEST=\n' "$V1" > "$PROJECT/.env"
  test "$(COMPOSE_PROFILES=selbst-update compose config --images | sort -u | wc -l)" = 1 || fail "Beide Dienste müssen dasselbe Image nutzen."

  # The first server has the backup the setup is played with.
  docker run -d --name zettel-first -v zettel-first:/data "$(image_of "$V1")" > /dev/null
  ready 60 first_server_ready || fail "Der erste Server startet nicht."
  local backup
  backup="$(docker exec zettel-first zettel-server backup --data /data | sed -n 's/^Backup gespeichert: //p')"
  docker cp "zettel-first:/data/documents/Backups/$backup" "$E2E/backup.zip"
  docker rm -f zettel-first > /dev/null

  compose up -d --wait --wait-timeout 300 zettel
  # The updater has no health check (healthcheck: disable), and Compose on the runner refuses --wait for such a service, so it starts without it.
  compose up -d --no-deps selbst-update
  # Fresh volumes: the server's user may write what it asks for, and not what the updater answers with.
  compose exec -T zettel sh -c 'test -w /update/request && test ! -w /update/status && test -w /data' || fail "Die Rechte der frischen Volumes stimmen nicht."
  compose exec -T selbst-update sh -c 'test -w /update/status && ! touch /update/request/x 2>/dev/null' || fail "Der Updater darf das Auftrags-Volume nicht schreiben und das Stand-Volume schreiben."
  compose exec -T selbst-update sh -c 'test -S /var/run/docker.sock && docker version --format "{{.Server.Version}}" > /dev/null' || fail "Der Updater erreicht den Docker des Hosts nicht."
  ! compose exec -T zettel test -e /var/run/docker.sock || fail "Der Server hat einen Docker-Socket."
  test "$(docker inspect -f '{{.HostConfig.NetworkMode}}' "$(compose ps -q selbst-update)")" = none || fail "Der Updater hat ein Netzwerk."

  ready 60 link_logged || fail "Kein Einrichtungslink."
  compose logs --no-log-prefix zettel > "$E2E/start.log"
  local token admin_password
  token="$(sed -n 's/.*#token=\([A-Za-z0-9_-]*\).*/\1/p' "$E2E/start.log" | tail -n 1)"
  echo "::add-mask::$token"
  admin_password="$(openssl rand -hex 24)"
  echo "::add-mask::$admin_password"
  echo "$admin_password" > "$E2E/admin-password"
  ZETTEL_SMOKE_ADMIN_PASSWORD="$admin_password" node "$SCRIPTS/smoke-setup.mjs" setup --port "$PORT" --backup "$E2E/backup.zip" --name E2E-Server --device "$E2E/device.json" < "$E2E/start.log"

  # What an update must leave alone: a document, the state, and the heartbeat of the updater.
  compose exec -T zettel sh -c 'mkdir -p /data/documents/Rechnungen && echo "Rechnung des End-to-End-Tests" > /data/documents/Rechnungen/RE-E2E.pdf'
  ready 120 heartbeat_there || fail "Der Updater meldet sich nicht."
}

invoice_sum() { compose exec -T zettel sha256sum /data/documents/Rechnungen/RE-E2E.pdf | cut -d' ' -f1; }
setup_sum() { compose exec -T zettel sha256sum /data/state/setup.json | cut -d' ' -f1; }
running_version() { docker inspect -f '{{ index .Config.Labels "org.opencontainers.image.version" }}' "$(compose ps -q "${1:-zettel}")"; }

# The paired phone gets its answer: the server is up, with the data of the setup, and is not locked. The server lifts its lock
# a moment after the updater has written done (it polls the journal), so it is asked again for a minute, and its last answer shown.
serving() {
  ready 60 serving_once > /dev/null 2>&1 || serving_once
}

serving_once() {
  # Only the log of the container that runs now: the link of the first start must not be in it.
  compose logs --no-log-prefix --since "$(docker inspect -f '{{.State.StartedAt}}' "$(compose ps -q zettel)")" zettel > "$E2E/after.log"
  ZETTEL_SMOKE_ADMIN_PASSWORD="$(cat "$E2E/admin-password")" node "$SCRIPTS/smoke-setup.mjs" restarted --port "$PORT" --device "$E2E/device.json" < "$E2E/after.log"
}

# A request the way the server writes it, for the updater's own checks: the files go into the request volume as the server's user.
forge() { # <version> <feed dir> -> the run id
  local version="$1" dir="$2" run_id sum
  run_id="$(openssl rand -hex 16)"
  sum="$(sha256sum "$dir/server.json" | cut -d' ' -f1)"
  docker cp "$dir/server.json" "$(compose ps -q zettel):/update/request/server.json"
  docker cp "$dir/server.json.sig" "$(compose ps -q zettel):/update/request/server.json.sig"
  compose exec -T zettel sh -c "printf '{\"protocol\":1,\"runId\":\"%s\",\"version\":\"%s\",\"feedSha256\":\"%s\",\"confirmFailed\":null}' '$run_id' '$version' '$sum' > /update/request/request.json"
  echo "$run_id"
}

reject() { # <what> <expected text of the reason> <version> <feed dir>
  local what="$1" reason="$2" run_id before_run before_container before_env
  before_run="$(journal_value '.run.runId // ""')"
  before_container="$(compose ps -q zettel)"
  before_env="$(cat "$PROJECT/.env")"
  run_id="$(forge "$3" "$4")"
  wait_for 90 "die Ablehnung von $what" ".rejected.runId == \"$run_id\"" || return 1
  journal_value '.rejected.reason' | grep -qF "$reason" || { journal | jq .; fail "$what: abgelehnt, aber nicht aus dem Grund '$reason'."; }
  test "$(journal_value '.run.runId // ""')" = "$before_run" || fail "$what: Es hat ein Lauf begonnen."
  test "$(compose ps -q zettel)" = "$before_container" || fail "$what: Der Server wurde neu erstellt."
  test "$(cat "$PROJECT/.env")" = "$before_env" || fail "$what: Die .env hat sich geändert."
  echo "Abgelehnt wie gewollt: $what"
}

install() { # <version> <feed dir> -> through the command line, as an administrator does
  compose exec -T zettel sh -c 'rm -rf /tmp/feed && mkdir -p /tmp/feed'
  docker cp "$2/server.json" "$(compose ps -q zettel):/tmp/feed/server.json"
  docker cp "$2/server.json.sig" "$(compose ps -q zettel):/tmp/feed/server.json.sig"
  compose exec -T zettel zettel-server update --data /data --to "$1" --feed /tmp/feed/server.json
}

# A crash of the updater: its process is killed from the host's process namespace, and the restart policy must bring it back.
# Not docker kill: the daemon counts that as a stop by hand, and unless-stopped then leaves the container down.
kill_updater() {
  local container pid restarts
  container="$(compose ps -q selbst-update)"
  pid="$(docker inspect -f '{{.State.Pid}}' "$container")"
  restarts="$(docker inspect -f '{{.RestartCount}}' "$container")"
  [ "$pid" -gt 0 ] || fail "Der Updater läuft nicht."
  docker run --rm --pid=host --user 0 --entrypoint sh "$(image_of "$V1")" -c "kill -9 $pid"
  ready 60 updater_restarted "$container" "$restarts" || fail "Die Neustart-Richtlinie startet den abgestürzten Updater nicht."
}

# The journal as if the 24 hours of the limit were over: the starts of the runs go back two days. It is read whole before it is
# written: in one pipeline the writing container may truncate the file before the reading one has read it. The new one is renamed
# into place, so that the updater and the server never read half of it.
age_runs() {
  local aged
  aged="$(status_file journal.json | jq '.runs |= map(.startedAt = "2020-01-01T00:00:00.000Z")')"
  test -n "$aged" || fail "Das Journal ist leer."
  printf '%s\n' "$aged" \
    | docker run -i --rm --user 0 --entrypoint sh -v zettel-update-stand:/s "$(image_of "$V1")" -c 'cat > /s/journal.json.tmp && mv /s/journal.json.tmp /s/journal.json'
}

# --- the scenarios ---------------------------------------------------------------------------------------------------------------

run() {
  local invoice setup env_before events_pid updater_before
  invoice="$(invoice_sum)"
  env_before="$(env_stat)"
  test "$(running_version zettel)" = "$V1"
  test "$(running_version selbst-update)" = "$V1"

  # 1. The update to V2: the data stays, .env says it, a later "docker compose up -d" stays on it, and the updater is replaced by the new one.
  make_feed "$V2" "$REPO" "$(digest_of "$V2")" test "$E2E/feed-$V2"
  updater_before="$(compose ps -q selbst-update)"
  # The events of the daemon say whether the handoff container ran: its end state (gone) says nothing about that.
  docker events --filter container=zettel-update-handoff --filter event=start --format '{{.Action}} {{.Actor.Attributes.name}}' > "$E2E/handoff-events.log" 2>&1 &
  events_pid=$!
  sleep 2
  install "$V2" "$E2E/feed-$V2"
  wait_for 900 "den Abschluss des Updates auf $V2" '.run.phase == "done" and .run.to == "'"$V2"'"' || fail "Das Update auf $V2 wurde nicht fertig."
  test "$(running_version zettel)" = "$V2" || fail "Der Server läuft nicht in $V2."
  test "$(env_value ZETTEL_VERSION)" = "$V2" || fail ".env nennt nicht $V2."
  test "$(env_value ZETTEL_DIGEST)" = "@$(digest_of "$V2")" || fail ".env nennt nicht den Digest von $V2."
  grep -q '^COMPOSE_PROFILES=selbst-update$' "$PROJECT/.env" || fail "Die übrigen Zeilen der .env sind nicht mehr da."
  test "$(invoice_sum)" = "$invoice" || fail "Die Rechnung hat sich geändert."
  test "$(env_stat)" = "$env_before" || fail "Besitzer und Rechte der .env haben sich geändert (vorher $env_before, jetzt $(env_stat))."
  serving || fail "Der neue Server liefert nicht, was er sollte."
  # The handoff, before anything of ours touches the project: the new updater is there on its own, and the container that made it ran.
  ready 180 updater_version_is "$V2" || fail "Der Updater wurde nicht durch den neuen ersetzt."
  ready 60 handoff_gone || fail "Der Übergabe-Container ist nicht verschwunden."
  kill "$events_pid" 2>/dev/null || true
  grep -qx "start zettel-update-handoff" "$E2E/handoff-events.log" || { cat "$E2E/handoff-events.log"; fail "Der Übergabe-Container ist nie gelaufen."; }
  test "$(compose ps -q selbst-update)" != "$updater_before" || fail "Der Updater ist derselbe Container wie vorher."
  ready 120 heartbeat_there || fail "Der neue Updater meldet sich nicht."
  compose up -d > /dev/null
  test "$(running_version zettel)" = "$V2" || fail "Ein docker compose up -d nach dem Update fällt auf die alte Version zurück."
  test "$(running_version selbst-update)" = "$V2" || fail "Ein docker compose up -d hat den Updater noch einmal ersetzt."
  test "$(env_stat)" = "$env_before" || fail "Besitzer und Rechte der .env haben sich geändert."

  # 2. What the updater refuses on its own, whatever the server wrote into the volume.
  make_feed "$V4" "$REPO" "$(digest_of "$V4")" other "$E2E/feed-wrong-key"
  reject "eine Signatur eines anderen Schlüssels" "nicht gültig" "$V4" "$E2E/feed-wrong-key"
  make_feed "$V1" "$REPO" "$(digest_of "$V1")" test "$E2E/feed-downgrade"
  reject "ein Downgrade" "nicht neuer" "$V1" "$E2E/feed-downgrade"
  make_feed "$V4" "localhost:5000/evil" "$(digest_of "$V4")" test "$E2E/feed-foreign"
  reject "ein fremdes Repository" "anderes Image" "$V4" "$E2E/feed-foreign"

  # 3. An update that does not start: back to V2 with the data of before, the journal says so. What state/ holds is taken now,
  # with V2 running: this is what the snapshot of the update must give back.
  setup="$(setup_sum)"
  make_feed "$V3" "$REPO" "$(digest_of "$V3")" test "$E2E/feed-$V3"
  install "$V3" "$E2E/feed-$V3"
  # The updater is killed in the way back (the old server's start waits for its first health check, so there is time): it comes back
  # and carries on from the journal, with the data step done once, not twice.
  wait_for 900 "die Phase rolling-back" '.run.phase == "rolling-back" and .run.to == "'"$V3"'"' || fail "Der Lauf erreicht die Phase rolling-back nicht."
  kill_updater
  # The start of the broken server is given up after 900 s (the updater's --wait-timeout); the way back comes after that.
  wait_for 1500 "das Zurückrollen von $V3" '.run.phase == "rolled-back" and .run.to == "'"$V3"'"' || fail "Der kaputte Update wurde nicht zurückgerollt."
  test "$(running_version zettel)" = "$V2" || fail "Nach dem Zurückrollen läuft nicht $V2."
  test "$(env_value ZETTEL_VERSION)" = "$V2" || fail ".env wurde nicht zurückgesetzt."
  test "$(env_value ZETTEL_DIGEST)" = "@$(digest_of "$V2")" || fail "Der Digest der .env wurde nicht zurückgesetzt."
  test "$(setup_sum)" = "$setup" || fail "state/ ist nicht wie vor dem Update."
  test "$(invoice_sum)" = "$invoice" || fail "Die Rechnung hat sich geändert."
  test -n "$(journal_value '.run.error // ""')" || fail "Das Journal nennt keinen Grund."
  serving || fail "Der alte Server liefert nach dem Zurückrollen nicht, was er sollte."
  compose exec -T zettel zettel-server health --data /data || fail "Der alte Server ist nach dem Zurückrollen nicht gesund."

  # 4. The updater is killed while the new server starts: it comes back (restart policy), finds its journal and ends the run. The phase
  # is switching, not verifying: `up --wait` holds it until the first health check (30 s), while verifying is over with one look (the
  # restart in verifying is covered by agent.test.ts).
  make_feed "$V4" "$REPO" "$(digest_of "$V4")" test "$E2E/feed-$V4"
  install "$V4" "$E2E/feed-$V4"
  wait_for 900 "die Phase switching" '.run.phase == "switching"' || fail "Der Lauf erreicht die Phase switching nicht."
  kill_updater
  wait_for 900 "den Abschluss nach dem Kill des Updaters" '.run.phase == "done" and .run.to == "'"$V4"'"' || fail "Der Lauf endet nicht nach dem Kill."
  test "$(running_version zettel)" = "$V4" || fail "Der Server läuft nicht in $V4."
  test "$(invoice_sum)" = "$invoice" || fail "Die Rechnung hat sich geändert."
  serving || fail "Der Server in $V4 liefert nicht, was er sollte."

  # 5. Three runs in 24 hours is the limit: a fourth is turned away, though it would be fine.
  make_feed "0.99.9" "$REPO" "$(digest_of "$V4")" test "$E2E/feed-fourth"
  reject "ein vierter Lauf in 24 Stunden" "3 Updates in den letzten 24 Stunden" "0.99.9" "$E2E/feed-fourth"

  # 6. A way back that fails: the snapshot is gone when it is needed. The run ends as failed, the server stays stopped (the admin decides),
  # and the admin brings the old server back by hand: .env already names it, the data is as V5 found it.
  age_runs
  make_feed "$V5" "$REPO" "$(digest_of "$V5")" test "$E2E/feed-$V5"
  install "$V5" "$E2E/feed-$V5"
  wait_for 900 "die Phase switching für $V5" '.run.phase == "switching" and .run.to == "'"$V5"'"' || fail "Der Lauf auf $V5 erreicht die Phase switching nicht."
  docker run --rm --entrypoint sh -v zettel-daten:/data "$(image_of "$V1")" -c 'rm -rf /data/update-snapshots'
  wait_for 1500 "das Scheitern des Zurückrollens von $V5" '.run.phase == "failed" and .run.to == "'"$V5"'"' || fail "Der Lauf auf $V5 endet nicht als failed."
  journal_value '.run.error' | grep -qF "Zurückrollen" || { journal | jq .; fail "Das Journal nennt das gescheiterte Zurückrollen nicht."; }
  test "$(docker inspect -f '{{.State.Running}}' "$(compose ps -aq zettel)")" = false || fail "Der Server läuft nach einem gescheiterten Zurückrollen."
  test "$(env_value ZETTEL_VERSION)" = "$V4" || fail ".env nennt nach dem Scheitern nicht $V4."
  compose up -d --no-deps --wait --wait-timeout 300 zettel > /dev/null
  test "$(running_version zettel)" = "$V4" || fail "Der Server von Hand läuft nicht in $V4."
  test "$(invoice_sum)" = "$invoice" || fail "Die Rechnung hat sich geändert."
  serving || fail "Der Server in $V4 liefert nach dem Scheitern von Hand nicht, was er sollte."
  compose exec -T zettel zettel-server update-status --data /data | grep -qF -- "--confirm-failed" || fail "update-status verlangt keine Bestätigung des gescheiterten Laufs."
  echo "Das Selbst-Update besteht: Update mit Übergabe, Ablehnungen, Zurückrollen mit Kill des Updaters, Kill beim Start, Obergrenze, gescheitertes Zurückrollen."
}

logs() {
  cd "$PROJECT" 2>/dev/null || exit 0
  docker compose ps -a || true
  docker compose logs --no-log-prefix selbst-update 2>&1 | tail -n 200 || true
  docker compose logs --no-log-prefix zettel 2>&1 | sed 's/#token=.*/#token=***/' | tail -n 100 || true
  docker run --rm --entrypoint cat -v zettel-update-stand:/s:ro "$(image_of "$V1")" /s/journal.json 2>/dev/null | jq . || true
}

cleanup() {
  (cd "$PROJECT" 2>/dev/null && docker compose down --volumes) || true
  docker rm -fv zettel-first zettel-update-handoff zettel-update-rollback "$REGISTRY" > /dev/null 2>&1 || true
  docker volume rm zettel-first > /dev/null 2>&1 || true
}

"${1:?prepare, run, logs oder cleanup}"
