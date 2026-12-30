// Posts a notification to a webhook of a team: a Slack or Discord channel in that app's format, anything else as JSON. The
// address is a secret, because whoever has it can post there. It is stored sealed, and no log, error or answer has it.
import { eq } from 'drizzle-orm'
import { db } from '#/server/db/client'
import { notificationWebhook } from '#/server/db/schema'
import { excerpt, oneLine } from '#/server/email'
import { validateRemoteUrl } from '#/server/remote-file'
// eslint-disable-next-line no-restricted-imports -- The rule keeps social tokens in one file. This one is where webhook addresses are opened, and nowhere else.
import { open, seal } from '#/server/social/seal'
import { keyring } from '#/server/social/tokens'
import type { Told } from './tell'

const TIMEOUT_MS = 5000
const MAX_SHOWN = 10

export type WebhookMessage = Pick<Told, 'headline' | 'entries' | 'action'> & {
  /** The same each time one message is tried. */
  id: string
  type: string
  createdAt: Date
  team: string
  url: string
}

/** The address if messages may go there: public HTTPS, and not this deployment. A live check runs its receiver on this machine. */
export function webhookUrl(address: string) {
  if (import.meta.env.DEV && /^http:\/\/localhost:\d+\//.test(address)) return new URL(address)
  return validateRemoteUrl(address)
}

export const sealAddress = async (webhookId: string, url: URL) => seal(await keyring(), url.href, `${webhookId}:url`)

/** More people read a channel than may see addresses in the app. */
const withoutAddresses = (text: string) => text.replace(/\S+@\S+\.\S+/g, 'Someone')

const slackEscaped = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const discordEscaped = (text: string) => text.replace(/[\\`*_~|<>[\]()#:@-]/g, '\\$&')

function requestFor(url: URL, message: WebhookMessage): { to: URL; body: object } {
  const { id, type, createdAt, team, headline, entries, action } = message
  const title = withoutAddresses(headline)
  const all = entries.map(({ who, where, words }) => ({ who: `${withoutAddresses(who)}${where ? `, ${where}` : ''}`, words }))
  const isSlack = url.hostname === 'hooks.slack.com'
  const isDiscord = /^((ptb|canary)\.)?discord(app)?\.com$/.test(url.hostname)
  if (!isSlack && !isDiscord) {
    // Field by field: what else there is to tell, such as an address, stays out.
    return { to: url, body: { id, type, createdAt, team, title, text: [title, ...all.map(({ who, words }) => (words ? `${who}:\n${words}` : who))].join('\n\n'), url: message.url } }
  }

  // Strangers typed these words, so none of them may become a link, a mention or formatting.
  const shown = all.slice(0, MAX_SHOWN).map(({ who, words }) => ({ who: oneLine(who), words: words && excerpt(words) }))
  const more = (left: number) => (left > 0 ? [`And ${left} more.`] : [])
  if (isSlack) {
    const plain = (text: string) => ({ type: 'section', text: { type: 'plain_text', text, emoji: false } })
    const lines = [oneLine(title), ...shown.map(({ who, words }) => (words ? `${who}:\n${words}` : who)), ...more(all.length - shown.length)]
    return {
      to: url,
      body: {
        // For the alert. The channel shows the blocks.
        text: slackEscaped(lines[0]),
        blocks: [...lines.map(plain), { type: 'section', text: { type: 'mrkdwn', text: `<${message.url}|${action}>` } }],
        unfurl_links: false,
      },
    }
  }

  const lines = [`**${discordEscaped(oneLine(title))}**`]
  const link = `[${action}](<${message.url}>)`
  for (const { who, words } of shown) {
    const quote = words ? `:\n${discordEscaped(words).replace(/^/gm, '> ')}` : ''
    // Discord refuses more than 2,000 characters.
    if ([...lines, link].join('\n\n').length + who.length * 2 + quote.length > 1950) break
    lines.push(discordEscaped(who) + quote)
  }
  const to = new URL(url)
  // Without it, Discord doesn't say when a message can't be posted.
  to.searchParams.set('wait', 'true')
  return { to, body: { content: [...lines, ...more(all.length - lines.length + 1), link].join('\n\n'), allowed_mentions: { parse: [] } } }
}

/** False: the address refuses it, and trying again won't help. It throws when that may. */
export async function postMessage(address: string, message: WebhookMessage): Promise<boolean> {
  const url = webhookUrl(address)
  if (!url) return false
  const { to, body } = requestFor(url, message)
  // A redirect may lead to an address that isn't allowed, so none is followed. An error of `fetch` can quote the address.
  const response = await fetch(to, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => {
    throw new Error('The webhook gave no answer')
  })
  await response.body?.cancel()
  if (response.status >= 500 || [408, 425, 429].includes(response.status)) throw new Error(`The webhook answered ${response.status}`)
  return response.ok
}

/** Posts to a team's webhook, and keeps whether the last message arrived. */
export async function sendToWebhook(webhook: { id: string; sealedUrl: string }, message: WebhookMessage) {
  let arrived = false
  try {
    arrived = await postMessage(await open(await keyring(), webhook.sealedUrl, `${webhook.id}:url`), message)
  } finally {
    await db
      .update(notificationWebhook)
      .set({ failedAt: arrived ? null : new Date() })
      .where(eq(notificationWebhook.id, webhook.id))
  }
}
