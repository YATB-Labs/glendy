import { env } from 'cloudflare:workers'
import { createServerFn } from '@tanstack/react-start'
import { getRequestHeaders } from '@tanstack/react-start/server'
import { z } from 'zod'
import type { WaitlistError } from '#/lib/waitlist'
import { turnstilePassed } from '#/server/turnstile'
import { joinWaitlist, joinWaitlistInput } from './join'

const fail = (error: WaitlistError) => ({ ok: false as const, error })

/** The landing page's waitlist form. Public: no session, so a per-IP limit and Turnstile stand in front of it. */
export const joinWaitlistFn = createServerFn({ method: 'POST' })
  .validator(joinWaitlistInput.extend({ token: z.string().min(1).max(2048) }))
  .handler(async ({ data }) => {
    const ip = getRequestHeaders().get('cf-connecting-ip')
    // It sends email, so it shares the sign-in code limit (5 a minute), on its own key.
    const { success } = await env.OTP_LIMITER.limit({ key: `${ip ?? 'unknown'}:waitlist` })
    if (!success) return fail('rate_limited')
    if (!(await turnstilePassed(data.token, ip))) return fail('captcha_failed')
    return joinWaitlist({ email: data.email, source: data.source })
  })
