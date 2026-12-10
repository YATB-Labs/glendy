import { createFileRoute } from '@tanstack/react-router'
import { MAX_IMAGE_BYTES, type StyleError } from '#/lib/styles'
import { streamObject } from '#/server/r2-response'
import { verifiedUser } from '#/server/session'
import { isStarterAssetKey, starterAssetPath } from '#/server/styles/starters'
import { addStyleImage, addStyleImageInput, styleImageKey } from '#/server/styles/styles'

const STATUS: Record<StyleError, number> = {
  not_found: 404,
  too_many_styles: 409,
  too_long: 400,
  unsupported_type: 415,
  too_large: 413,
  too_many_images: 409,
  invalid_order: 400,
  unsupported_url: 400,
  too_many_carousels: 409,
  not_draft: 409,
  bad_slides: 400,
}
const refuse = (error: StyleError) => Response.json({ error }, { status: STATUS[error] })

/** The x-file-name header, which the browser URI-encodes because headers carry only ASCII. */
function fileName(header: string | null) {
  try {
    return decodeURIComponent(header ?? '')
  } catch {
    return ''
  }
}

export const Route = createFileRoute('/api/styles/$styleId/images/$imageId')({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await verifiedUser()
        const image = user ? await styleImageKey({ userId: user.id }, params) : null
        if (image?.ok && isStarterAssetKey(image.key)) {
          return Response.redirect(new URL(starterAssetPath(image.key), request.url), 302)
        }
        return streamObject(image, { 'cache-control': 'private, max-age=31536000, immutable' })
      },
      POST: async ({ request, params }) => {
        const site = request.headers.get('sec-fetch-site')
        if (site && site !== 'same-origin') return new Response('Forbidden', { status: 403 })
        const user = await verifiedUser({ fresh: true })
        if (!user) return Response.json({ error: 'not_found' }, { status: 401 })
        if (Number(request.headers.get('content-length') ?? Infinity) > MAX_IMAGE_BYTES) return refuse('too_large')
        const input = addStyleImageInput.safeParse({
          ...params,
          fileName: fileName(request.headers.get('x-file-name')),
          contentType: request.headers.get('content-type') ?? '',
          bytes: new Uint8Array(await request.arrayBuffer()),
        })
        if (!input.success) return Response.json({ error: 'bad_request' }, { status: 400 })
        const result = await addStyleImage({ userId: user.id }, input.data)
        return result.ok ? Response.json(result, { status: result.created ? 201 : 200 }) : refuse(result.error)
      },
    },
  },
})
