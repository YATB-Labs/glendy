// The ffmpeg container (containers/media/) behind a Durable Object. One instance per source video, so a video is
// downloaded into the container once and reused by its audio chunks and storyboard sheets.
import { Container, getContainer } from '@cloudflare/containers'
import { env } from 'cloudflare:workers'

export class MediaProcessor extends Container<Env> {
  defaultPort = 8080
  sleepAfter = '5m'
  enableInternet = false
}

// The container's only way out: read-only access to downloaded source videos, files uploaded to publish, video
// projects and Uploads in the MEDIA bucket. Assigned, not declared as a static field: the package registers handlers in its static setter, which a field
// would bypass.
MediaProcessor.outboundByHost = {
  'r2.internal': async (request: Request, env: Env) => {
    const key = decodeURIComponent(new URL(request.url).pathname.slice(1))
    if (request.method !== 'GET' || !/^(posts\/[^/]+\/source\/|brands\/[^/]+\/(media|videos|library)\/)/.test(key)) return new Response('Forbidden', { status: 403 })
    const object = await env.MEDIA.get(key)
    return object ? new Response(object.body, { headers: { 'content-length': String(object.size) } }) : new Response('Not found', { status: 404 })
  },
}

/** POSTs JSON to the container that holds `sourceKey`. */
export function processorFetch(sourceKey: string, path: '/probe' | '/audio' | '/storyboard' | '/frames', body: Record<string, unknown>) {
  return getContainer(env.MEDIA_PROCESSOR, sourceKey).fetch(
    new Request(`http://media${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ source: sourceKey, ...body }) }),
  )
}
