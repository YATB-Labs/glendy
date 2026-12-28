// Server functions for video projects: thin adapters over the operations in this folder.
import { createServerFn } from '@tanstack/react-start'
import { getRequestHeader } from '@tanstack/react-start/server'
import { ON_DISK_HEADER, REVIEW_KEY_HEADER } from '#/lib/videos'
import { requireVerifiedUser } from '#/server/session'
import {
  createVideoComment,
  createVideoCommentInput,
  deleteVideoComment,
  deleteVideoCommentInput,
  listVideoComments,
  listVideoCommentsInput,
  createVideoCommentReply,
  createVideoCommentReplyInput,
  setVideoCommentResolved,
  setVideoCommentResolvedInput,
} from './comments'
import {
  completeAssetUpload,
  completeDraftUpload,
  completeVideoUploadInput,
  deleteAsset,
  deleteAssetInput,
  startAssetUpload,
  startAssetUploadInput,
  startDraftUpload,
  startDraftUploadInput,
} from './files'
import { getVideoReview, reviewKeyActor } from './review'
import { createVideo, createVideoInput, getVideo, listVideos, listVideosInput, updateVideo, updateVideoInput, videoIdInput } from './videos'

const actor = async () => ({ userId: (await requireVerifiedUser()).id })
const keyHolder = () => reviewKeyActor(getRequestHeader(REVIEW_KEY_HEADER))
/** For what the review page on the creator's computer may do as well. */
const reviewer = async () => (await keyHolder()) ?? (await actor())

export const fetchVideos = createServerFn({ method: 'GET' })
  .validator(listVideosInput)
  .handler(async ({ data }) => listVideos(await actor(), data))

export const fetchVideo = createServerFn({ method: 'GET' })
  .validator(videoIdInput)
  .handler(async ({ data }) => getVideo(await actor(), data))

export const createVideoFn = createServerFn({ method: 'POST' })
  .validator(createVideoInput)
  .handler(async ({ data }) => createVideo(await actor(), data))

export const updateVideoFn = createServerFn({ method: 'POST' })
  .validator(updateVideoInput)
  .handler(async ({ data }) => updateVideo(await actor(), data))

export const startAssetUploadFn = createServerFn({ method: 'POST' })
  .validator(startAssetUploadInput)
  .handler(async ({ data }) => startAssetUpload(await actor(), data))

export const completeAssetUploadFn = createServerFn({ method: 'POST' })
  .validator(completeVideoUploadInput)
  .handler(async ({ data }) => completeAssetUpload(await actor(), data))

export const startDraftUploadFn = createServerFn({ method: 'POST' })
  .validator(startDraftUploadInput)
  .handler(async ({ data }) => startDraftUpload(await actor(), data))

export const completeDraftUploadFn = createServerFn({ method: 'POST' })
  .validator(completeVideoUploadInput)
  .handler(async ({ data }) => completeDraftUpload(await actor(), data))

export const deleteAssetFn = createServerFn({ method: 'POST' })
  .validator(deleteAssetInput)
  .handler(async ({ data }) => deleteAsset(await actor(), data))

export const fetchVideoComments = createServerFn({ method: 'GET' })
  .validator(listVideoCommentsInput)
  .handler(async ({ data }) => listVideoComments(await actor(), data))

/** What the review page shows. Only for a review key: a signed-in creator has /videos. */
export const fetchVideoReview = createServerFn({ method: 'GET' })
  .validator(videoIdInput)
  .handler(async ({ data }) => {
    const holder = await keyHolder()
    return holder ? getVideoReview(holder, { ...data, onDisk: getRequestHeader(ON_DISK_HEADER)?.split(',') ?? [] }) : ({ ok: false, error: 'not_found' } as const)
  })

export const createVideoCommentFn = createServerFn({ method: 'POST' })
  .validator(createVideoCommentInput)
  .handler(async ({ data }) => createVideoComment(await reviewer(), data))

export const createVideoCommentReplyFn = createServerFn({ method: 'POST' })
  .validator(createVideoCommentReplyInput)
  .handler(async ({ data }) => createVideoCommentReply(await reviewer(), data))

export const setVideoCommentResolvedFn = createServerFn({ method: 'POST' })
  .validator(setVideoCommentResolvedInput)
  .handler(async ({ data }) => setVideoCommentResolved(await reviewer(), data))

export const deleteVideoCommentFn = createServerFn({ method: 'POST' })
  .validator(deleteVideoCommentInput)
  .handler(async ({ data }) => deleteVideoComment(await reviewer(), data))
