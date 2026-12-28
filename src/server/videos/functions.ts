// Server functions for video projects: thin adapters over the operations in this folder.
import { createServerFn } from '@tanstack/react-start'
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
import { createVideo, createVideoInput, getVideo, listVideos, listVideosInput, updateVideo, updateVideoInput, videoIdInput } from './videos'

const actor = async () => ({ userId: (await requireVerifiedUser()).id })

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

export const createVideoCommentFn = createServerFn({ method: 'POST' })
  .validator(createVideoCommentInput)
  .handler(async ({ data }) => createVideoComment(await actor(), data))

export const createVideoCommentReplyFn = createServerFn({ method: 'POST' })
  .validator(createVideoCommentReplyInput)
  .handler(async ({ data }) => createVideoCommentReply(await actor(), data))

export const setVideoCommentResolvedFn = createServerFn({ method: 'POST' })
  .validator(setVideoCommentResolvedInput)
  .handler(async ({ data }) => setVideoCommentResolved(await actor(), data))

export const deleteVideoCommentFn = createServerFn({ method: 'POST' })
  .validator(deleteVideoCommentInput)
  .handler(async ({ data }) => deleteVideoComment(await actor(), data))
