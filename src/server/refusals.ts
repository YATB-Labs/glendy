// What a refused tool call tells the agent, over MCP. Codes are the contract; the words are for a model.
// An `invalid_input` explains itself: see input-issues.ts.
import { MAX_LAYERS, type InvalidOpReason } from '#/lib/carousel-doc'
import { MAX_INSTRUCTIONS, MAX_TITLE, UNTITLED } from '#/lib/styles'
import { lengthLimitMessage } from '#/server/input-issues'
import { isOwnDeploymentUrl } from '#/server/remote-file'

const ID_SOURCES: Record<string, string> = {
  photoId: 'an upload ("as_…") from list_uploads, or a carousel photo ("ph_…") from get_carousel or list_carousel_photos. Images of a style have no photoId: get_style shows them',
  videoId: 'the videoId of get_carousel or get_conversion, not a carouselId',
  uploadId: 'list_uploads',
  uploadIds: 'list_uploads',
  mediaIds: 'finalize_media_upload',
  frameId: 'slides and frames in get_carousel',
  slideId: 'slides and frames in get_carousel',
  slide: 'a slide number in get_carousel',
  layerId: 'layers in get_carousel',
  styleId: 'list_styles',
  exportId: 'export_carousel',
  generationId: 'generate_image',
  postId: 'list_posts, or list_convertible_posts for a post to convert',
  ruleId: 'get_auto_replies',
  connectionId: 'get_auto_replies',
  eventId: 'list_auto_reply_activity',
  conversionId: 'list_conversions',
  carouselId: 'list_carousels',
  brandId: 'list_brands',
}

const OP_REASONS: Record<InvalidOpReason, string> = {
  slide_not_found: 'No frame with that id where this op needs it: slide.link takes a board frame (frames in get_carousel), slide.unlink and slide.move take a Final Carousel slide (slides in get_carousel).',
  layer_not_found: 'No layer with that id in that frame. get_carousel lists the layers of each frame.',
  last_slide: 'A carousel keeps at least one slide. Link or add another one before you remove this one.',
  too_many_layers: `A frame holds at most ${MAX_LAYERS} layers.`,
  id_taken: "That id is already on this board. Use a new one, or leave out a layer's id to get one.",
  photo_not_found: 'No photo with that id in this carousel. Use a photoId from list_carousel_photos, or an uploadId from list_uploads.',
  invalid_value: 'A value does not fit the carousel as it is now: an index out of range, a field this type of layer does not have, or too much content in all.',
}

const FILE_URL = "Give the file's own URL, not the page it is on (an Unsplash photo's is https://images.unsplash.com/photo-…). Or download it yourself and send it with request_media_upload."
const MESSAGES: Record<string, string> = {
  fetch_failed: `The site did not give Glendy the file: many sites refuse downloads by a server. ${FILE_URL}`,
  blocked_url: `Glendy only fetches public https:// URLs. ${FILE_URL}`,
  comment_not_found: 'No comment or message with that id on this carousel. The creator may have deleted it. list_slide_comments shows what is there.',
  upload_not_found: 'No upload with that id in this brand. list_uploads names its photos, and list_uploads with kind "video" or "file" the rest. To attach a new file, call request_slide_comment_attachments.',
  not_draft: 'This carousel was never finished. Call get_carousel once, which opens it as a draft, then try again.',
  id_taken: 'An id you sent is used by another comment or reply. Send a new UUID for each one.',
  not_yours: 'You can edit or delete only what an agent wrote, and not a thread the creator replied in. Answer with reply_to_slide_comments instead.',
  render_failed: 'The picture could not be drawn this time. Call get_frame again, for fewer frames at once.',
}
const OWN_HOST_BLOCKED =
  'That URL is on this Glendy site, and it is not a public file. Use a public image URL, a starter-style slide, or a file under /site/ or /blog-media/. Or download it yourself and send it with request_media_upload.'

function blockedUrlMessage(input: Record<string, unknown>, refusal: Record<string, unknown>) {
  const raw = [refusal.url, input.sourceUrl, ...(Array.isArray(input.videoUrls) ? input.videoUrls : [])].find((value) => typeof value === 'string')
  return typeof raw === 'string' && isOwnDeploymentUrl(raw) ? OWN_HOST_BLOCKED : MESSAGES.blocked_url
}

const STYLE_LIMITS = { title: MAX_TITLE, instructions: MAX_INSTRUCTIONS } as const

/** Names the field, the limit, and the length the agent sent, so the next call can fit. */
function tooLongRefusal(input: Record<string, unknown>, refusal: Record<string, unknown>) {
  const named = refusal.path === 'title' || refusal.path === 'instructions' ? refusal.path : null
  const title = typeof input.title === 'string' ? input.title.trim() || UNTITLED : null
  const instructions = typeof input.instructions === 'string' ? (input.instructions.trim() ? input.instructions : '') : null
  const guessed = instructions !== null && instructions.length > MAX_INSTRUCTIONS ? 'instructions' : title !== null && title.length > MAX_TITLE ? 'title' : null
  const path = named ?? guessed
  if (!path) return refusal
  const limit = typeof refusal.limit === 'number' ? refusal.limit : STYLE_LIMITS[path]
  const received = typeof refusal.received === 'number' ? refusal.received : path === 'title' ? title?.length : instructions?.length
  if (typeof received !== 'number') return refusal
  return {
    ...refusal,
    path,
    limit,
    received,
    message: lengthLimitMessage(path, received, limit),
  }
}

function messageFor(input: Record<string, unknown>, refusal: Record<string, unknown>) {
  if (refusal.error === 'invalid_op') return OP_REASONS[refusal.reason as InvalidOpReason]
  if (refusal.error === 'blocked_url') return blockedUrlMessage(input, refusal)
  if (refusal.error === 'not_ready' && typeof refusal.photoId === 'string') {
    return `${JSON.stringify(refusal.photoId)} is an upload that is not finished yet. Call finalize_media_upload with that upload token, then try again. If it is still processing, wait a few seconds and try again.`
  }
  if (refusal.error !== 'not_found') return MESSAGES[String(refusal.error)]
  const failedIds = Object.keys(ID_SOURCES).filter((key) => refusal[key] !== undefined)
  const ids = failedIds.length ? failedIds : Object.keys(ID_SOURCES).filter((key) => input[key] !== undefined)
  if (ids.length) return `Nothing in this account has that id. Where to find one: ${ids.map((key) => `${key}: ${ID_SOURCES[key]}`).join('; ')}.`
}

/** Adds words to a tool's refusal that has none of its own. */
export function explained<T>(input: unknown, result: T): T {
  const refusal = result as { ok?: unknown; message?: unknown; error?: unknown }
  if (refusal?.ok !== false || refusal.message !== undefined) return result
  if (refusal.error === 'too_long') return tooLongRefusal(input as Record<string, unknown>, refusal as Record<string, unknown>) as T
  const message = messageFor(input as Record<string, unknown>, refusal as Record<string, unknown>)
  return message ? { ...result, message } : result
}
