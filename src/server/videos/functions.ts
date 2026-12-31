// Server functions for video projects: thin adapters over the operations in this folder.
import { createServerFn } from '@tanstack/react-start'
import { getRequestHeader, setResponseHeader } from '@tanstack/react-start/server'
import { ON_DISK_HEADER, REVIEW_KEY_HEADER } from '#/lib/videos'
import { z } from 'zod'
import { verifiedUser, webActor } from '#/server/session'
import { getPublicConfig } from '#/server/viewer'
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
import { editVideoReply, editVideoReplyInput, sendVideoReplies, sendVideoRepliesInput } from './agent-replies'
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
import {
  deleteSharedComment,
  deleteSharedCommentInput,
  editSharedComment,
  editSharedCommentInput,
  postSharedComment,
  postSharedCommentInput,
  replyToSharedComment,
  replyToSharedCommentInput,
} from './guest-comments'
import { stopReplyEmails, stopReplyEmailsInput } from './reply-emails'
import { getVideoReview, reviewKeyActor } from './review'
import {
  addVideoPeople,
  addVideoPeopleInput,
  askForVideoAccess,
  askForVideoAccessInput,
  declineVideoAccess,
  declineVideoAccessInput,
  getVideoSharing,
  openSharedVideo,
  removeVideoPerson,
  removeVideoPersonInput,
  replaceVideoLink,
  setVideoPersonRole,
  setVideoPersonRoleInput,
  shareLinkInput,
  updateVideoSharing,
  updateVideoSharingInput,
} from './share'
import { getVideo, listVideos, listVideosInput, updateVideo, updateVideoInput, videoIdInput } from './videos'

const keyHolder = () => reviewKeyActor(getRequestHeader(REVIEW_KEY_HEADER))
/** For what the review page on the creator's computer may do as well. */
const reviewer = async () => (await keyHolder()) ?? (await webActor())

export const fetchVideos = createServerFn({ method: 'GET' })
  .validator(listVideosInput)
  .handler(async ({ data }) => listVideos(await webActor(), data))

export const fetchVideo = createServerFn({ method: 'GET' })
  .validator(videoIdInput)
  .handler(async ({ data }) => getVideo(await webActor(), data))

export const updateVideoFn = createServerFn({ method: 'POST' })
  .validator(updateVideoInput)
  .handler(async ({ data }) => updateVideo(await webActor(), data))

export const startAssetUploadFn = createServerFn({ method: 'POST' })
  .validator(startAssetUploadInput)
  .handler(async ({ data }) => startAssetUpload(await webActor(), data))

export const completeAssetUploadFn = createServerFn({ method: 'POST' })
  .validator(completeVideoUploadInput)
  .handler(async ({ data }) => completeAssetUpload(await webActor(), data))

export const startDraftUploadFn = createServerFn({ method: 'POST' })
  .validator(startDraftUploadInput)
  .handler(async ({ data }) => startDraftUpload(await webActor(), data))

export const completeDraftUploadFn = createServerFn({ method: 'POST' })
  .validator(completeVideoUploadInput)
  .handler(async ({ data }) => completeDraftUpload(await webActor(), data))

export const deleteAssetFn = createServerFn({ method: 'POST' })
  .validator(deleteAssetInput)
  .handler(async ({ data }) => deleteAsset(await webActor(), data))

export const fetchVideoComments = createServerFn({ method: 'GET' })
  .validator(listVideoCommentsInput)
  .handler(async ({ data }) => listVideoComments(await webActor(), data))

/** What the review page shows. Only for a review key: a signed-in creator has /videos. */
export const fetchVideoReview = createServerFn({ method: 'GET' })
  .validator(videoIdInput)
  .handler(async ({ data }) => {
    const holder = await keyHolder()
    return holder ? getVideoReview(holder, { ...data, onDisk: getRequestHeader(ON_DISK_HEADER)?.split(',') ?? [] }) : ({ ok: false, error: 'not_found' } as const)
  })

export const createVideoCommentFn = createServerFn({ method: 'POST' })
  .validator(createVideoCommentInput.omit({ forGuests: true }))
  .handler(async ({ data }) => createVideoComment(await reviewer(), data))

export const createVideoCommentReplyFn = createServerFn({ method: 'POST' })
  .validator(createVideoCommentReplyInput.omit({ forGuests: true }))
  .handler(async ({ data }) => createVideoCommentReply(await reviewer(), data))

