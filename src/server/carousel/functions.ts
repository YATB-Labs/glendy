// The web app's adapter for video to carousel: server functions that resolve the signed-in user and call the
// operations. A headless client calls the same operations.
import { createServerFn } from '@tanstack/react-start'
import { requireVerifiedUser } from '#/server/session'
import {
  applyCarouselOps,
  applyCarouselOpsInput,
  captureFrame,
  captureFrameInput,
  copySlideToSlot,
  copySlideToSlotInput,
  deleteCarousel,
  deleteCarouselInput,
  getBoardCanvas,
  getBoardCanvasInput,
  getCarousel,
  getCarouselInput,
  listCarouselRevisions,
  listCarouselRevisionsInput,
  listCarousels,
  listCarouselsInput,
  moveCarousel,
  moveCarouselInput,
  redoCarousel,
  redoCarouselInput,
  stitchCarousel,
  stitchCarouselInput,
  undoCarousel,
  undoCarouselInput,
} from './carousels'
import { getCarouselEditor, getCarouselEditorInput, getDraftLive, getDraftLiveInput } from './editor'
import { exportCarousel, exportCarouselInput, getExport, getExportInput } from './exports'
import { renderSheet, renderSheetInput, renderSlide, renderSlideInput } from './render'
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
  createBoard,
  createBoardInput,
  deleteBoard,
  deleteBoardInput,
  getBoard,
  getBoardInput,
  listBoards,
  listBoardsInput,
  listConvertiblePosts,
  listConvertiblePostsInput,
} from './boards'
import { retryTask, retryTaskInput } from './tasks'
import { addSources, addSourcesInput, getBoardChat, getBoardChatInput, removeSource, removeSourceInput, retryTurn, retryTurnInput, sendMessage, sendMessageInput } from './turns'

const actor = async () => ({ userId: (await requireVerifiedUser()).id })

export const fetchBoards = createServerFn({ method: 'GET' })
  .validator(listBoardsInput)
  .handler(async ({ data }) => listBoards(await actor(), data))

export const fetchConvertiblePosts = createServerFn({ method: 'GET' })
  .validator(listConvertiblePostsInput)
  .handler(async ({ data }) => listConvertiblePosts(await actor(), data))

export const fetchBoard = createServerFn({ method: 'GET' })
  .validator(getBoardInput)
  .handler(async ({ data }) => getBoard(await actor(), data))

export const startBoard = createServerFn({ method: 'POST' })
  .validator(createBoardInput)
  .handler(async ({ data }) => createBoard(await actor(), data))

export const removeBoard = createServerFn({ method: 'POST' })
  .validator(deleteBoardInput)
  .handler(async ({ data }) => deleteBoard(await actor(), data))

export const fetchCarousels = createServerFn({ method: 'GET' })
  .validator(listCarouselsInput)
  .handler(async ({ data }) => listCarousels(await actor(), data))

export const fetchBoardCanvas = createServerFn({ method: 'GET' })
  .validator(getBoardCanvasInput)
  .handler(async ({ data }) => getBoardCanvas(await actor(), data))

export const placeCarousel = createServerFn({ method: 'POST' })
  .validator(moveCarouselInput)
  .handler(async ({ data }) => moveCarousel(await actor(), data))

export const stitchSlides = createServerFn({ method: 'POST' })
  .validator(stitchCarouselInput)
  .handler(async ({ data }) => stitchCarousel(await actor(), data))

export const copySlideAsAlternate = createServerFn({ method: 'POST' })
  .validator(copySlideToSlotInput)
  .handler(async ({ data }) => copySlideToSlot(await actor(), data))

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

export const fetchBoardChat = createServerFn({ method: 'GET' })
  .validator(getBoardChatInput)
  .handler(async ({ data }) => getBoardChat(await actor(), data))

export const sendBoardMessage = createServerFn({ method: 'POST' })
  .validator(sendMessageInput)
  .handler(async ({ data }) => sendMessage(await actor(), data))

export const retryBoardTurn = createServerFn({ method: 'POST' })
  .validator(retryTurnInput)
  .handler(async ({ data }) => retryTurn(await actor(), data))

export const addBoardSources = createServerFn({ method: 'POST' })
  .validator(addSourcesInput)
  .handler(async ({ data }) => addSources(await actor(), data))

export const removeBoardSource = createServerFn({ method: 'POST' })
  .validator(removeSourceInput)
  .handler(async ({ data }) => removeSource(await actor(), data))

export const retryBoardTask = createServerFn({ method: 'POST' })
  .validator(retryTaskInput)
  .handler(async ({ data }) => retryTask(await actor(), data))

export const editCarousel = createServerFn({ method: 'POST' })
  .validator(applyCarouselOpsInput)
  .handler(async ({ data }) => applyCarouselOps(await actor(), data))

export const undoCarouselEdit = createServerFn({ method: 'POST' })
  .validator(undoCarouselInput)
  .handler(async ({ data }) => undoCarousel(await actor(), data))

export const redoCarouselEdit = createServerFn({ method: 'POST' })
  .validator(redoCarouselInput)
  .handler(async ({ data }) => redoCarousel(await actor(), data))

export const removeCarousel = createServerFn({ method: 'POST' })
  .validator(deleteCarouselInput)
  .handler(async ({ data }) => deleteCarousel(await actor(), data))

export const useThisMoment = createServerFn({ method: 'POST' })
  .validator(captureFrameInput)
  .handler(async ({ data }) => captureFrame(await actor(), data))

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

// The render route has no session: Browser Run opens it with a render token, which renderSlide and renderSheet check.
export const fetchRenderSlide = createServerFn({ method: 'GET' })
  .validator(renderSlideInput)
  .handler(async ({ data }) => renderSlide(data))

export const fetchRenderSheet = createServerFn({ method: 'GET' })
  .validator(renderSheetInput)
  .handler(async ({ data }) => renderSheet(data))
