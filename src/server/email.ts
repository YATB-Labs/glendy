import { env } from 'cloudflare:workers'
import { CALL_PLAN_UNIT_CENTS, CALLS_PER_PLAN_UNIT, formatCalls } from '#/lib/billing'
import { FEATURE_FLAGS } from '#/lib/feature-flags'
import { siteConfig } from '#/lib/site'
import type { Role } from '#/lib/team'
import type { Told } from '#/server/notifications/tell'

type OtpPurpose = 'sign-in' | 'email-verification' | 'forget-password' | 'change-email'

const SUBJECT: Record<OtpPurpose, string> = {
  'sign-in': 'Your sign-in code',
  'email-verification': 'Verify your email',
  'forget-password': 'Reset your password',
  'change-email': 'Confirm your new email',
}

export async function sendOtpEmail(to: string, otp: string, purpose: OtpPurpose) {
  const subject = `${SUBJECT[purpose]}: ${otp}`
  const text = `Your ${siteConfig.name} code is ${otp}. It expires in 5 minutes. If you didn't request it, you can ignore this email.`
  await env.EMAIL.send({
    from: { email: env.EMAIL_FROM, name: siteConfig.name },
    to,
    subject,
    text,
    html: `<p>Your ${siteConfig.name} code is</p><p style="font-size:28px;font-weight:600;letter-spacing:6px">${otp}</p><p>It expires in 5 minutes. If you didn't request it, you can ignore this email.</p>`,
  })
}

export async function sendPasswordResetEmail(to: string, { url, minutes }: { url: string; minutes: number }) {
  const line = `Someone asked to reset the password of your ${siteConfig.name} account.`
  const end = `The link works once, for ${minutes} minutes. If you didn't ask for it, you can ignore this email. You can also log in without a password: ask for a code by email on the login page, or use Google if your account is linked to it.`
  await env.EMAIL.send({
    from: { email: env.EMAIL_FROM, name: siteConfig.name },
    to,
    subject: `Reset your ${siteConfig.name} password`,
    text: `${line}\n\nChoose a new password: ${url}\n\n${end}`,
    html: [
      `<p>${line}</p>`,
      `<p><a href="${escapeHtml(url)}" style="display:inline-block;background:#3b74eb;color:#ffffff;text-decoration:none;font-weight:600;padding:10px 18px;border-radius:9999px">Choose a new password</a></p>`,
      `<p style="color:#71717a;font-size:13px">${end}</p>`,
    ].join(''),
  })
}

export async function sendPasswordChangedEmail(to: string, { effect, resetUrl }: { effect: string; resetUrl: string }) {
  const line = `A new password was saved for your ${siteConfig.name} account. ${effect}`
  const end = `If this wasn't you, reset your password now. That logs out every device and disconnects every AI agent.`
  await env.EMAIL.send({
    from: { email: env.EMAIL_FROM, name: siteConfig.name },
    to,
    subject: `Your ${siteConfig.name} password was changed`,
    text: `${line}\n\n${end}\n\nReset your password: ${resetUrl}`,
    html: `<p>${line}</p><p>${end}</p><p><a href="${escapeHtml(resetUrl)}">Reset your password</a></p>`,
  })
}

/** Keeps mail apps from making a link of a web address that someone typed, for words in an email to a stranger. */
const unlinked = (value: string) => value.replace(/(:\/\/|[\p{L}\p{N}-]\.)(?=[\p{L}\p{N}-])/gu, '$1\u200b')

const escapeHtml = (value: string) => value.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)

