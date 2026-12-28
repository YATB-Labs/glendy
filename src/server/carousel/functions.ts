// The web app's adapter for video to carousel: server functions that resolve the signed-in user and call the
// operations. A headless client calls the same operations.
import { createServerFn } from '@tanstack/react-start'
import { requireVerifiedUser } from '#/server/session'
import {
  applyCarouselOps,
  applyCarouselOpsInput,
  createScratchCarousel,
  createScratchCarouselInput,
  cutFrame,
  cutFrameInput,
  deleteCarousel,
  deleteCarouselInput,
  duplicateCarousel,
  duplicateCarouselInput,
  getCarousel,
  getCarouselInput,
  listCarouselRevisions,
  listCarouselRevisionsInput,
  listCarousels,
  listCarouselsInput,
  planCarousel,
  planCarouselInput,
  redoCarousel,
  redoCarouselInput,
  undoCarousel,
  undoCarouselInput,
} from './carousels'
import { draftCaption, draftCaptionInput } from './caption'
import { startAttachment, startAttachmentInput } from './comment-files'
import {
  addSlideComment,
  addSlideCommentInput,
  deleteSlideComment,
  deleteSlideCommentInput,
  editSlideComment,
  editSlideCommentInput,
  listSlideComments,
  listSlideCommentsInput,
  replyToSlideComments,
  replyToSlideCommentsInput,
  resolveSlideComment,
  resolveSlideCommentInput,
} from './comments'
import { importFrames, importFramesInput } from './import-frames'
import { listCarouselPhotos, listCarouselPhotosInput, usePhotoForCarousel, usePhotoForCarouselInput } from './library-photos'
import { getCarouselEditor, getCarouselEditorInput } from './editor'
import { exportCarousel, exportCarouselInput, getExport, getExportInput } from './exports'
import { renderFrame, renderFrameInput, renderSlide, renderSlideInput } from './render'
import {
  cancelPhotoEdit,
  cancelPhotoEditInput,
  getPhotoEdit,
  getPhotoEditInput,
  getPhotoVersions,
  getPhotoVersionsInput,
  removeCaptions,
  removeCaptionsInput,
} from './photo-edits'
import {
  convertPostToBoard,
  convertPostToBoardInput,
  deleteConversion,
  deleteConversionInput,
  getConversion,
  getConversionInput,
  listConversions,
  listConversionsInput,
  listConvertiblePosts,
  listConvertiblePostsInput,
} from './conversions'

const actor = async () => ({ userId: (await requireVerifiedUser()).id })

export const fetchConversions = createServerFn({ method: 'GET' })
  .validator(listConversionsInput)
  .handler(async ({ data }) => listConversions(await actor(), data))

export const fetchConvertiblePosts = createServerFn({ method: 'GET' })
  .validator(listConvertiblePostsInput)
  .handler(async ({ data }) => listConvertiblePosts(await actor(), data))

export const fetchConversion = createServerFn({ method: 'GET' })
  .validator(getConversionInput)
  .handler(async ({ data }) => getConversion(await actor(), data))

export const startConversion = createServerFn({ method: 'POST' })
  .validator(convertPostToBoardInput)
  .handler(async ({ data }) => convertPostToBoard(await actor(), data))

export const removeConversion = createServerFn({ method: 'POST' })
  .validator(deleteConversionInput)
  .handler(async ({ data }) => deleteConversion(await actor(), data))

export const fetchCarousels = createServerFn({ method: 'GET' })
  .validator(listCarouselsInput)
  .handler(async ({ data }) => listCarousels(await actor(), data))

export const fetchCarousel = createServerFn({ method: 'GET' })
  .validator(getCarouselInput)
  .handler(async ({ data }) => getCarousel(await actor(), data))

export const fetchCarouselEditor = createServerFn({ method: 'GET' })
  .validator(getCarouselEditorInput)
  .handler(async ({ data }) => getCarouselEditor(await actor(), data))

export const fetchCarouselRevisions = createServerFn({ method: 'GET' })
  .validator(listCarouselRevisionsInput)
  .handler(async ({ data }) => listCarouselRevisions(await actor(), data))

export const editCarousel = createServerFn({ method: 'POST' })
  .validator(applyCarouselOpsInput)
  .handler(async ({ data }) => applyCarouselOps(await actor(), data))

export const undoCarouselEdit = createServerFn({ method: 'POST' })
  .validator(undoCarouselInput)
  .handler(async ({ data }) => undoCarousel(await actor(), data))

