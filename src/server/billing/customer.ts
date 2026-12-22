// The Stripe customer behind a user's monthly call plans.
import { eq } from 'drizzle-orm'
import { db } from '#/server/db/client'
import { billingCustomer, user } from '#/server/db/schema'
import { createCustomer } from './stripe'

export async function stripeCustomer(userId: string): Promise<string> {
  const saved = await db.select({ id: billingCustomer.stripeCustomerId }).from(billingCustomer).where(eq(billingCustomer.userId, userId)).get()
  if (saved) return saved.id
  const person = await db.select({ email: user.email, name: user.name }).from(user).where(eq(user.id, userId)).get()
  if (!person) throw new Error(`user ${userId} vanished`)
  const { id } = await createCustomer(userId, person.email, person.name)
  await db.insert(billingCustomer).values({ userId, stripeCustomerId: id }).onConflictDoNothing()
  return id
}
