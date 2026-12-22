import { env } from 'cloudflare:workers'
import { CALL_PLAN_UNIT_CENTS, formatCalls } from '#/lib/billing'
import { landingCopy, siteConfig } from '#/lib/site'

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

const WAITLIST_SENDER = landingCopy.waitlist.sender

/** The confirmation an address gets once, when it joins the waitlist. */
export async function sendWaitlistEmail(to: string) {
  const { name } = siteConfig
  const lines = [
    'Hey there!',
    `Thanks so much for joining the waitlist for ${name} — I can't wait for you to try it out.`,
    "I'll send an email out once it's ready to test out, so make sure that we don't end up in your spam inbox.",
    WAITLIST_SENDER,
  ]
  await env.EMAIL.send({
    // An address someone reads, so a reply reaches them.
    from: { email: env.WAITLIST_EMAIL_FROM || env.EMAIL_FROM, name: WAITLIST_SENDER },
    to,
    subject: `You're on the ${name} waitlist`,
    text: lines.join('\n\n'),
    html: lines.map((l) => `<p>${l}</p>`).join(''),
  })
}

export async function sendCallLimitEmail(to: string, input: { brandName: string; limit: number; billingUrl: string }) {
  const { brandName, limit, billingUrl } = input
  const safeName = brandName.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)
  const spent = `used all ${formatCalls(limit)} monthly MCP calls, so MCP calls are paused`
  const options = `add a unit (+$${CALL_PLAN_UNIT_CENTS / 100}/mo per 1,000,000 calls)`
  await env.EMAIL.send({
    from: { email: env.EMAIL_FROM, name: siteConfig.name },
    to,
    subject: `${brandName} reached its monthly MCP call limit`,
    text: `${brandName} ${spent}. To keep going, ${options}: ${billingUrl}`,
    html: `<p>${safeName} ${spent}.</p><p>To keep going, ${options} on <a href="${billingUrl}">your billing page</a>.</p>`,
  })
}
