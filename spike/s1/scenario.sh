#!/usr/bin/env bash
# usage: scenario.sh <delete|wal> <node pause ms per round> <app tasks> <seconds>
set -e
S=${S:-/tmp/s1}; mkdir -p $S; DB=$S/zettel-$1-$2-$3.db; rm -f $DB*
J=$1; [ "$J" = delete ] && J=""
node spike/s1/dist/s1.mjs migrate $DB $J 2>/dev/null >/dev/null
node spike/s1/dist/s1.mjs work $DB 1 2>/dev/null >/dev/null
spike/s1/app-writer/target/release/s1-app-writer $DB $4 $3 > $DB.app.json &
APP=$!
node spike/s1/dist/s1.mjs work $DB $4 $2 2>/dev/null
wait $APP
cat $DB.app.json
node spike/s1/dist/s1.mjs check $DB 2>/dev/null
