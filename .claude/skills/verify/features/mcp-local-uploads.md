---
paths:
  - 'src/server/library/media-upload.ts'
  - 'src/routes/api/media-uploads/$token.ts'
  - 'src/server/signing.ts'
  - 'scripts/verify-mcp-local-uploads.ts'
run:
  - npx vitest run src/server/library/media-upload.test.ts src/server/mcp/protocol.test.ts
  - 'manual: npm run verify:mcp-local-uploads: runs on remote bindings, since list_uploads search needs Vectorize; needs a Wrangler login and env:pull'
---

# MCP local file uploads (signed Glendy PUT)

Uploading a local file over MCP: request, signed PUT, finalize.

Proof: `verify:mcp-local-uploads` checks the signed PUT (forged, expired, wrong type and size refused), idempotent finalize, and per-file results.

Details: [docs/verify/mcp-local-uploads.md](../../../../docs/verify/mcp-local-uploads.md)
