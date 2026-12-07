import { createFileRoute } from '@tanstack/react-router'
import { MAX_IMAGE_BYTES } from '#/lib/styles'
import { streamObject } from '#/server/r2-response'
import { boardPhotoKey, uploadPhoto, uploadPhotoInput } from '#/server/carousel/photos'
import { verifiedUser } from '#/server/session'

const STATUS = { not_found: 404, unsupported_type: 415, too_large: 413 } as const
const refuse = (error: keyof typeof STATUS) => Response.json({ ok: false, error }, { status: STATUS[error] })

// A slide photo of the signed-in owner's board. GET streams it from R2: a photo never changes after it is saved, so it
// caches for a year. POST uploads one, with the file as the body and its type as the content-type.
export const Route = createFileRoute('/api/boards/$boardId/photos/$photoId')({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const user = await verifiedUser()
        const photo = user ? await boardPhotoKey({ userId: user.id }, params) : null
        return streamObject(photo, { 'cache-control': 'private, max-age=31536000, immutable' })
      },
      POST: async ({ request, params }) => {
        const site = request.headers.get('sec-fetch-site')
        if (site && site !== 'same-origin') return new Response('Forbidden', { status: 403 })
        const user = await verifiedUser({ fresh: true })
        if (!user) return Response.json({ ok: false, error: 'not_found' }, { status: 401 })
        if (Number(request.headers.get('content-length') ?? Infinity) > MAX_IMAGE_BYTES) return refuse('too_large')
        const input = uploadPhotoInput.safeParse({
          ...params,
          contentType: request.headers.get('content-type') ?? '',
          bytes: new Uint8Array(await request.arrayBuffer()),
        })
        if (!input.success) return Response.json({ ok: false, error: 'bad_request' }, { status: 400 })
        const result = await uploadPhoto({ userId: user.id }, input.data)
        return result.ok ? Response.json(result, { status: result.created ? 201 : 200 }) : refuse(result.error)
      },
    },
  },
})
