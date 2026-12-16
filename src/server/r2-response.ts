import { env } from 'cloudflare:workers'

type Located = { ok: true; contentType: string; key: string } | { ok: true; contentType: string; body: Uint8Array<ArrayBuffer> } | { ok: false } | null

/** A download header: an ASCII name for old clients, and the real one, accents and all, for the rest (RFC 6266). */
export const attachment = (filename: string) =>
  `attachment; filename="${filename.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(filename)}`

/** Streams the R2 object an operation located, or the bytes it built, with its content type and `headers`, or answers a bare 404. */
export async function streamObject(file: Located, headers: Record<string, string>) {
  if (!file?.ok) return new Response('Not found', { status: 404 })
  const body = 'body' in file ? file.body : (await env.MEDIA.get(file.key))?.body
  if (!body) return new Response('Not found', { status: 404 })
  return new Response(body, { headers: { 'content-type': file.contentType, 'x-content-type-options': 'nosniff', ...headers } })
}
