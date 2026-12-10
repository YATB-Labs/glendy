import { env } from 'cloudflare:workers'

/** A public file of the marketing site, such as the founder photo, kept in R2 under `site/`. Nothing else in the bucket is reachable. */
export async function siteAsset(path: string) {
  const object = await env.MEDIA.get(`site/${path}`)
  return object ? { ok: true as const, object } : { ok: false as const, error: 'not_found' as const }
}
