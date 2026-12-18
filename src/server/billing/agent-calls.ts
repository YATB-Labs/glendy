// Brand-scoped prepaid external agent call balances, append-only ledger, and one-time starter grants.
// Balance mutations happen exclusively through agent_call_ledger inserts + SQLite triggers (0066_agent_calls.sql),
// guaranteeing atomic non-negative decrements and idempotent credits.
// Self-hosted builds (BILLING_ENABLED=false) bypass metering and write zero rows.
import { and, asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm'
import { z } from 'zod'
import { STARTER_GRANT_CALLS, type TopupStatus } from '#/lib/billing'
import { db } from '#/server/db/client'
import { agentCallBalance, agentCallLedger, agentCallPurchase, billingCustomer, brand, user } from '#/server/db/schema'
import { agentCallsEnabled } from './flags'
import type { SavedCard } from './wallet'

export type AgentCallsActor = { userId: string }

export const starterGrantKey = (userId: string) => `starter_grant:${userId}`

function isErrorCode(error: unknown, code: string): boolean {
  const err = error as { message?: string; cause?: unknown } | null
  const text = `${String(err?.message ?? error ?? '')} ${String(err?.cause ?? '')}`
  return text.includes(code)
}

/** Deterministic oldest brand owned by `userId`. */
async function oldestOwnedBrand(userId: string) {
  return db
    .select({ id: brand.id, name: brand.name })
    .from(brand)
    .where(eq(brand.ownerUserId, userId))
    .orderBy(asc(brand.createdAt), asc(brand.id))
    .limit(1)
    .get()
}

/**
 * Grants the one-time 1,000 free external agent calls to `userId`'s first created brand.
 * Claimed once per user (tracked on `user.starter_grant_claimed_at` / `starter_grant_brand_id` and enforced
 * by `agent_call_ledger.idempotency_key = 'starter_grant:<userId>'`). Deleting or recreating brands never
 * mints another starter grant, and additional brands created by the same user start at 0.
 * No-op while prepaid external agent calls billing is off.
 */
export async function ensureStarterGrant(
  userId: string,
  now = new Date(),
): Promise<{ granted: boolean; brandId: string | null }> {
  if (!agentCallsEnabled()) return { granted: false, brandId: null }

  const person = await db
    .select({ claimedAt: user.starterGrantClaimedAt, claimedBrandId: user.starterGrantBrandId })
    .from(user)
    .where(eq(user.id, userId))
    .get()
  if (!person) return { granted: false, brandId: null }
  if (person.claimedAt) return { granted: false, brandId: person.claimedBrandId }

  const target = await oldestOwnedBrand(userId)
  if (!target) return { granted: false, brandId: null }

  const key = starterGrantKey(userId)
  const existingLedger = await db
    .select({ id: agentCallLedger.id, brandId: agentCallLedger.brandId })
    .from(agentCallLedger)
    .where(eq(agentCallLedger.idempotencyKey, key))
    .get()
  if (existingLedger) {
    await db
      .update(user)
      .set({ starterGrantClaimedAt: now, starterGrantBrandId: existingLedger.brandId, updatedAt: now })
      .where(and(eq(user.id, userId), isNull(user.starterGrantClaimedAt)))
    return { granted: false, brandId: existingLedger.brandId }
  }

  // Atomically initialize the brand's balance row, append the idempotent +1,000 starter ledger entry,
  // and record the claim on the user row. The AFTER INSERT trigger updates agent_call_balance only when inserted.
  const ledgerId = crypto.randomUUID()
  const [, inserted] = await db.batch([
    db.insert(agentCallBalance).values({ brandId: target.id, calls: 0, updatedAt: now }).onConflictDoNothing(),
    db
      .insert(agentCallLedger)
      .values({
        id: ledgerId,
        brandId: target.id,
        userId,
        kind: 'starter_grant',
        calls: STARTER_GRANT_CALLS,
        idempotencyKey: key,
        createdAt: now,
      })
      .onConflictDoNothing({ target: agentCallLedger.idempotencyKey })
      .returning({ id: agentCallLedger.id }),
    db
      .update(user)
      .set({ starterGrantClaimedAt: now, starterGrantBrandId: target.id, updatedAt: now })
      .where(and(eq(user.id, userId), isNull(user.starterGrantClaimedAt))),
  ])

  return { granted: inserted.length > 0, brandId: target.id }
}

/** Current prepaid external agent call balance for a brand (0 if no row yet). */
export async function getBrandCallBalance(brandId: string): Promise<number> {
  const row = await db.select({ calls: agentCallBalance.calls }).from(agentCallBalance).where(eq(agentCallBalance.brandId, brandId)).get()
  return Number(row?.calls ?? 0)
}

export type CreditBrandCallsInput = {
  brandId: string
  userId?: string | null
  kind: 'purchase' | 'adjustment'
  calls: number
  idempotencyKey: string
  referenceId?: string | null
  createdAt?: Date
}

/**
 * Appends an idempotent positive credit to `agent_call_ledger` and updates `agent_call_balance` via trigger.
 * If the brand has already been deleted, still records the immutable ledger row without failing FK on balance.
 */
export async function creditBrandAgentCalls(
  input: CreditBrandCallsInput,
): Promise<{ ok: true; applied: boolean; balance: number; brandExists: boolean }> {
  if (!Number.isInteger(input.calls) || input.calls <= 0) {
    throw new Error('creditBrandAgentCalls requires a positive integer calls count')
  }
  const now = input.createdAt ?? new Date()
  const existingBrand = await db.select({ id: brand.id }).from(brand).where(eq(brand.id, input.brandId)).get()

  const ledgerInsert = db
    .insert(agentCallLedger)
    .values({
      id: crypto.randomUUID(),
      brandId: input.brandId,
      userId: input.userId ?? null,
      kind: input.kind,
      calls: input.calls,
      idempotencyKey: input.idempotencyKey,
      referenceId: input.referenceId ?? null,
      createdAt: now,
    })
    .onConflictDoNothing({ target: agentCallLedger.idempotencyKey })
    .returning({ id: agentCallLedger.id })

  if (!existingBrand) {
    const inserted = await ledgerInsert
    return { ok: true, applied: inserted.length > 0, balance: 0, brandExists: false }
  }

  const [, inserted] = await db.batch([
    db.insert(agentCallBalance).values({ brandId: input.brandId, calls: 0, updatedAt: now }).onConflictDoNothing(),
    ledgerInsert,
  ])
  const balance = await getBrandCallBalance(input.brandId)
  return { ok: true, applied: inserted.length > 0, balance, brandExists: true }
}

export type ConsumeBrandCallResult =
  | { ok: true; remaining: number | null }
  | { ok: false; error: 'out_of_calls'; brandId: string; remaining: 0 }

/**
 * Atomically consumes one external agent call from `brandId`.
 * Inserts a `-1` row into `agent_call_ledger`; the BEFORE INSERT guard trigger aborts with `agent_calls_empty`
 * when balance < 1, and the AFTER INSERT trigger decrements `agent_call_balance` in the same SQLite statement.
 * Lazily applies the brand owner's one-time starter grant once if unclaimed and `brandId` is their oldest brand.
 * Returns `{ ok: true, remaining: null }` with zero DB writes when prepaid billing is off.
 */
export async function consumeBrandAgentCall(
  actor: AgentCallsActor,
  input: { brandId: string; tool: string; callId?: string; now?: Date },
): Promise<ConsumeBrandCallResult> {
  if (!agentCallsEnabled()) return { ok: true, remaining: null }
  const now = input.now ?? new Date()

  const attemptDebit = async (callId: string) => {
    await db.insert(agentCallLedger).values({
      id: crypto.randomUUID(),
      brandId: input.brandId,
      userId: actor.userId,
      kind: 'call',
      calls: -1,
      idempotencyKey: `call:${callId}`,
      tool: input.tool,
      createdAt: now,
    })
  }

  const callId = input.callId ?? crypto.randomUUID()
  try {
    await attemptDebit(callId)
    return { ok: true, remaining: await getBrandCallBalance(input.brandId) }
  } catch (error) {
    if (!isErrorCode(error, 'agent_calls_empty')) throw error
  }

  // Lazy starter grant for existing brands created before billing was turned on.
  const ownerRow = await db.select({ ownerUserId: brand.ownerUserId }).from(brand).where(eq(brand.id, input.brandId)).get()
  if (ownerRow) {
    const grant = await ensureStarterGrant(ownerRow.ownerUserId, now)
    if (grant.granted && grant.brandId === input.brandId) {
      try {
        await attemptDebit(input.callId ?? crypto.randomUUID())
        return { ok: true, remaining: await getBrandCallBalance(input.brandId) }
      } catch (retryError) {
        if (!isErrorCode(retryError, 'agent_calls_empty')) throw retryError
      }
    }
  }

  return { ok: false, error: 'out_of_calls', brandId: input.brandId, remaining: 0 }
}

export type BrandCallBalanceView = {
  brandId: string
  brandName: string
  calls: number
}

/** Lists every brand the actor owns with its current external agent call balance (null when prepaid billing is off). */
export async function listBrandCallBalances(actor: AgentCallsActor): Promise<BrandCallBalanceView[] | null> {
  if (!agentCallsEnabled()) return null
  await ensureStarterGrant(actor.userId)
  const rows = await db
    .select({
      brandId: brand.id,
      brandName: brand.name,
      calls: sql<number>`coalesce(${agentCallBalance.calls}, 0)`,
    })
    .from(brand)
    .leftJoin(agentCallBalance, eq(agentCallBalance.brandId, brand.id))
    .where(eq(brand.ownerUserId, actor.userId))
    .orderBy(asc(brand.createdAt), asc(brand.id))
  return rows.map((r) => ({ brandId: r.brandId, brandName: r.brandName, calls: Number(r.calls ?? 0) }))
}

export type AgentCallPurchaseView = {
  id: string
  brandId: string
  amountCents: number
  calls: number
  status: TopupStatus
  totalCents: number | null
  taxCents: number | null
  receiptUrl: string | null
  createdAt: Date
  paidAt: Date | null
}

export type AgentCallActivityItem =
  | { kind: 'starter_grant'; id: string; calls: number; createdAt: Date }
  | { kind: 'purchase'; id: string; calls: number; amountCents: number | null; receiptUrl: string | null; createdAt: Date }
  | { kind: 'adjustment'; id: string; calls: number; createdAt: Date }
  | { kind: 'daily_usage'; day: string; calls: number; createdAt: Date }

export type BrandCallsOverview = {
  ok: true
  selectedBrandId: string
  selectedBrandName: string
  balance: number
  brands: BrandCallBalanceView[]
  card: SavedCard | null
  activity: AgentCallActivityItem[]
  pendingPurchases: AgentCallPurchaseView[]
}

export const getBrandCallsOverviewInput = z.object({
  brandId: z.string().min(1).optional(),
})

/**
 * Full brand-scoped prepaid external agent calls overview for `/billing` and headless clients.
 * Groups per-call debits by UTC day so high call volumes stay readable alongside starter grants and purchases.
 */
export async function getBrandCallsOverview(
  actor: AgentCallsActor,
  raw: z.input<typeof getBrandCallsOverviewInput> = {},
): Promise<BrandCallsOverview | { ok: false; error: 'billing_off' | 'not_found' }> {
  if (!agentCallsEnabled()) return { ok: false, error: 'billing_off' }
  const { brandId } = getBrandCallsOverviewInput.parse(raw)
  const brands = await listBrandCallBalances(actor)
  if (!brands || brands.length === 0) return { ok: false, error: 'not_found' }

  const selected = brandId ? brands.find((b) => b.brandId === brandId) : brands[0]
  if (!selected) return { ok: false, error: 'not_found' }

  const [customer, nonCallRows, dailyUsageRows, purchases] = await Promise.all([
    db.select().from(billingCustomer).where(eq(billingCustomer.userId, actor.userId)).get(),
    db
      .select({
        id: agentCallLedger.id,
        kind: agentCallLedger.kind,
        calls: agentCallLedger.calls,
        referenceId: agentCallLedger.referenceId,
        createdAt: agentCallLedger.createdAt,
      })
      .from(agentCallLedger)
      .where(and(eq(agentCallLedger.brandId, selected.brandId), inArray(agentCallLedger.kind, ['starter_grant', 'purchase', 'adjustment'])))
      .orderBy(desc(agentCallLedger.createdAt), desc(agentCallLedger.id))
      .limit(100),
    db
      .select({
        day: sql<string>`strftime('%Y-%m-%d', ${agentCallLedger.createdAt} / 1000, 'unixepoch')`,
        calls: sql<number>`sum(${agentCallLedger.calls})`,
        latestMs: sql<number>`max(${agentCallLedger.createdAt})`,
      })
      .from(agentCallLedger)
      .where(and(eq(agentCallLedger.brandId, selected.brandId), eq(agentCallLedger.kind, 'call')))
      .groupBy(sql`strftime('%Y-%m-%d', ${agentCallLedger.createdAt} / 1000, 'unixepoch')`)
      .orderBy(sql`max(${agentCallLedger.createdAt}) DESC`)
      .limit(60),
    db
      .select({
        id: agentCallPurchase.id,
        brandId: agentCallPurchase.brandId,
        userId: agentCallPurchase.userId,
        amountCents: agentCallPurchase.amountCents,
        calls: agentCallPurchase.calls,
        status: agentCallPurchase.status,
        totalCents: agentCallPurchase.totalCents,
        taxCents: agentCallPurchase.taxCents,
        receiptUrl: agentCallPurchase.receiptUrl,
        createdAt: agentCallPurchase.createdAt,
        paidAt: agentCallPurchase.paidAt,
      })
      .from(agentCallPurchase)
      .where(and(eq(agentCallPurchase.brandId, selected.brandId), inArray(agentCallPurchase.status, ['paid', 'processing', 'failed'])))
      .orderBy(desc(agentCallPurchase.createdAt))
      .limit(100),
  ])

  // Keep buyer-specific receipt links visible only to the buyer who paid.
  const purchaseById = new Map(purchases.map((p) => [p.id, p]))
  const items: AgentCallActivityItem[] = [
    ...nonCallRows.map((row): AgentCallActivityItem => {
      if (row.kind === 'starter_grant') return { kind: 'starter_grant', id: row.id, calls: row.calls, createdAt: row.createdAt }
      if (row.kind === 'purchase') {
        const p = row.referenceId ? purchaseById.get(row.referenceId) : undefined
        return {
          kind: 'purchase',
          id: row.id,
          calls: row.calls,
          amountCents: p?.amountCents ?? null,
          receiptUrl: p && p.userId === actor.userId ? p.receiptUrl : null,
          createdAt: row.createdAt,
        }
      }
      return { kind: 'adjustment', id: row.id, calls: row.calls, createdAt: row.createdAt }
    }),
    ...dailyUsageRows.map(
      (row): AgentCallActivityItem => ({
        kind: 'daily_usage',
        day: row.day,
        calls: Number(row.calls),
        createdAt: new Date(Number(row.latestMs)),
      }),
    ),
  ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())

  const pendingPurchases: AgentCallPurchaseView[] = purchases
    .filter((p) => p.userId === actor.userId && (p.status === 'processing' || p.status === 'failed'))
    .map(({ userId: _u, ...rest }) => rest)

  const card: SavedCard | null =
    customer?.cardBrand && customer.cardLast4 && customer.cardExpMonth && customer.cardExpYear
      ? { brand: customer.cardBrand, last4: customer.cardLast4, expMonth: customer.cardExpMonth, expYear: customer.cardExpYear }
      : null

  return {
    ok: true,
    selectedBrandId: selected.brandId,
    selectedBrandName: selected.brandName,
    balance: selected.calls,
    brands,
    card,
    activity: items,
    pendingPurchases,
  }
}
