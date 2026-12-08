import { createFileRoute } from '@tanstack/react-router'
import { brandAssetInput, deleteBrandAsset, renameBrandAsset, renameBrandAssetInput } from '#/server/library/assets'
import { verifiedUser } from '#/server/session'

// One library asset for the signed-in owner: PATCH renames it with JSON `{ "name": "..." }`, DELETE deletes it for good.
export const Route = createFileRoute('/api/brands/$brandId/assets/$assetId')({
  server: {
    handlers: {
      PATCH: async ({ request, params }) => {
        const site = request.headers.get('sec-fetch-site')
        if (site && site !== 'same-origin') return new Response('Forbidden', { status: 403 })
        const user = await verifiedUser({ fresh: true })
        if (!user) return Response.json({ error: 'not_found' }, { status: 401 })
        const body = (await request.json().catch(() => null)) as { name?: unknown } | null
        const input = renameBrandAssetInput.safeParse({ ...params, name: body?.name })
        if (!input.success) return Response.json({ error: 'bad_request' }, { status: 400 })
        const result = await renameBrandAsset({ userId: user.id }, input.data)
        return result.ok ? Response.json(result) : Response.json({ error: result.error }, { status: 404 })
      },
      DELETE: async ({ request, params }) => {
        const site = request.headers.get('sec-fetch-site')
        if (site && site !== 'same-origin') return new Response('Forbidden', { status: 403 })
        const user = await verifiedUser({ fresh: true })
        if (!user) return Response.json({ error: 'not_found' }, { status: 401 })
        const input = brandAssetInput.safeParse(params)
        if (!input.success) return Response.json({ error: 'bad_request' }, { status: 400 })
        const result = await deleteBrandAsset({ userId: user.id }, input.data)
        return result.ok ? Response.json(result) : Response.json({ error: result.error }, { status: 404 })
      },
    },
  },
})
