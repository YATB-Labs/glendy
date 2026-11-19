import { env } from 'cloudflare:workers'

type Located = { ok: true; key: string; contentType: string } | { ok: false } | null

/** Streams the R2 object an operation located, with its content type and `headers`, or answers a bare 404. */
export async function streamObject(file: Located, headers: Record<string, string>) {
  const object = file?.ok ? await env.MEDIA.get(file.key) : null
  if (!file?.ok || !object) return new Response('Not found', { status: 404 })
  return new Response(object.body, { headers: { 'content-type': file.contentType, ...headers } })
}
