---
paths:
  - 'src/server/replies/**'
  - 'src/routes/_app/replies*'
  - 'src/routes/api/webhooks/instagram.ts'
  - 'src/components/replies.tsx'
  - 'src/components/reply-rules.tsx'
  - 'src/lib/replies.ts'
  - 'src/lib/feature-flags.ts'
run:
  - npm run verify:flow -- --features replies
---

# Comment auto-replies

Comment auto-replies (behind the `comment-auto-reply` flag).

Proof: On the fake Meta, allowing replies on an account and replying to comments on a published post each land in D1 and at the fake.

Details: [docs/verify/replies.md](../../../../docs/verify/replies.md)