export const sendVideoRepliesFn = createServerFn({ method: 'POST' })
  .validator(sendVideoRepliesInput)
  .handler(async ({ data }) => sendVideoReplies(await webActor(), data))

export const editVideoReplyFn = createServerFn({ method: 'POST' })
  .validator(editVideoReplyInput)
  .handler(async ({ data }) => editVideoReply(await webActor(), data))

export const setVideoCommentResolvedFn = createServerFn({ method: 'POST' })
  .validator(setVideoCommentResolvedInput)
  .handler(async ({ data }) => setVideoCommentResolved(await reviewer(), data))

export const deleteVideoCommentFn = createServerFn({ method: 'POST' })
  .validator(deleteVideoCommentInput)
  .handler(async ({ data }) => deleteVideoComment(await reviewer(), data))

/** Makes the link the first time, so it is no GET. */
export const videoSharingFn = createServerFn({ method: 'POST' })
  .validator(videoIdInput)
  .handler(async ({ data }) => getVideoSharing(await webActor(), data))

export const updateVideoSharingFn = createServerFn({ method: 'POST' })
  .validator(updateVideoSharingInput)
  .handler(async ({ data }) => updateVideoSharing(await webActor(), data))

export const replaceVideoLinkFn = createServerFn({ method: 'POST' })
  .validator(videoIdInput)
  .handler(async ({ data }) => replaceVideoLink(await webActor(), data))

export const addVideoPeopleFn = createServerFn({ method: 'POST' })
  .validator(addVideoPeopleInput)
  .handler(async ({ data }) => addVideoPeople(await webActor(), data))

export const setVideoPersonRoleFn = createServerFn({ method: 'POST' })
  .validator(setVideoPersonRoleInput)
  .handler(async ({ data }) => setVideoPersonRole(await webActor(), data))

export const removeVideoPersonFn = createServerFn({ method: 'POST' })
  .validator(removeVideoPersonInput)
  .handler(async ({ data }) => removeVideoPerson(await webActor(), data))

export const declineVideoAccessFn = createServerFn({ method: 'POST' })
  .validator(declineVideoAccessInput)
  .handler(async ({ data }) => declineVideoAccess(await webActor(), data))

/** Who the page behind a link says the viewer is: they may have switched accounts in another tab. */
const shownAs = { email: z.string() }
async function viewerAs(email: string) {
  const user = await verifiedUser({ fresh: true })
  return user && user.email === email ? { userId: user.id } : null
}

/** For someone who opened a link that isn't shared with them. */
export const askForVideoAccessFn = createServerFn({ method: 'POST' })
  .validator(askForVideoAccessInput.extend(shownAs))
  .handler(async ({ data: { email, ...request } }) => askForVideoAccess(await viewerAs(email), request))

export const postSharedCommentFn = createServerFn({ method: 'POST' })
  .validator(postSharedCommentInput.extend(shownAs))
  .handler(async ({ data: { email, ...input } }) => postSharedComment(await viewerAs(email), input))

export const replyToSharedCommentFn = createServerFn({ method: 'POST' })
  .validator(replyToSharedCommentInput.extend(shownAs))
  .handler(async ({ data: { email, ...input } }) => replyToSharedComment(await viewerAs(email), input))

export const editSharedCommentFn = createServerFn({ method: 'POST' })
  .validator(editSharedCommentInput.extend(shownAs))
  .handler(async ({ data: { email, ...input } }) => editSharedComment(await viewerAs(email), input))

export const deleteSharedCommentFn = createServerFn({ method: 'POST' })
  .validator(deleteSharedCommentInput.extend(shownAs))
  .handler(async ({ data: { email, ...input } }) => deleteSharedComment(await viewerAs(email), input))

/** For whoever holds the email: its address is signed, so nobody has to sign in. */
export const stopReplyEmailsFn = createServerFn({ method: 'POST' })
  .validator(stopReplyEmailsInput)
  .handler(async ({ data }) => stopReplyEmails(data))

/** The page behind a video's link, for anyone: what the link shows them, and who they are signed in as. */
export const fetchSharedVideo = createServerFn({ method: 'GET' })
  .validator(shareLinkInput)
  .handler(async ({ data }) => {
    setResponseHeader('cache-control', 'no-store')
    const user = await verifiedUser({ fresh: true })
    const [opened, publicConfig] = await Promise.all([openSharedVideo(user && { userId: user.id }, data), getPublicConfig()])
    return { ...publicConfig, opened, email: user?.email ?? null }
  })
