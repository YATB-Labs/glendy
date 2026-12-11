import { createFileRoute } from '@tanstack/react-router'
import { listPosts, listPostsInput } from '#/server/publish/posts'
import { verifiedUser } from '#/server/session'

// The brand's posts made through glendy, newest first, for the signed-in owner. Filters: `from` and `to` (ISO times),
// `account`, `status` and `source` (each repeatable, any of), `cursor` (the last page's nextCursor) and `limit`.
export const Route = createFileRoute('/api/brands/$brandId/publish-posts')({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const user = await verifiedUser()
        if (!user) return Response.json({ error: 'not_found' }, { status: 401 })
        const query = new URL(request.url).searchParams
        const limit = query.get('limit')
        const input = listPostsInput.safeParse({
          brandId: params.brandId,
          from: query.get('from') ?? undefined,
          to: query.get('to') ?? undefined,
          accounts: query.getAll('account'),
          statuses: query.getAll('status'),
          sources: query.getAll('source'),
          cursor: query.get('cursor') ?? undefined,
          limit: limit === null ? undefined : Number(limit),
        })
        if (!input.success) return Response.json({ error: 'bad_request' }, { status: 400 })
        const result = await listPosts({ userId: user.id }, input.data)
        return result.ok ? Response.json(result) : Response.json({ error: result.error }, { status: 404 })
      },
    },
  },
})