export const redoCarouselEdit = createServerFn({ method: 'POST' })
  .validator(redoCarouselInput)
  .handler(async ({ data }) => redoCarousel(await actor(), data))

export const copyCarousel = createServerFn({ method: 'POST' })
  .validator(duplicateCarouselInput)
  .handler(async ({ data }) => duplicateCarousel(await actor(), data))

export const setCarouselPlan = createServerFn({ method: 'POST' })
  .validator(planCarouselInput)
  .handler(async ({ data }) => planCarousel(await actor(), data))

export const removeCarousel = createServerFn({ method: 'POST' })
  .validator(deleteCarouselInput)
  .handler(async ({ data }) => deleteCarousel(await actor(), data))

export const startScratchCarousel = createServerFn({ method: 'POST' })
  .validator(createScratchCarouselInput)
  .handler(async ({ data }) => createScratchCarousel(await actor(), data))

export const cutMoment = createServerFn({ method: 'POST' })
  .validator(cutFrameInput)
  .handler(async ({ data }) => cutFrame(await actor(), data))

export const fetchCarouselPhotos = createServerFn({ method: 'GET' })
  .validator(listCarouselPhotosInput)
  .handler(async ({ data }) => listCarouselPhotos(await actor(), data))

export const pickUpload = createServerFn({ method: 'POST' })
  .validator(usePhotoForCarouselInput)
  .handler(async ({ data }) => usePhotoForCarousel(await actor(), data))

export const importCarouselFrames = createServerFn({ method: 'POST' })
  .validator(importFramesInput)
  .handler(async ({ data }) => importFrames(await actor(), data))

export const removeSlideCaptions = createServerFn({ method: 'POST' })
  .validator(removeCaptionsInput)
  .handler(async ({ data }) => removeCaptions(await actor(), data))

export const fetchPhotoEdit = createServerFn({ method: 'GET' })
  .validator(getPhotoEditInput)
  .handler(async ({ data }) => getPhotoEdit(await actor(), data))

export const stopPhotoEdit = createServerFn({ method: 'POST' })
  .validator(cancelPhotoEditInput)
  .handler(async ({ data }) => cancelPhotoEdit(await actor(), data))

export const fetchPhotoVersions = createServerFn({ method: 'GET' })
  .validator(getPhotoVersionsInput)
  .handler(async ({ data }) => getPhotoVersions(await actor(), data))

export const startExport = createServerFn({ method: 'POST' })
  .validator(exportCarouselInput)
  .handler(async ({ data }) => exportCarousel(await actor(), data))

export const fetchExport = createServerFn({ method: 'GET' })
  .validator(getExportInput)
  .handler(async ({ data }) => getExport(await actor(), data))

export const draftPostCaption = createServerFn({ method: 'POST' })
  .validator(draftCaptionInput)
  .handler(async ({ data }) => draftCaption(await actor(), data))

export const fetchSlideComments = createServerFn({ method: 'GET' })
  .validator(listSlideCommentsInput)
  .handler(async ({ data }) => listSlideComments(await actor(), data))

export const startCommentAttachment = createServerFn({ method: 'POST' })
  .validator(startAttachmentInput)
  .handler(async ({ data }) => startAttachment(await actor(), data))

export const saveSlideComment = createServerFn({ method: 'POST' })
  .validator(addSlideCommentInput)
  .handler(async ({ data }) => addSlideComment(await actor(), data))

export const replySlideComments = createServerFn({ method: 'POST' })
  .validator(replyToSlideCommentsInput)
  .handler(async ({ data }) => replyToSlideComments(await actor(), data))

export const changeSlideComment = createServerFn({ method: 'POST' })
  .validator(editSlideCommentInput)
  .handler(async ({ data }) => editSlideComment(await actor(), data))

export const removeSlideComment = createServerFn({ method: 'POST' })
  .validator(deleteSlideCommentInput)
  .handler(async ({ data }) => deleteSlideComment(await actor(), data))

export const setSlideCommentResolved = createServerFn({ method: 'POST' })
  .validator(resolveSlideCommentInput)
  .handler(async ({ data }) => resolveSlideComment(await actor(), data))

// The render route has no session: Browser Run opens it with a render token, which renderSlide and
// renderFrame check.
export const fetchRenderSlide = createServerFn({ method: 'GET' })
  .validator(renderSlideInput)
  .handler(async ({ data }) => renderSlide(data))

export const fetchRenderFrame = createServerFn({ method: 'GET' })
  .validator(renderFrameInput)
  .handler(async ({ data }) => renderFrame(data))