export async function sendCallLimitEmail(to: string, input: { brandName: string; limit: number; billingUrl: string }) {
  const { brandName, limit, billingUrl } = input
  const safeName = escapeHtml(brandName)
  const spent = `used all ${formatCalls(limit)} monthly MCP calls, so MCP calls are paused`
  const options = `add a unit (+$${CALL_PLAN_UNIT_CENTS / 100}/mo per ${formatCalls(CALLS_PER_PLAN_UNIT)} calls)`
  await env.EMAIL.send({
    from: { email: env.EMAIL_FROM, name: siteConfig.name },
    to,
    subject: `${brandName} reached its monthly MCP call limit`,
    text: `${brandName} ${spent}. To keep going, ${options}: ${billingUrl}`,
    html: `<p>${safeName} ${spent}.</p><p>To keep going, ${options} on <a href="${billingUrl}">your billing page</a>.</p>`,
  })
}

export async function sendPlanRenewedEmail(to: string, { brandName, limit, billingUrl }: { brandName: string; limit: number; billingUrl: string }) {
  const refilled = `plan renewed, so all ${formatCalls(limit)} monthly MCP calls are available again`
  await env.EMAIL.send({
    from: { email: env.EMAIL_FROM, name: siteConfig.name },
    to,
    subject: `${brandName} has its full monthly MCP calls again`,
    text: `${brandName}'s ${refilled}. See your usage: ${billingUrl}`,
    html: `<p>${escapeHtml(brandName)}'s ${refilled}.</p><p>See your usage on <a href="${escapeHtml(billingUrl)}">your billing page</a>.</p>`,
  })
}

export async function sendFreeWeeklyLimitEmail(
  to: string,
  input: { brandName: string; limit: number; resetsAt: string; canUpgrade: boolean; upgradeUrl: string; billingUrl: string },
) {
  const { brandName, limit, resetsAt, canUpgrade, upgradeUrl, billingUrl } = input
  const safeName = escapeHtml(brandName)
  const safeUpgrade = escapeHtml(upgradeUrl)
  const safeBilling = escapeHtml(billingUrl)
  const resetDate = new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(resetsAt))
  const price = `$${CALL_PLAN_UNIT_CENTS / 100}/mo`
  const unit = formatCalls(CALLS_PER_PLAN_UNIT)
  const subject = 'You just hit your weekly limit on Glendy.'
  const used = `Your agent just used all ${formatCalls(limit)} free ${siteConfig.name} MCP calls for the week. Busy week!`
  const text = [
    used,
    '',
    `Free calls reset ${resetDate} at 00:00 UTC. If you'd like to keep rolling right away, you can upgrade ${brandName} (${price} for ${unit} MCP calls/mo): ${upgradeUrl}`,
    '',
    `Or view your billing page anytime: ${billingUrl}`,
  ].join('\n')
  const member = `Free calls reset ${resetDate} at 00:00 UTC. To keep going before then, ask an owner or admin of ${brandName} to upgrade it (${price} for ${unit} MCP calls/mo).`
  const html = [
    `<p>${used}</p>`,
    `<p>Free calls reset ${resetDate} at 00:00 UTC. If you'd like to keep rolling right away, you can upgrade ${safeName} (${price} for ${unit} MCP calls/mo).</p>`,
    `<p><a href="${safeUpgrade}" style="display:inline-block;background:#3b74eb;color:#ffffff;text-decoration:none;font-weight:600;padding:10px 18px;border-radius:9999px">Upgrade ${safeName}</a></p>`,
    `<p style="color:#71717a;font-size:13px">Or manage your plan anytime on <a href="${safeBilling}">your billing page</a>.</p>`,
  ].join('')
  await env.EMAIL.send({
    from: { email: env.EMAIL_FROM, name: siteConfig.name },
    to,
    subject,
    // Only owners and admins can open billing.
    text: canUpgrade ? text : `${used}\n\n${member}`,
    html: canUpgrade ? html : `<p>${used}</p><p>${escapeHtml(member)}</p>`,
  })
}

const ROLE_LINE: Record<Role, string> = { owner: 'an owner', admin: 'an admin', member: 'a member' }

