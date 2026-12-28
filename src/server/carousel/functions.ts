// The web app's adapter for video to carousel: server functions that resolve the signed-in user and call the
// operations. A headless client calls the same operations.
import { createServerFn } from '@tanstack/react-start'
import { hostedAiEnabled } from '#/server/billing/flags'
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
  generateCarousel,
  generateCarouselInput,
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
import { createStyledScratchCarousel, createStyledScratchCarouselInput } from './scratch'
import { getCarouselConversation, getCarouselConversationInput, listCarouselConversations, listCarouselConversationsInput } from './conversations'
import { listCarouselPhotos, listCarouselPhotosInput, usePhotoForCarousel, usePhotoForCarouselInput } from './library-photos'
import { getCarouselEditor, getCarouselEditorInput, getDraftLive, getDraftLiveInput } from './editor'
import { exportCarousel, exportCarouselInput, getExport, getExportInput } from './exports'
import { renderFrame, renderFrameInput, renderSheet, renderSheetInput, renderSlide, renderSlideInput, renderTake, renderTakeInput } from './render'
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
import { askForTakes, askForTakesInput, askGlendy, askGlendyInput, getCarouselChat, getCarouselChatInput, getSlideTakes, getSlideTakesInput, retryTake, retryTakeInput } from './takes'
import { answerQuestions, answerQuestionsInput } from './questions'
import { useTake, useTakeInput } from './versions'
import {
  convertPost,
  convertPostInput,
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
  .validator(convertPostInput)
  .handler(async ({ data }) => convertPost(await actor(), data))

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

export const fetchDraftLive = createServerFn({ method: 'GET' })
  .validator(getDraftLiveInput)
  .handler(async ({ data }) => getDraftLive(await actor(), data))

export const fetchCarouselRevisions = createServerFn({ method: 'GET' })
  .validator(listCarouselRevisionsInput)
  .handler(async ({ data }) => listCarouselRevisions(await actor(), data))

export const fetchCarouselConversations = createServerFn({ method: 'GET' })
  .validator(listCarouselConversationsInput)
  .handler(async ({ data }) => listCarouselConversations(await actor(), data))

export const fetchCarouselConversation = createServerFn({ method: 'GET' })
  .validator(getCarouselConversationInput)
  .handler(async ({ data }) => getCarouselConversation(await actor(), data))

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

export const startStyledScratchCarousel = createServerFn({ method: 'POST' })
  .validator(createStyledScratchCarouselInput)
  .handler(async ({ data }) => createStyledScratchCarousel(await actor(), data))

export const startCarousel = createServerFn({ method: 'POST' })
  .validator(generateCarouselInput)
  .handler(async ({ data }) => generateCarousel(await actor(), data))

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

export const fetchSlideTakes = createServerFn({ method: 'GET' })
  .validator(getSlideTakesInput)
  .handler(async ({ data }) => getSlideTakes(await actor(), data))

export const fetchCarouselChat = createServerFn({ method: 'GET' })
  .validator(getCarouselChatInput)
  .handler(async ({ data }) => (hostedAiEnabled() ? getCarouselChat(await actor(), data) : { ok: false as const, error: 'hosted_ai_disabled' as const }))

export const askGlendyInChat = createServerFn({ method: 'POST' })
  .validator(askGlendyInput)
  .handler(async ({ data }) => askGlendy(await actor(), data))

export const answerGlendyQuestions = createServerFn({ method: 'POST' })
  .validator(answerQuestionsInput)
  .handler(async ({ data }) => answerQuestions(await actor(), data))

export const askTakes = createServerFn({ method: 'POST' })
  .validator(askForTakesInput)
  .handler(async ({ data }) => askForTakes(await actor(), data))

export const retrySlideTake = createServerFn({ method: 'POST' })
  .validator(retryTakeInput)
  .handler(async ({ data }) => retryTake(await actor(), data))

export const applyTake = createServerFn({ method: 'POST' })
  .validator(useTakeInput)
  .handler(async ({ data }) => useTake(await actor(), data))

export const draftPostCaption = createServerFn({ method: 'POST' })
  .validator(draftCaptionInput)
  .handler(async ({ data }) => draftCaption(await actor(), data))

export const fetchSlideComments = createServerFn({ method: 'GET' })
  .validator(listSlideCommentsInput)
  .handler(async ({ data }) => listSlideComments(await actor(), data))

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

// The render route has no session: Browser Run opens it with a render token, which renderSlide, renderSheet and
// renderTake check.
export const fetchRenderSlide = createServerFn({ method: 'GET' })
  .validator(renderSlideInput)
  .handler(async ({ data }) => renderSlide(data))

export const fetchRenderSheet = createServerFn({ method: 'GET' })
  .validator(renderSheetInput)
  .handler(async ({ data }) => renderSheet(data))

export const fetchRenderTake = createServerFn({ method: 'GET' })
  .validator(renderTakeInput)
  .handler(async ({ data }) => renderTake(data))

export const fetchRenderFrame = createServerFn({ method: 'GET' })
  .validator(renderFrameInput)
  .handler(async ({ data }) => renderFrame(data))
