import { createServerFn } from '@tanstack/react-start'
import { requireVerifiedUser, verifiedUser } from '#/server/session'
import { getWhatsNew, listChangelogPage, listReleases, listReleasesInput, markWhatsNewSeen, markWhatsNewSeenInput, whatsNewInput } from './changelog'

const actor = async () => ({ userId: (await requireVerifiedUser()).id })

/** Published entries only. Drafts never go through this function. */
export const fetchReleases = createServerFn({ method: 'GET' })
  .validator(listReleasesInput)
  .handler(({ data }) => listReleases(data))

export const fetchChangelogPage = createServerFn({ method: 'GET' })
  .validator(listReleasesInput)
  .handler(async ({ data }) => {
    const user = await verifiedUser()
    return listChangelogPage(user ? { email: user.email } : null, data)
  })

export const fetchWhatsNew = createServerFn({ method: 'GET' })
  .validator(whatsNewInput)
  .handler(async ({ data }) => getWhatsNew(await actor(), data))

export const markWhatsNewRead = createServerFn({ method: 'POST' })
  .validator(markWhatsNewSeenInput)
  .handler(async ({ data }) => markWhatsNewSeen(await actor(), data))
