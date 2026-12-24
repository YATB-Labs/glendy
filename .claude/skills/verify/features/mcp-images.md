---
paths:
  - 'src/server/images.ts'
  - 'src/server/mcp/protocol.ts'
  - 'src/server/mcp/tools.ts'
  - 'scripts/verify-mcp-images.ts'
run:
  - npm run verify:mcp-images
---

# MCP image content tools

MCP image content: uploads, style references and carousel photos as resized image blocks.

Proof: `verify:mcp-images` gets image blocks for `get_photo` and `get_style`, including a billing-on `photoIds` batch (`PASS: 17 checks`).

Details: [docs/verify/mcp-images.md](../../../../docs/verify/mcp-images.md)
