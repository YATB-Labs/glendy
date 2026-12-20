// Glendy's internal Slack bot (the glendy internal support agent): posts to internal channels with the Web API's
// chat.postMessage. Self-hosted builds leave SLACK_BOT_TOKEN unset, so nothing is ever sent.
import { env } from 'cloudflare:workers'

const slackEnv = () => env as { SLACK_BOT_TOKEN?: string; SLACK_API_BASE_URL?: string }

/** Whether a post to `channel` would be attempted: the bot token and the channel id are both set. */
export const slackReady = (channel: string | undefined): channel is string => Boolean(slackEnv().SLACK_BOT_TOKEN?.trim() && channel?.trim())

export type SlackMessage = { channel: string | undefined; text: string; blocks?: readonly unknown[] }

/**
 * Posts one message as the bot. Never throws. Slack answers HTTP 200 for most failures, so success needs both the HTTP
 * status and `{ ok: true }` in the body. Failures log Slack's error name, never the token or the request headers.
 */
export async function postSlackMessage({ channel, text, blocks }: SlackMessage): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!slackReady(channel)) return { ok: false, error: 'not_configured' }
  const { SLACK_BOT_TOKEN: token, SLACK_API_BASE_URL: base } = slackEnv()
  try {
    const response = await fetch(`${base?.trim() || 'https://slack.com/api'}/chat.postMessage`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token!.trim()}`, 'content-type': 'application/json; charset=utf-8' },
      body: JSON.stringify({ channel, text, blocks }),
    })
    const body = (await response.json().catch(() => null)) as { ok?: boolean; error?: string } | null
    if (response.ok && body?.ok === true) return { ok: true }
    const error = body?.error ?? `http_${response.status}`
    console.error('Slack chat.postMessage failed', { channel, status: response.status, error })
    return { ok: false, error }
  } catch (error) {
    // Only the error's name: a fetch error message can quote the request.
    console.error('Slack chat.postMessage failed', { channel, error: error instanceof Error ? error.name : 'unknown' })
    return { ok: false, error: 'network_error' }
  }
}
