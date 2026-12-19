// Server function for refreshing posts: a thin adapter over refresh.ts.
import { createServerFn } from '@tanstack/react-start'
import { requireVerifiedUser } from '#/server/session'
import { syncPosts, syncPostsInput } from './refresh'

export const refreshPosts = createServerFn({ method: 'POST' })
  .validator(syncPostsInput)
  .handler(async ({ data }) => {
    const user = await requireVerifiedUser()
    const result = await syncPosts({ userId: user.id }, data)
    if (!result.ok) throw new Error('No brand')
    return result
  })
