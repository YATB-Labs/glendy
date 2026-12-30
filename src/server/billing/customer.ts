// The Stripe customer of a brand: what its plan, wallet top-ups, invoices and saved card hang on. One per brand, because
// Stripe's Customer Portal shows everything a customer has, and every owner and admin of the brand may open it.
import { eq } from 'drizzle-orm'
import { db } from '#/server/db/client'
import { billingCustomer, brand, brandBillingCustomer, user } from '#/server/db/schema'
import { createCustomer } from './stripe'

const savedCustomer = async (brandId: string) =>
  (await db.select({ id: brandBillingCustomer.stripeCustomerId }).from(brandBillingCustomer).where(eq(brandBillingCustomer.brandId, brandId)).get())?.id

/** The brand's customer, made on first use with the email of who pays first. They can change it in the portal. */
export async function stripeCustomer(brandId: string, userId: string): Promise<string> {
  const saved = await savedCustomer(brandId)
  if (saved) return saved
  const [person, named] = await Promise.all([
    db.select({ email: user.email }).from(user).where(eq(user.id, userId)).get(),
    db.select({ name: brand.name }).from(brand).where(eq(brand.id, brandId)).get(),
  ])
  if (!person || !named) throw new Error(`user ${userId} or brand ${brandId} vanished`)
  const { id } = await createCustomer(brandId, person.email, named.name)
  await db.insert(brandBillingCustomer).values({ brandId, stripeCustomerId: id }).onConflictDoNothing()
  // Two people can start at once: both use the customer that was saved.
  return (await savedCustomer(brandId)) ?? id
}

/** Whether someone may see everything a customer has. A brand's own customer holds only that brand's billing, so its
 *  managers may. One from before customers were per brand can hold several brands' cards and plans: only its person may, and no
 *  API key of theirs, which is for one brand. */
export async function mayOpenCustomer(actor: { userId: string; via?: string }, brandId: string, stripeCustomerId: string): Promise<boolean> {
  if ((await savedCustomer(brandId)) === stripeCustomerId) return true
  if (actor.via === 'api') return false
  const own = await db.select({ id: billingCustomer.stripeCustomerId }).from(billingCustomer).where(eq(billingCustomer.userId, actor.userId)).get()
  return own?.id === stripeCustomerId
}
