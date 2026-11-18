# Cloudflare migration CLI

Use a fresh checkout with no local glendy data. Run `npm ci` first. These commands use local D1 fixtures and do not need Cloudflare login.

```sh
npm run -s cf:migrate -- config preview glendy-migration-fixture 214404d0-519d-40a2-aa25-e3a54187a87b glendy-migration-fixture
npx wrangler d1 migrations apply DB --local --config scripts/wrangler.yk-labs-data.json
npx wrangler d1 execute DB --local --config scripts/wrangler.yk-labs-data.json \
  --command "CREATE TABLE migration_fixture (value TEXT); INSERT INTO migration_fixture VALUES ('fixture-only');"
npm run -s cf:migrate -- d1-export --local
npm run -s cf:migrate -- d1-import "$SNAPSHOT" --local
npx wrangler d1 execute DB --local --config .wrangler-yatb.jsonc --json \
  --command 'SELECT value FROM migration_fixture; SELECT count(*) FROM d1_migrations; PRAGMA foreign_key_check;'
```

Set `SNAPSHOT` to the printed fixture SQL path. Verify that the target has the fixture row, the migration ledger and no foreign-key violations. Run the import again and expect rejection because the database has tables.

Build the default config with `npm run build`. Then build with `CLOUDFLARE_VITE_WRANGLER_CONFIG_PATH=.wrangler-yatb.jsonc npm run build`. Inspect each generated Worker config for the expected account ID, routing and resource bindings. To verify cutover routing, move the generated source config aside, regenerate it with `config cutover` and repeat the selected build.

The R2 command requires bucket-scoped S3 credentials and YATB resources for a remote rehearsal. Locally, exercise `rclone copy --metadata` and `rclone check --download` against fixture directories. Verify that dry-run leaves the destination empty, copy mirrors the fixture bytes and check rejects an extra destination key. Do not run the app with live credentials for this check.
