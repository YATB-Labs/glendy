# Seeds a "Claude" MCP client and grant for the run's verify user, writes its access token, and logs in.
# Usage: seed.sh <run-state-dir> <email> <outDir>   (run from the repo root)
set -euo pipefail
RUN=$1 EMAIL=$2 OUT=$3
DB=$(ls "$RUN"/v3/d1/miniflare-D1DatabaseObject/*.sqlite | head -1)
U=$(sqlite3 "$DB" "select id from user where email='$EMAIL'")
PFX=$(grep -o "MCP_ACCESS_PREFIX = '[^']*'" src/server/mcp/oauth.ts | cut -d"'" -f2)
TOKEN="$PFX$(openssl rand -hex 24)"; H=$(printf %s "$TOKEN" | shasum -a 256 | cut -d' ' -f1)
NOW=$(($(date +%s)*1000)); FAR=$((NOW+86400000*30))
sqlite3 "$DB" "insert into mcp_oauth_client(id,name,redirect_uris,created_at) values('shot-claude','Claude','[\"https://claude.ai/cb\"]',$NOW);
insert into mcp_oauth_grant(id,user_id,client_id,redirect_host,scope,resource,access_token_hash,access_expires_at,refresh_token_hash,refresh_expires_at,created_at,updated_at)
values('shot-claude-grant','$U','shot-claude','claude.ai','mcp','http://localhost:3000/api/mcp','$H',$FAR,'shot-r',$FAR,$NOW,$NOW);"
(umask 077; printf %s "$TOKEN" > "$OUT/mcp-token")
echo "$DB" > "$OUT/db-path"
node "$(dirname "$0")/login.mjs" http://localhost:3000 "$EMAIL" verify-password-123 "$OUT/state.json"
