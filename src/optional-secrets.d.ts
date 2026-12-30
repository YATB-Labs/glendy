// `wrangler types` types only the secrets in wrangler.jsonc's secrets.required. These are the ones in
// scripts/optional-secrets.ts: undefined on a deployment that leaves the integration out.
declare namespace Cloudflare {
  interface Env {
    GOOGLE_CLIENT_ID?: string
    GOOGLE_CLIENT_SECRET?: string
    TIKTOK_CLIENT_KEY?: string
    TIKTOK_CLIENT_SECRET?: string
    META_APP_ID?: string
    META_APP_SECRET?: string
    META_WEBHOOK_VERIFY_TOKEN?: string
    APIFY_API_TOKEN?: string
    AI_GATEWAY_TOKEN?: string
    STRIPE_SECRET_KEY?: string
    STRIPE_WEBHOOK_SECRET?: string
    STRIPE_CALL_PLAN_PRICE_ID?: string
    STRIPE_AUTO_REPLY_ADDON_PRICE_ID?: string
    SLACK_BOT_TOKEN?: string
    SLACK_ALERTS_CHANNEL_ID?: string
    SLACK_BILLING_ALERTS_CHANNEL_ID?: string
    LOOPS_API_KEY?: string
    VIDEO_EDITING_ENABLED?: string
    INTERNAL_ADMIN_EMAILS?: string
    TOKEN_ENCRYPTION_KEY_PREVIOUS?: string
  }
}
