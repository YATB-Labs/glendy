// Screenshots pages in Browser Run (docs/design/carousel-editor.md, "One renderer"): one browser session for all the
// pages, driven over the Chrome DevTools Protocol. Local dev runs the same calls against a Chrome on the machine.
import { env } from 'cloudflare:workers'

const HOST = 'https://browser-run.invalid'
const READY_MS = 30_000
const COMMAND_MS = 45_000

type Cdp = (method: string, params?: Record<string, unknown>) => Promise<Record<string, unknown>>

/** A CDP client on one socket. Commands carry the page's session id once it is attached. */
function client(socket: WebSocket) {
  let next = 0
  const pending = new Map<number, { resolve: (r: Record<string, unknown>) => void; reject: (e: Error) => void }>()
  const failAll = (error: Error) => {
    for (const p of pending.values()) p.reject(error)
    pending.clear()
  }
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(typeof event.data === 'string' ? event.data : new TextDecoder().decode(event.data as ArrayBuffer)) as {
      id?: number
      result?: Record<string, unknown>
      error?: { message: string }
    }
    const waiting = message.id === undefined ? undefined : pending.get(message.id)
    if (!waiting || message.id === undefined) return
    pending.delete(message.id)
    if (message.error) waiting.reject(new Error(message.error.message))
    else waiting.resolve(message.result ?? {})
  })
  socket.addEventListener('close', () => failAll(new Error('the browser closed the connection')))
  return (sessionId?: string): Cdp =>
    (method, params = {}) =>
      new Promise((resolve, reject) => {
        const id = ++next
        const timer = setTimeout(() => {
          pending.delete(id)
          reject(new Error(`${method} timed out`))
        }, COMMAND_MS)
        pending.set(id, {
          resolve: (r) => (clearTimeout(timer), resolve(r)),
          reject: (e) => (clearTimeout(timer), reject(e)),
        })
        socket.send(JSON.stringify({ id, method, params, sessionId }))
      })
}

/** Resolves once the page has set `document.body.dataset.ready = '1'`, and rejects after READY_MS. */
const WAIT_FOR_READY = `new Promise((resolve, reject) => {
  const start = Date.now()
  const poll = () => {
    if (document.body && document.body.dataset.ready === '1') return resolve(true)
    if (Date.now() - start > ${READY_MS}) return reject(new Error('the page never set data-ready'))
    setTimeout(poll, 50)
  }
  poll()
})`

const LAUNCH_TRIES = 5

/** Starts a browser, retrying the 429 Browser Run answers past 3 new browsers a second (Workers Paid). */
async function launch() {
  for (let tries = 1; ; tries++) {
    const response = await env.BROWSER.fetch(`${HOST}/v1/devtools/browser`, { method: 'POST' })
    if (response.status !== 429 || tries === LAUNCH_TRIES) return response
    await response.body?.cancel()
    const seconds = Math.min(Number(response.headers.get('retry-after')) || tries, 5)
    // Jitter, or the calls of one burst would all come back together.
    await new Promise((resolve) => setTimeout(resolve, (seconds + Math.random()) * 1000))
  }
}

export type ScreenshotOptions = {
  quality?: number
  scale?: number
}

/**
 * Loads each URL in one page of one browser session at `width` × `height`, waits for it to set
 * `document.body.dataset.ready = '1'`, and screenshots it as a JPEG. The JPEGs come back in order.
 */
export async function screenshotPages(
  urls: string[],
  { width, height }: { width: number; height: number },
  options: ScreenshotOptions = {},
): Promise<Uint8Array[]> {
  // shortcut: the binding's HTTP routes, as @cloudflare/puppeteer uses them, because the local simulator in this
  // wrangler lacks the RPC launch(); switch to env.BROWSER.launch() once wrangler is upgraded.
  const acquired = await launch()
  if (!acquired.ok) throw new Error(`Browser Run would not start a browser: ${acquired.status} ${await acquired.text()}`)
  const { sessionId: browserId } = await acquired.json<{ sessionId: string }>()
  const upgrade = await env.BROWSER.fetch(`${HOST}/v1/devtools/browser/${browserId}`, { headers: { Upgrade: 'websocket' } })
  const socket = upgrade.webSocket
  if (!socket) throw new Error(`Browser Run answered ${upgrade.status} instead of a WebSocket`)
  socket.accept()
  try {
    const session = client(socket)
    const { targetId } = await session()('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await session()('Target.attachToTarget', { targetId, flatten: true })
    const page = session(sessionId as string)
    await page('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    const shots: Uint8Array[] = []
    for (const url of urls) {
      // The previous slide's page says ready until it is replaced. The route may redirect, so the URL can't tell them apart.
      await page('Runtime.evaluate', { expression: 'document.body && delete document.body.dataset.ready' })
      await page('Page.navigate', { url })
      // The first poll can land in the page being replaced; its context dies, so ask again.
      for (let tries = 0; ; tries++) {
        const { exceptionDetails } = await page('Runtime.evaluate', { expression: WAIT_FOR_READY, awaitPromise: true }).catch((error: Error) => {
          if (tries < 3 && /context|destroyed|navigat/i.test(error.message)) return { exceptionDetails: 'retry' }
          throw error
        })
        if (!exceptionDetails) break
        // Without the query: it holds the render token.
        if (exceptionDetails !== 'retry') throw new Error(`${url.split('?')[0]}: ${(exceptionDetails as { exception?: { description?: string } }).exception?.description ?? 'the page failed'}`)
      }
      const { data } = await page('Page.captureScreenshot', {
        format: 'jpeg',
        quality: options.quality ?? 92,
        captureBeyondViewport: false,
        ...(options.scale !== undefined && options.scale !== 1
          ? { clip: { x: 0, y: 0, width, height, scale: options.scale } }
          : {}),
      })
      shots.push(new Uint8Array(Buffer.from(data as string, 'base64')))
    }
    return shots
  } finally {
    socket.close()
    await env.BROWSER.fetch(`${HOST}/v1/devtools/browser/${browserId}`, { method: 'DELETE' }).catch(() => {})
  }
}
