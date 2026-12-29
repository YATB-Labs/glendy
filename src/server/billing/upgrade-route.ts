// Thin HTTP adapter for `/billing/upgrade`: creates a fresh Stripe Checkout Session on click for a signed-in brand
// owner, routes signed-out visitors through `/login?next=...`, and falls back to `/billing` when Checkout cannot start.
import { verifiedUserFromHeaders } from '#/server/session'
import { resolveUpgradeDestination } from './call-plan'
import { billingEnabled } from './flags'

const redirectNoStore = (location: string) =>
  new Response(null, {
    status: 302,
    headers: { location, 'cache-control': 'no-store' },
  })

export async function handleUpgradeRequest(request: Request): Promise<Response> {
  if (!billingEnabled()) return new Response('Not Found', { status: 404 })
  const url = new URL(request.url)
  const rawBrand = url.searchParams.get('brand')?.trim() || undefined
  const user = await verifiedUserFromHeaders(request.headers, { fresh: true })
  if (!user) {
    const nextPath = rawBrand ? `/billing/upgrade?brand=${encodeURIComponent(rawBrand)}` : '/billing/upgrade'
    return redirectNoStore(`/login?next=${encodeURIComponent(nextPath)}`)
  }
  const dest = await resolveUpgradeDestination({ userId: user.id }, { brandId: rawBrand })
  switch (dest.kind) {
    case 'billing_off':
      return new Response('Not Found', { status: 404 })
    case 'checkout':
      return redirectNoStore(dest.url)
    case 'billing_page':
      return redirectNoStore(dest.brandId ? `/billing?brand=${encodeURIComponent(dest.brandId)}` : '/billing')
    default: {
      const _exhaustive: never = dest
      return _exhaustive
    }
  }
}
