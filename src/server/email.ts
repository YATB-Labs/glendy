import { env } from 'cloudflare:workers'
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

/** The confirmation an address gets once, when it joins the waitlist. */
export async function sendWaitlistEmail(to: string) {
  const { name } = siteConfig
  const lines = [
    `Thanks for joining the ${name} waitlist. You're on the list.`,
    `${name} turns every video you post into a carousel: same idea, a second post, a whole new crowd. We'll email you as soon as it's your turn.`,
    'Thomas (YourAverageTechBro)',
  ]
  await env.EMAIL.send({
    from: { email: env.EMAIL_FROM, name },
    to,
    subject: `You're on the ${name} waitlist`,
    text: lines.join('\n\n'),
    html: lines.map((l) => `<p>${l}</p>`).join(''),
  })
}
