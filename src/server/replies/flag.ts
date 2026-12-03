// The comment auto-replies flag (docs/design/auto-replies.md, "Flag"). A wrangler var, "false" in production
// until Meta approves the comment and message permissions. Every boundary checks it again on the server: the replies
// page and its operations, the connect start and callback, the webhook, and each send.
import { env } from 'cloudflare:workers'

// wrangler types the value as the literal in wrangler.jsonc; .dev.vars overrides it.
export const commentAutoReplyEnabled = () => (env.COMMENT_AUTO_REPLY_ENABLED as string) === 'true'