export async function sendInviteEmail(to: string, input: { brandName: string; inviterName: string; role: Role; url: string; expiresAt: Date }) {
  const { brandName, inviterName, role, url, expiresAt } = input
  const date = new Intl.DateTimeFormat('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' }).format(expiresAt)
  const line = `${inviterName} invited you to join the ${brandName} team on ${siteConfig.name} as ${ROLE_LINE[role]}.`
  const end = `The invite works for ${to} until ${date}. If you don't know ${inviterName}, you can ignore this email.`
  await env.EMAIL.send({
    from: { email: env.EMAIL_FROM, name: siteConfig.name },
    to,
    subject: `Join ${brandName} on ${siteConfig.name}`,
    text: `${line}\n\nJoin the team: ${url}\n\n${end}`,
    html: [
      `<p>${escapeHtml(line)}</p>`,
      `<p><a href="${escapeHtml(url)}" style="display:inline-block;background:#3b74eb;color:#ffffff;text-decoration:none;font-weight:600;padding:10px 18px;border-radius:9999px">Join the team</a></p>`,
      `<p style="color:#71717a;font-size:13px">${escapeHtml(end)}</p>`,
    ].join(''),
  })
}

const oneLine = (value: string) => unlinked(value.replace(/\s+/g, ' '))

const quote = (words: string) => `<blockquote style="margin:0;padding:12px 16px;border-radius:16px;background:#f4f4f5;white-space:pre-wrap">${escapeHtml(words)}</blockquote>`
const button = (url: string, action: string) =>
  `<p><a href="${escapeHtml(url)}" style="display:inline-block;background:#3b74eb;color:#ffffff;text-decoration:none;font-weight:600;padding:10px 18px;border-radius:9999px">${action}</a></p>`

type Person = { name: string; email: string }

/** An email about a video, from one person to another who may not know them. What `from` typed is shown as their words, and is never a link. */
async function sendVideoEmail(to: string, { from, headline, action, url, end, ...input }: { from: Person; headline: string; message: string | null; action: string; url: string; end: string }) {
  const message = input.message && unlinked(input.message)
  const name = oneLine(from.name)
  await env.EMAIL.send({
    from: { email: env.EMAIL_FROM, name: siteConfig.name },
    replyTo: from.email,
    to,
    subject: headline,
    text: [`${headline} on ${siteConfig.name}.`, ...(message ? [`${name} wrote:\n${message}`] : []), `${action}: ${url}`, end].join('\n\n'),
    html: [
      `<p>${escapeHtml(headline)} on ${siteConfig.name}.</p>`,
      message ? `<p>${escapeHtml(name)} wrote:</p>${quote(message)}` : '',
      button(url, action),
      `<p style="color:#71717a;font-size:13px">${escapeHtml(end)}</p>`,
    ].join(''),
  })
}

/** For someone outside the team: a link to watch a video. `asked` is set when they asked for it. */
export async function sendVideoInviteEmail(to: string, input: { title: string; sender: Person; message: string | null; url: string; onlyInvited: boolean; asked: boolean }) {
  const { url, onlyInvited, sender, message, asked } = input
  const name = oneLine(sender.name)
  const title = oneLine(input.title)
  const end = [
    `Sent by ${name === oneLine(sender.email) ? '' : `${name}, `}${sender.email}.`,
    ...(onlyInvited ? [`The link works for ${to}. ${FEATURE_FLAGS.signUp ? "We'll email you a code to check that it's you." : 'You need an account with that address.'}`] : []),
    `If you don't know ${name}, you can ignore this email.`,
  ].join(' ')
  await sendVideoEmail(to, { from: sender, headline: asked ? `${name} gave you access to “${title}”` : `${name} shared “${title}” with you`, message, action: 'Watch the video', url, end })
}

/** What someone wrote, as an email shows it: the page has the rest. */
const excerpt = (value: string) => unlinked(/^.{0,500}/su.exec(value)![0]) + (value.length > 500 ? '…' : '')
const MAX_SHOWN = 10

