// Optional bindings that `wrangler types` cannot know about, because they are deliberately left out of
// `secrets.required` (deploys must succeed without Google configured).
declare namespace Cloudflare {
  interface Env {
    GOOGLE_CLIENT_ID?: string
    GOOGLE_CLIENT_SECRET?: string
  }
}
