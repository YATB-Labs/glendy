import { createFileRoute } from '@tanstack/react-router'
import { getPost } from '#/server/publish/posts'
import { verifiedUser } from '#/server/session'

// One post made through glendy, with its files and what each account posted, for the signed-in owner.
export const Route = createFileRoute('/api/publish-posts/$postId')({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const user = await verifiedUser()
        if (!user) return Response.json({ error: 'not_found' }, { status: 401 })
        const result = await getPost({ userId: user.id }, { postId: params.postId })
        return result.ok ? Response.json(result) : Response.json({ error: result.error }, { status: 404 })
      },
    },
  },
})
