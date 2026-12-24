import { createServerFn } from '@tanstack/react-start'
import { requireVerifiedUser } from '#/server/session'
import { getWhatsNew, listReleases, listReleasesInput, markWhatsNewSeen, markWhatsNewSeenInput, whatsNewInput } from './changelog'

const actor = async () => ({ userId: (await requireVerifiedUser()).id })

export const fetchReleases = createServerFn({ method: 'GET' })
  .validator(listReleasesInput)
  .handler(({ data }) => listReleases(data))

export const fetchWhatsNew = createServerFn({ method: 'GET' })
  .validator(whatsNewInput)
  .handler(async ({ data }) => getWhatsNew(await actor(), data))

export const markWhatsNewRead = createServerFn({ method: 'POST' })
  .validator(markWhatsNewSeenInput)
  .handler(async ({ data }) => markWhatsNewSeen(await actor(), data))
