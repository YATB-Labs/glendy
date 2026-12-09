// The web app's adapter for publishing: server functions that resolve the signed-in user and call the
// operations. A headless client calls the same operations.
import { createServerFn } from '@tanstack/react-start'
import { ownedBrand } from '#/server/brands'
import { requireVerifiedUser } from '#/server/session'
import {
  createPublishJob,
  createPublishJobInput,
  getPublishJob,
  getPublishJobInput,
  listPublishJobs,
  listPublishTargets,
  listPublishTargetsInput,
} from './jobs'
import { mediaFromExport, mediaFromExportInput } from './from-export'
import { completeUpload, completeUploadInput, startUpload, startUploadInput } from './media'
import { getTiktokCreator, getTiktokCreatorInput } from './tiktok'

const actor = async () => ({ userId: (await requireVerifiedUser()).id })

/** Everything the publish page shows: the brand, the accounts it can post to, and its recent jobs. */
export const getPublishPage = createServerFn({ method: 'GET' }).handler(async () => {
  const me = await actor()
  const brand = await ownedBrand(me.userId)
  if (!brand) throw new Error('No brand yet')
  const [targets, jobs] = await Promise.all([
    listPublishTargets(me, { brandId: brand.id }),
    listPublishJobs(me, { brandId: brand.id }),
  ])
  return {
    brand: { id: brand.id, name: brand.name },
    targets: targets.ok ? targets.targets : [],
    jobs: jobs.ok ? jobs.jobs : [],
  }
})

/** The accounts a brand can post to, for the carousel editor's Share sheet. */
export const getShareTargets = createServerFn({ method: 'GET' })
  .validator(listPublishTargetsInput)
  .handler(async ({ data }) => listPublishTargets(await actor(), data))

export const startMediaUpload = createServerFn({ method: 'POST' })
  .validator(startUploadInput)
  .handler(async ({ data }) => startUpload(await actor(), data))

export const completeMediaUpload = createServerFn({ method: 'POST' })
  .validator(completeUploadInput)
  .handler(async ({ data }) => completeUpload(await actor(), data))

/** A finished carousel's slides as media to post: pass their ids to publishPost. */
export const mediaFromCarouselExport = createServerFn({ method: 'POST' })
  .validator(mediaFromExportInput)
  .handler(async ({ data }) => mediaFromExport(await actor(), data))

export const publishPost = createServerFn({ method: 'POST' })
  .validator(createPublishJobInput)
  .handler(async ({ data }) => createPublishJob(await actor(), data))

export const getPublishedPost = createServerFn({ method: 'GET' })
  .validator(getPublishJobInput)
  .handler(async ({ data }) => getPublishJob(await actor(), data))

export const getTiktokCreatorInfo = createServerFn({ method: 'GET' })
  .validator(getTiktokCreatorInput)
  .handler(async ({ data }) => getTiktokCreator(await actor(), data))
