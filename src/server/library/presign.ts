// AWS Signature V4 query-string presigning for R2's S3 API, with WebCrypto only. Every header in `headers` is signed, so
// the URL works only with those exact values: a PUT URL that signs content-type and content-length uploads one file.

export type PresignInput = {
  method: 'GET' | 'PUT' | 'DELETE'
  /** `https://<host>/<bucket>/<key>`. */
  url: URL
  headers?: Record<string, string>
  expiresInSeconds: number
  accessKeyId: string
  secretAccessKey: string
  region?: string
  now?: Date
}

const encoder = new TextEncoder()
const hex = (bytes: ArrayBuffer) => [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('')
const sha256 = async (text: string) => hex(await crypto.subtle.digest('SHA-256', encoder.encode(text)))
async function hmac(key: ArrayBuffer | Uint8Array<ArrayBuffer>, text: string) {
  const cryptoKey = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(text))
}
// RFC 3986 unreserved characters stay; everything else is percent-encoded, as SigV4 requires.
const encode = (text: string) => encodeURIComponent(text).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)

/** Returns `url` with the X-Amz-* query parameters that authorize `method` on it until `expiresInSeconds` from now. */
export async function presign({ method, url, headers = {}, expiresInSeconds, accessKeyId, secretAccessKey, region = 'auto', now = new Date() }: PresignInput): Promise<string> {
  const amzDate = now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')
  const day = amzDate.slice(0, 8)
  const scope = `${day}/${region}/s3/aws4_request`
  const signed = Object.entries({ ...headers, host: url.host })
    .map(([name, value]) => [name.toLowerCase(), value.trim()] as const)
    .sort(([a], [b]) => (a < b ? -1 : 1))
  const signedHeaders = signed.map(([name]) => name).join(';')
  const query = new URLSearchParams(url.search)
  query.set('X-Amz-Algorithm', 'AWS4-HMAC-SHA256')
  query.set('X-Amz-Credential', `${accessKeyId}/${scope}`)
  query.set('X-Amz-Date', amzDate)
  query.set('X-Amz-Expires', String(expiresInSeconds))
  query.set('X-Amz-SignedHeaders', signedHeaders)
  const canonicalQuery = [...query]
    .map(([k, v]) => [encode(k), encode(v)])
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([k, v]) => `${k}=${v}`)
    .join('&')
  const canonicalPath = url.pathname
    .split('/')
    .map((segment) => encode(decodeURIComponent(segment)))
    .join('/')
  const canonicalRequest = [method, canonicalPath, canonicalQuery, signed.map(([n, v]) => `${n}:${v}\n`).join(''), signedHeaders, 'UNSIGNED-PAYLOAD'].join('\n')
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, await sha256(canonicalRequest)].join('\n')
  let key: ArrayBuffer = await hmac(encoder.encode(`AWS4${secretAccessKey}`), day)
  for (const part of [region, 's3', 'aws4_request']) key = await hmac(key, part)
  const signature = hex(await hmac(key, stringToSign))
  return `${url.origin}${canonicalPath}?${canonicalQuery}&X-Amz-Signature=${signature}`
}
