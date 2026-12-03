/** The landing page forms an address can join the waitlist from. */
export const WAITLIST_SOURCES = ['hero', 'closing'] as const
export type WaitlistSource = (typeof WAITLIST_SOURCES)[number]

/** Why joining failed. The landing page maps each code to copy in `landingCopy.waitlist`. */
export type WaitlistError = 'rate_limited' | 'captcha_failed'
