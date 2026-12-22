---
paths:
  - 'src/server/replies/**'
  - 'src/routes/_app/replies*'
  - 'src/routes/api/webhooks/instagram.ts'
  - 'src/components/replies.tsx'
  - 'src/components/reply-rules.tsx'
  - 'src/lib/replies.ts'
  - 'src/lib/feature-flags.ts'
  - 'scripts/verify-mcp-replies.ts'
run:
  - npm run verify:flow -- --features replies
  - npm run verify:mcp-replies
---

# Comment auto-replies

Comment auto-replies (behind the `comment-auto-reply` flag).

Proof: On the fake Meta, allowing replies on an account and replying to comments on a published post each land in D1 and at the fake. Every reply and message carries the glendy.ai sign-off by default; with `BILLING_ENABLED=true` the editor locks it on for a brand without a plan, an active plan turns it off (sends go out as written), and a lapsed plan signs the next sends again. `verify:mcp-replies` drives the same rules over MCP.

Details: [docs/verify/replies.md](../../../../docs/verify/replies.md)
