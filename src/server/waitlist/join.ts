import { z } from 'zod'
import { WAITLIST_SOURCES } from '#/lib/waitlist'
import { db } from '#/server/db/client'
import { waitlist } from '#/server/db/schema'
import { sendWaitlistEmail } from '#/server/email'

export const joinWaitlistInput = z.object({
  email: z.string().trim().toLowerCase().email().max(254),
  source: z.enum(WAITLIST_SOURCES),
})

/**
 * Puts an address on the waitlist and emails it a confirmation, once. Joining again changes nothing and sends
 * nothing, and the result is the same either way, so it never tells anyone whether an address is already on the list.
 */
export async function joinWaitlist(input: z.infer<typeof joinWaitlistInput>) {
  const added = await db
    .insert(waitlist)
    .values({ id: crypto.randomUUID(), email: input.email, source: input.source })
    .onConflictDoNothing({ target: waitlist.email })
    .returning({ id: waitlist.id })
  // The row is what matters: a failed email still leaves them on the list.
  if (added.length) await sendWaitlistEmail(input.email).catch((e) => console.error('waitlist email failed', e))
  return { ok: true as const }
}
