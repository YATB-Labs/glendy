// A stand-in for the two Loops contact endpoints Glendy calls (src/server/loops.ts), for verify:flow.
import { createServer } from 'node:http'

export const FAKE_LOOPS_PORT = 3106
export const FAKE_LOOPS_KEY = 'fake-loops-key'

export type FakeContact = { userId: string; email?: string; firstName?: string; lastName?: string; source?: string; subscribed: boolean }

/** `contacts` is the audience by user id. `requests` lists every call as `METHOD path`. */
export async function startFakeLoops(port = FAKE_LOOPS_PORT) {
  const contacts = new Map<string, FakeContact>()
  const requests: string[] = []
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', `http://localhost:${port}`)
    let raw = ''
    req.on('data', (chunk: Buffer) => (raw += chunk.toString()))
    req.on('end', () => {
      const answer = (status: number, body: unknown) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
      requests.push(`${req.method} ${url.pathname}`)
      if (req.headers.authorization !== `Bearer ${FAKE_LOOPS_KEY}`) return answer(401, { success: false, message: 'Invalid API key' })
      if (req.method === 'GET' && url.pathname === '/contacts/find') {
        const found = contacts.get(url.searchParams.get('userId') ?? '')
        return answer(200, found ? [found] : [])
      }
      if (req.method === 'PUT' && url.pathname === '/contacts/update') {
        const sent = JSON.parse(raw) as Partial<FakeContact> & { userId: string }
        contacts.set(sent.userId, { subscribed: true, ...contacts.get(sent.userId), ...sent })
        return answer(200, { success: true, id: `contact-${sent.userId}` })
      }
      answer(404, { success: false, message: 'Not found' })
    })
  })
  await new Promise<void>((resolve) => server.listen(port, resolve))
  return { contacts, requests, close: () => server.close() }
}
