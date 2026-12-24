---
paths:
  - 'src/server/replies/**'
  - 'src/routes/_app/replies*'
  - 'src/routes/api/webhooks/instagram.ts'
  - 'src/components/replies.tsx'
  - 'src/components/reply-rules.tsx'
  - 'src/lib/replies.ts'
  - 'src/lib/feature-flags.ts'
  - 'src/server/log.ts'
  - 'scripts/verify-mcp-replies.ts'
  - 'scripts/verify-reply-logs.ts'
  - 'scripts/verify-reply-queue.ts'
run:
  - npm run verify:flow -- --features replies
  - npm run verify:mcp-replies
  - npm run verify:reply-logs
  - npm run verify:reply-queue
---

# Comment auto-replies

Comment auto-replies (behind the `comment-auto-reply` flag).

Proof: On the fake Meta, allowing replies on an account and replying to comments on a published post each land in D1 and at the fake. Every reply and message carries the glendy.ai sign-off by default; with `BILLING_ENABLED=true` the editor locks it on for a brand without the auto-reply add-on, the add-on turns it off (sends go out as written), and an ended subscription signs the next sends again. `verify:mcp-replies` drives the same rules over MCP. `verify:reply-logs` proves each failure and each send that worked reaches the console and PostHog Logs once, and that only a rate limit is retried. `verify:reply-queue` fills an account's hour and proves that waiting messages go out oldest first, ahead of new comments, once each.

Details: [docs/verify/replies.md](../../../../docs/verify/replies.md)