/** For a guest: what the team answered in the threads they wrote in. `toYou` is what they wrote there last. No email address of the team's is in it, because the page shows none. */
export async function sendRepliesEmail(to: string, input: { title: string; replies: { name: string; body: string; toYou: string }[]; action: string; url: string; mayAnswer: boolean; stopUrl: string }) {
  const { replies, action, url, mayAnswer, stopUrl } = input
  const title = oneLine(input.title)
  const headline = replies.length === 1 ? `New reply from ${oneLine(replies[0].name)} on “${title}”` : `${replies.length} new replies on “${title}”`
  const shown = replies.slice(0, MAX_SHOWN).map((reply) => ({ name: oneLine(reply.name), body: excerpt(reply.body), toYou: excerpt(reply.toYou) }))
  const more = replies.length > shown.length ? [`And ${replies.length - shown.length} more.`] : []
  const why = `You get this because you commented on this video. ${mayAnswer ? 'To answer, open the video. ' : ''}Nobody reads replies to this email.`
  await env.EMAIL.send({
    from: { email: env.EMAIL_FROM, name: siteConfig.name },
    to,
    subject: headline,
    text: [`${headline}.`, ...shown.map(({ name, body, toYou }) => `You wrote:\n${toYou}\n\n${name} replied:\n${body}`), ...more, `${action}: ${url}`, why, `Stop these emails: ${stopUrl}`].join('\n\n'),
    html: [
      `<p>${escapeHtml(headline)}.</p>`,
      ...shown.map(({ name, body, toYou }) => `<p>You wrote:</p>${quote(toYou)}<p>${escapeHtml(name)} replied:</p><p style="white-space:pre-wrap">${escapeHtml(body)}</p>`),
      ...more.map((line) => `<p>${line}</p>`),
      button(url, action),
      `<p style="color:#71717a;font-size:13px">${why}</p>`,
      `<p style="color:#71717a;font-size:13px"><a href="${escapeHtml(stopUrl)}">Stop these emails</a></p>`,
    ].join(''),
  })
}

/** For someone in the team: what happened there. What people typed is shown as their words, and is never a link. */
export async function sendNotificationEmail(to: string, { entries, action, url, team, settingsUrl, ...told }: Omit<Told, 'path' | 'settingsPath'> & { url: string; team: string; settingsUrl: string }) {
  const headline = oneLine(told.headline)
  const small = [...(told.note ? [oneLine(told.note)] : []), `You get this because you're in ${oneLine(team)}.`]
  const shown = entries.slice(0, MAX_SHOWN).map(({ who, address, where, words }) => ({ who: `${oneLine(who)}${address ? ` (${address})` : ''}${where ? `, ${where}` : ''}`, words: words && excerpt(words) }))
  const more = entries.length > shown.length ? [`And ${entries.length - shown.length} more.`] : []
  // Answers go to the one person it is about, if we have their address.
  const [{ address }, ...others] = entries
  await env.EMAIL.send({
    from: { email: env.EMAIL_FROM, name: siteConfig.name },
    replyTo: others.length === 0 ? address : undefined,
    to,
    subject: headline,
    text: [`${headline}.`, ...shown.map(({ who, words }) => (words ? `${who}:\n${words}` : who)), ...more, `${action}: ${url}`, ...small, `Choose your emails: ${settingsUrl}`].join('\n\n'),
    html: [
      `<p>${escapeHtml(headline)}.</p>`,
      ...shown.map(({ who, words }) => `<p>${escapeHtml(who)}${words ? `:</p>${quote(words)}` : '</p>'}`),
      ...more.map((line) => `<p>${line}</p>`),
      button(url, action),
      ...small.map((line) => `<p style="color:#71717a;font-size:13px">${escapeHtml(line)}</p>`),
      `<p style="color:#71717a;font-size:13px"><a href="${escapeHtml(settingsUrl)}">Choose your emails</a></p>`,
    ].join(''),
  })
}
