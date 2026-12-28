import { createFileRoute } from '@tanstack/react-router'
import { listBrandAssets, listBrandAssetsInput, searchBrandAssets, searchBrandAssetsInput, uploadBrandAsset, uploadBrandAssetInput } from '#/server/library/assets'
import { isSameOrigin, verifiedUser } from '#/server/session'

const STATUS = { not_found: 404, unsupported_type: 415, empty_file: 400, too_large: 413 } as const

/** A positive whole number from a form field, or undefined when it is missing or not one (the operation then stores none). */
const dimension = (value: FormDataEntryValue | null) => (typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : undefined)

// The brand's media library for the signed-in owner: GET lists it (`kind`, `sort`, `used`, `cursor`, `limit`), or with `q` searches it
// by meaning (`q`, `kind`, `used`, `limit`), and POST adds a picture
// as multipart/form-data with `file` and, optionally, its `width` and `height`.
export const Route = createFileRoute('/api/brands/$brandId/assets')({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await verifiedUser()
        if (!user) return Response.json({ error: 'not_found' }, { status: 401 })
        const url = new URL(request.url)
        const limit = url.searchParams.get('limit')
        const q = url.searchParams.get('q')
        if (q !== null) {
          const search = searchBrandAssetsInput.safeParse({ brandId: params.brandId, query: q, kind: url.searchParams.get('kind') ?? undefined, used: url.searchParams.get('used') ?? undefined, limit: limit === null ? undefined : Number(limit) })
          if (!search.success) return Response.json({ error: 'bad_request' }, { status: 400 })
          const found = await searchBrandAssets({ userId: user.id }, search.data)
          return found.ok ? Response.json(found) : Response.json({ error: found.error }, { status: STATUS[found.error] })
        }
        const input = listBrandAssetsInput.safeParse({
          brandId: params.brandId,
          kind: url.searchParams.get('kind') ?? undefined,
          cursor: url.searchParams.get('cursor') ?? undefined,
          sort: url.searchParams.get('sort') ?? undefined,
          used: url.searchParams.get('used') ?? undefined,
          limit: limit === null ? undefined : Number(limit),
        })
        if (!input.success) return Response.json({ error: 'bad_request' }, { status: 400 })
        const result = await listBrandAssets({ userId: user.id }, input.data)
        return result.ok ? Response.json(result) : Response.json({ error: result.error }, { status: STATUS[result.error] })
      },
      POST: async ({ request, params }) => {
        if (!isSameOrigin(request)) return new Response('Forbidden', { status: 403 })
        const user = await verifiedUser({ fresh: true })
        if (!user) return Response.json({ error: 'not_found' }, { status: 401 })
        const form = await request.formData().catch(() => null)
        const file = form?.get('file')
        if (!form || !(file instanceof File)) return Response.json({ error: 'bad_request' }, { status: 400 })
        const input = uploadBrandAssetInput.safeParse({
          brandId: params.brandId,
          fileName: file.name,
          contentType: file.type,
          bytes: new Uint8Array(await file.arrayBuffer()),
          width: dimension(form.get('width')),
          height: dimension(form.get('height')),
        })
        if (!input.success) return Response.json({ error: 'bad_request' }, { status: 400 })
        const result = await uploadBrandAsset({ userId: user.id }, input.data)
        return result.ok ? Response.json(result, { status: 201 }) : Response.json({ error: result.error }, { status: STATUS[result.error] })
      },
    },
  },
})
