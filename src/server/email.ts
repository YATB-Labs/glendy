import { env } from 'cloudflare:workers'
import { CALL_PLAN_UNIT_CENTS, CALLS_PER_PLAN_UNIT, formatCalls } from '#/lib/billing'
import { siteConfig } from '#/lib/site'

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

export async function sendFreeWeeklyLimitEmail(
  to: string,
  input: { brandName: string; limit: number; resetsAt: string; upgradeUrl: string; billingUrl: string },
) {
  const { brandName, limit, resetsAt, upgradeUrl, billingUrl } = input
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
  const subject = `Your ${siteConfig.name} agent hit its free weekly limit`
  const text = [
    `Your agent just used all ${formatCalls(limit)} free ${siteConfig.name} MCP calls for the week. Busy week!`,
    '',
    `Free calls reset ${resetDate} at 00:00 UTC. If you'd like to keep rolling right away, you can upgrade ${brandName} (${price} for ${unit} MCP calls/mo): ${upgradeUrl}`,
    '',
    `Or view your billing page anytime: ${billingUrl}`,
  ].join('\n')
  const html = [
    `<p>Your agent just used all ${formatCalls(limit)} free ${siteConfig.name} MCP calls for the week. Busy week!</p>`,
    `<p>Free calls reset ${resetDate} at 00:00 UTC. If you'd like to keep rolling right away, you can upgrade ${safeName} (${price} for ${unit} MCP calls/mo).</p>`,
    `<p><a href="${safeUpgrade}" style="display:inline-block;background:#3b74eb;color:#ffffff;text-decoration:none;font-weight:600;padding:10px 18px;border-radius:9999px">Upgrade ${safeName}</a></p>`,
    `<p style="color:#71717a;font-size:13px">Or manage your plan anytime on <a href="${safeBilling}">your billing page</a>.</p>`,
  ].join('')
  await env.EMAIL.send({
    from: { email: env.EMAIL_FROM, name: siteConfig.name },
    to,
    subject,
    text,
    html,
  })
}
