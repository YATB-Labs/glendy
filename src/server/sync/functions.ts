// Server function for refreshing posts: a thin adapter over refresh.ts.
import { createServerFn } from '@tanstack/react-start'
import { ExpectedError } from '#/server/expected-error'
import { requireVerifiedUser } from '#/server/session'
import { listPostSyncs, listPostSyncsInput, syncPosts, syncPostsInput } from './refresh'

export const refreshPosts = createServerFn({ method: 'POST' })
  .validator(syncPostsInput)
  .handler(async ({ data }) => {
    const user = await requireVerifiedUser()
    const result = await syncPosts({ userId: user.id }, data)
    if (!result.ok) throw new ExpectedError('No brand')
    return result
  })

export const pollPostSyncs = createServerFn({ method: 'GET' })
  .validator(listPostSyncsInput)
  .handler(async ({ data }) => listPostSyncs({ userId: (await requireVerifiedUser()).id }, data))
