// Secrets of optional integrations: without one, its feature is off. They stay out of wrangler.jsonc's secrets.required,
// because a required secret the deployed Worker lacks fails the deploy. vite.config.ts declares them for `vite dev`
// alone: with secrets.required set, wrangler passes only declared names from .dev.vars to the local Worker.
// Types: src/optional-secrets.d.ts. What each one is for: SELF_HOSTING.md.
export const OPTIONAL_SECRETS = [
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'TIKTOK_CLIENT_KEY',
  'TIKTOK_CLIENT_SECRET',
  'META_APP_ID',
  'META_APP_SECRET',
  'META_WEBHOOK_VERIFY_TOKEN',
  'APIFY_API_TOKEN',
  'AI_GATEWAY_TOKEN',
  'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET',
  'STRIPE_CALL_PLAN_PRICE_ID',
  'STRIPE_AUTO_REPLY_ADDON_PRICE_ID',
  'SLACK_BOT_TOKEN',
  'SLACK_ALERTS_CHANNEL_ID',
  'SLACK_BILLING_ALERTS_CHANNEL_ID',
  'LOOPS_API_KEY',
  // Not a secret: the override that turns video projects on for everyone (src/lib/feature-flags.ts).
  'VIDEO_EDITING_ENABLED',
  // Comma-separated Glendy staff emails who may see unpublished changelog drafts. Empty means nobody.
  'INTERNAL_ADMIN_EMAILS',
  // Set only during a key rotation.
  'TOKEN_ENCRYPTION_KEY_PREVIOUS',
]
