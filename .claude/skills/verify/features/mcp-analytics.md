---
paths:
  - 'src/server/mcp/analytics.ts'
  - 'scripts/verify-mcp-analytics.ts'
run:
  - npx vitest run src/server/mcp/analytics.test.ts
  - npm run verify:mcp-analytics
---

# MCP Analytics in PostHog

PostHog MCP Analytics events for `/api/mcp`.

Proof: `verify:mcp-analytics` sends events to a local receiver only, and tool results are identical with analytics on and off.

Details: [docs/verify/mcp-analytics.md](../../../../docs/verify/mcp-analytics.md)
