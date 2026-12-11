// The web app's adapter for publishing: server functions that resolve the signed-in user and call the
// operations. A headless client calls the same operations.
import { createServerFn } from '@tanstack/react-start'
import { ownedBrand } from '#/server/brands'
import { requireVerifiedUser } from '#/server/session'
import {
  getPublishJob,
  getPublishJobInput,
  listPublishJobs,
  listPublishJobsInput,
  listPublishTargets,
  listPublishTargetsInput,
} from './jobs'
import { postCarousel, postCarouselInput } from './carousel-post'
import { createPost, createPostInput, getPost, getPostInput, listPosts, listPostsInput, retryPostAccount, retryPostAccountInput } from './posts'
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

/** Posts a carousel's slides to accounts: the jobs exist when it returns, and post once the slides are drawn. */
export const publishCarousel = createServerFn({ method: 'POST' })
  .validator(postCarouselInput)
  .handler(async ({ data }) => postCarousel(await actor(), data))

/** A brand's posts, or one carousel's, newest first. */
export const getPublishJobs = createServerFn({ method: 'GET' })
  .validator(listPublishJobsInput)
  .handler(async ({ data }) => listPublishJobs(await actor(), data))

export const publishPost = createServerFn({ method: 'POST' })
  .validator(createPostInput)
  .handler(async ({ data }) => createPost(await actor(), data))

/** Try again for one account of a post. */
export const retryPost = createServerFn({ method: 'POST' })
  .validator(retryPostAccountInput)
  .handler(async ({ data }) => retryPostAccount(await actor(), data))

export const getPosts = createServerFn({ method: 'GET' })
  .validator(listPostsInput)
  .handler(async ({ data }) => listPosts(await actor(), data))

export const getPublishPost = createServerFn({ method: 'GET' })
  .validator(getPostInput)
  .handler(async ({ data }) => getPost(await actor(), data))

export const getPublishedPost = createServerFn({ method: 'GET' })
  .validator(getPublishJobInput)
  .handler(async ({ data }) => getPublishJob(await actor(), data))

export const getTiktokCreatorInfo = createServerFn({ method: 'GET' })
  .validator(getTiktokCreatorInput)
  .handler(async ({ data }) => getTiktokCreator(await actor(), data))
