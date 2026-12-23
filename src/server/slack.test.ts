import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { env } from 'cloudflare:workers'
import { postSlackMessage } from './slack'

const TOKEN = 'xoxb-test-secret-token'
const testEnv = env as unknown as Record<string, unknown>

function stubSlack(status: number, body: unknown) {
  const requests: { url: string; init: RequestInit }[] = []
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (url, init) => {
    requests.push({ url: String(url), init: init! })
    return new Response(JSON.stringify(body), { status })
  })
  return requests
}

beforeEach(() => {
  testEnv.SLACK_BOT_TOKEN = TOKEN
  testEnv.SLACK_API_BASE_URL = ''
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('postSlackMessage', () => {
  it('posts chat.postMessage with the bot token, JSON body, channel, text and blocks', async () => {
    const requests = stubSlack(200, { ok: true, ts: '1.2' })
    const blocks = [{ type: 'section', text: { type: 'mrkdwn', text: 'hi' } }]
    expect(await postSlackMessage({ channel: 'C0000000000', text: 'hi', blocks })).toEqual({ ok: true })
    expect(requests).toHaveLength(1)
    expect(requests[0].url).toBe('https://slack.com/api/chat.postMessage')
    expect(requests[0].init.method).toBe('POST')
    expect(requests[0].init.headers).toEqual({ authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json; charset=utf-8' })
    expect(JSON.parse(String(requests[0].init.body))).toEqual({ channel: 'C0000000000', text: 'hi', blocks })
  })

  it('uses SLACK_API_BASE_URL when set', async () => {
    testEnv.SLACK_API_BASE_URL = 'http://localhost:9999/api'
    const requests = stubSlack(200, { ok: true })
    await postSlackMessage({ channel: 'C1', text: 'hi' })
    expect(requests[0].url).toBe('http://localhost:9999/api/chat.postMessage')
  })

  it.each([
    ['Slack ok:false on HTTP 200', 200, { ok: false, error: 'not_in_channel' }, 'not_in_channel'],
    ['an HTTP error', 500, { ok: false, error: 'internal_error' }, 'internal_error'],
    ['an HTTP error without a JSON body', 502, null, 'http_502'],
  ])('reports %s with its error name and never logs the token', async (_name, status, body, error) => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    stubSlack(status, body)
    expect(await postSlackMessage({ channel: 'C1', text: 'hi' })).toEqual({ ok: false, error })
    expect(errors).toHaveBeenCalledWith('Slack chat.postMessage failed', { channel: 'C1', status, error })
    expect(JSON.stringify(errors.mock.calls)).not.toContain(TOKEN)
  })

  it('swallows a network error, logging only its name', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError(`request failed: Authorization: Bearer ${TOKEN}`))
    expect(await postSlackMessage({ channel: 'C1', text: 'hi' })).toEqual({ ok: false, error: 'network_error' })
    expect(JSON.stringify(errors.mock.calls)).not.toContain(TOKEN)
    expect(JSON.stringify(errors.mock.calls)).not.toContain('Bearer')
  })

  it('gives up on a Slack that never answers', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort(new DOMException('timed out', 'TimeoutError')))
    vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => new Promise((_, reject) => init?.signal?.aborted && reject(init.signal.reason as Error)))
    expect(await postSlackMessage({ channel: 'C1', text: 'hi' })).toEqual({ ok: false, error: 'network_error' })
  })

  it.each([
    ['the token is unset', undefined, 'C1'],
    ['the token is blank', '  ', 'C1'],
    ['the channel is unset', TOKEN, undefined],
    ['the channel is blank', TOKEN, ''],
  ])('is a no-op without a request when %s', async (_name, token, channel) => {
    testEnv.SLACK_BOT_TOKEN = token
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    expect(await postSlackMessage({ channel, text: 'hi' })).toEqual({ ok: false, error: 'not_configured' })
    expect(fetchSpy).not.toHaveBeenCalled()
  })
})
