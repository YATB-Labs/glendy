#!/usr/bin/env bash
set -euo pipefail
umask 077
work=$(mktemp -d "${TMPDIR:-/tmp}/glendy-delta-fixture-XXXXXXXX")
trap 'rm -rf "$work"' EXIT
cat > "$work/base.sql" <<'SQL'
CREATE TABLE waitlist (id TEXT PRIMARY KEY, email TEXT UNIQUE, source TEXT);
CREATE TABLE notes (id TEXT PRIMARY KEY, waitlist_id TEXT REFERENCES waitlist(id) ON DELETE CASCADE, body TEXT);
SQL
cp "$work/base.sql" "$work/source.sql"
cp "$work/base.sql" "$work/target.sql"
cat >> "$work/source.sql" <<'SQL'
INSERT INTO waitlist VALUES ('keep', 'fixture@example.invalid', 'updated');
INSERT INTO waitlist VALUES ('new', 'new@example.invalid', 'cutover');
INSERT INTO notes VALUES ('n1','new','expected');
SQL
cat >> "$work/target.sql" <<'SQL'
INSERT INTO waitlist VALUES ('keep', 'fixture@example.invalid', 'previous');
INSERT INTO waitlist VALUES ('old', 'old@example.invalid', 'remove');
INSERT INTO notes VALUES ('n1','old','previous');
SQL
export WRANGLER_LOG_PATH="$work/wrangler.log"
export WRANGLER_SEND_METRICS=false
node --input-type=module - "$work/wrangler.json" <<'JS'
import { randomUUID } from 'node:crypto'
import { writeFileSync } from 'node:fs'
writeFileSync(process.argv[2], JSON.stringify({ name: 'glendy-migration-fixture', d1_databases: [{ binding: 'DB', database_name: 'glendy-migration-fixture', database_id: randomUUID() }] }))
JS
run() { npx wrangler d1 "$@" --local --config "$work/wrangler.json"; }
run execute DB --file "$work/target.sql" > "$work/load.log"
python3 -B scripts/delta-d1.py "$work/source.sql" "$work/target.sql" "$work/delta.sql" > "$work/first.json"
run execute DB --file "$work/delta.sql" > "$work/apply.log"
run export DB --output "$work/readback.sql" > "$work/export.log"
run execute DB --json --command 'PRAGMA foreign_key_check' > "$work/fk.json"
mkdir "$work/repeat"
python3 -B scripts/delta-d1.py "$work/source.sql" "$work/readback.sql" "$work/repeat/delta.sql" > "$work/second.json"
python3 - "$work" <<'PY'
import pathlib, json, sys
p=pathlib.Path(sys.argv[1])
first=json.loads((p/'first.json').read_text())
second=json.loads((p/'second.json').read_text())
assert first['changes']['waitlist']=={'insert':1,'update':1,'delete':1}, first['changes']
assert second['matchingTables']==second['comparedTables']==2 and second['changes']=={}
assert json.loads((p/'fk.json').read_text())[0]['results']==[]
assert not (p/'repeat/delta.sql').exists()
print('Local D1 delta fixture:', first['changes'])
print('Read-back matches 2/2 tables with no foreign-key violations. Rerun emitted no patch.')
PY
