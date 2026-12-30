// The public REST API as a table: one row per route, each the tool of the MCP catalog that it runs. The inputs, the
// checks and the work are the tool's, so a route adds only a path, a scope and its words. routes.test.ts fails when a
// tool has neither a route here nor a reason in NOT_IN_API.
import type { ApiScope } from '#/lib/api-keys'

export type ApiMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

export type ApiRoute = {
  /** The tool it runs, and its operationId. */
  tool: string
  method: ApiMethod
  /** Under /api/v1. A `{param}` is the tool's input of that name. */
  path: string
  scope: ApiScope
  tag: string
  summary: string
  description?: string
  /** What a success answers when it isn't 200. 202 is work that goes on in the background. */
  status?: 201 | 202
  /** A list: `data` is the result's `items`. `cursor` is the tool's input that takes one; without it, the list is cut into pages here. */
  list?: { items: string; cursor?: 'cursor' | 'before'; /** Fields of an item that stay out. */ omit?: readonly string[] }
  /** Inputs of the tool that the API does not take, besides `brandId`, which is the key's. */
  hidden?: readonly string[]
  /** Optional inputs of the tool that the API can't do without. */
  required?: readonly string[]
  /** The tool's input that names a change, so that it happens once. The API makes it from the Idempotency-Key. */
  once?: 'requestId' | 'batchId' | 'commentId'
  /** Its answer is not kept, so an Idempotency-Key does nothing: a read, or a link to a session that must not outlive the caller's role. */
  unkept?: true
  /** A refusal that did change something, so its Idempotency-Key keeps it like a success. */
  keeps?: readonly string[]
  /** The field of the result with the new resource's id, and the path it is at. */
  location?: { path: string; id: string }
}

export const API_BASE = '/api/v1'

/** Files a key downloads. They run no tool, so http.ts serves them, and they are free. */
export const API_DOWNLOADS = [
  { path: '/exports/{exportId}/images/{ordinal}', operationId: 'download_export_image', summary: 'Download an image of an export', contentType: 'image/jpeg', query: {} },
  { path: '/exports/{exportId}/zip', operationId: 'download_export_zip', summary: 'Download an export as a zip', contentType: 'application/zip', query: { slides: 'Only these slides, by their ordinals from 0, such as `0,2,5`.' } },
] as const

/** The tools with no route, each with the reason. */
export const NOT_IN_API: Record<string, string> = {
  verify_connection: "Part of the MCP handshake: it marks an agent's connection as working.",
  set_active_brand: "State of an MCP connection. An API key belongs to one brand.",
  list_my_invites: "About the person's account, not the key's brand.",
  accept_invite: "Joins another brand, which the key can't reach.",
  decline_invite: "About the person's account, not the key's brand.",
  request_video_review: "Gives the computer of an AI agent's user a key to the review page for 24 hours, which would outlive a revoked API key.",
  send_video_comment_replies: "Speaks to guests in the creator's name, after they said yes to the exact words in their AI chat. A request can't show that. They send the replies in the app.",
  get_brand_kit: 'The brand kit is being removed from the product.',
  update_brand_kit: 'The brand kit is being removed from the product.',
}

/**
 * What never leaves through the API, whatever the tool: Google's verification of the app allows no access to YouTube data or
 * actions from outside it. The operations leave it out for `via: 'api'` (openToClient in social/youtube-data.ts), and
 * http.ts refuses to send an answer that still has some.
 */
export const HIDDEN_PLATFORM = 'youtube'

const C = '/carousels/{carouselId}'
const V = '/videos/{videoId}'

type Rest = Omit<ApiRoute, 'tool' | 'method' | 'path' | 'scope' | 'tag' | 'summary'>
const tagged =
  (tag: string) =>
  (scope: ApiScope, method: ApiMethod, path: string, tool: string, summary: string, rest: Rest = {}): ApiRoute => ({ tag, scope, method, path, tool, summary, ...rest })

const brand = tagged('Brand and team')
const billing = tagged('Billing')
const carousels = tagged('Carousels')
const frames = tagged('Frames')
const comments = tagged('Slide comments')
const exports_ = tagged('Exports')
const styles = tagged('Styles')
const uploads = tagged('Uploads')
const images = tagged('Image generation')
const sources = tagged('Source posts')
const posts = tagged('Posts')
const replies = tagged('Auto-replies')
const videos = tagged('Videos')
const reviews = tagged('Video comments')

export const API_ROUTES: readonly ApiRoute[] = [
  brand('read', 'GET', '/brands', 'list_brands', 'List the brand of the key', { description: 'A key belongs to one brand, so the list has one item, with your role in it.', list: { items: 'brands', omit: ['active', 'colors', 'fonts'] } }),
  brand('manage', 'PATCH', '/brands/{brandId}', 'rename_brand', 'Rename the brand', { description: 'For owners and admins.' }),
  brand('manage', 'GET', '/members', 'list_members', 'List members', { list: { items: 'members' } }),
  brand('manage', 'PATCH', '/members/{userId}', 'change_member_role', "Change a member's role", { description: 'For owners and admins. Only an owner can make or change an owner.' }),
  brand('manage', 'DELETE', '/members/{userId}', 'remove_member', 'Remove a member', { description: 'For owners and admins. Removing yourself leaves the brand and ends the key.' }),
  brand('manage', 'POST', '/ownership-transfers', 'transfer_brand', 'Transfer ownership', { description: 'Makes a member an owner and changes your own role to `yourRole`. For owners.' }),
  brand('manage', 'GET', '/invites', 'list_invites', 'List open invites', { description: 'For owners and admins.', list: { items: 'invites' } }),
  brand('manage', 'POST', '/invites', 'invite_member', 'Invite people', { description: 'Emails an invite to each address. `results` has one answer per address. For owners and admins.', status: 201 }),
  brand('manage', 'DELETE', '/invites/{inviteId}', 'revoke_invite', 'Withdraw an invite'),
  brand('manage', 'POST', '/invites/{inviteId}/resend', 'resend_invite', 'Send an invite again', { description: 'Emails a new link. The old one stops working.' }),

  billing('manage', 'GET', '/billing', 'get_billing', 'Read the plan and usage', { description: 'For owners and admins.' }),
  billing('manage', 'POST', '/billing/portal-sessions', 'create_billing_portal_link', 'Open a billing portal session', { description: 'Returns a Stripe portal URL that works for a few minutes. For owners and admins.', status: 201, unkept: true }),

  carousels('read', 'GET', '/carousels', 'list_carousels', 'List carousels', { list: { items: 'carousels', cursor: 'before' }, hidden: ['carouselId'] }),
  carousels('write', 'POST', '/carousels', 'create_carousel', 'Create a carousel', { status: 201, once: 'requestId', location: { path: '/carousels', id: 'carousel.id' } }),
  carousels('read', 'GET', C, 'get_carousel', 'Read a carousel', { description: 'Its status, slides, frames and layers. After a conversion, poll it until `videoStatus` is `ready`.' }),
  carousels('write', 'PATCH', C, 'update_carousel', 'Update a carousel', { description: 'Applies `ops` in order, all or none.', once: 'batchId' }),
  carousels('write', 'DELETE', C, 'delete_carousel', 'Delete a carousel', { description: 'Deletes its revisions and exports too. This cannot be undone.' }),
  carousels('write', 'PUT', `${C}/planned-day`, 'set_planned_day', 'Plan a day', { description: 'Puts the carousel on a day of the calendar, or takes it off with `null`. It posts nothing.' }),
  carousels('write', 'POST', `${C}/duplicate`, 'duplicate_carousel', 'Duplicate a carousel', { status: 201, once: 'batchId' }),
  carousels('read', 'GET', `${C}/revisions`, 'list_carousel_revisions', 'List revisions', { list: { items: 'revisions', cursor: 'before' } }),
  carousels('write', 'POST', `${C}/undo`, 'undo_carousel', 'Undo a change', { keeps: ['conflict'] }),
  carousels('write', 'POST', `${C}/redo`, 'redo_carousel', 'Redo a change', { keeps: ['conflict'] }),
  carousels('read', 'GET', `${C}/photos`, 'list_carousel_photos', 'List the photos of a carousel', { list: { items: 'photos' } }),
  carousels('write', 'POST', `${C}/video-stills`, 'cut_frame', 'Take stills from the source video', { hidden: ['timeMs'], required: ['timesMs'], status: 201 }),

  frames('write', 'POST', `${C}/frames`, 'create_frame', 'Create frames', { status: 201, once: 'batchId' }),
  frames('write', 'PATCH', `${C}/frames/{frameId}`, 'update_frame', 'Update a frame', { once: 'batchId' }),
  frames('write', 'POST', `${C}/frame-imports`, 'import_frames', 'Copy frames from another carousel', { status: 201, once: 'batchId' }),
  frames('read', 'POST', `${C}/frame-previews`, 'get_frame', 'Render frames as pictures', { description: 'Returns the pictures in `images`, in the order asked for. Changes nothing.', hidden: ['frameId', 'slide'], required: ['frames'], unkept: true }),

  comments('read', 'GET', `${C}/comments`, 'list_slide_comments', 'List slide comments', { list: { items: 'comments' } }),
  comments('write', 'POST', `${C}/comments`, 'add_slide_comment', 'Comment on a slide', { status: 201, once: 'commentId' }),
  comments('write', 'POST', `${C}/comment-replies`, 'reply_to_slide_comments', 'Reply to slide comments', { status: 201, description: 'Each reply takes a `messageId`, a UUID you make. Sending the same one again adds nothing.' }),
  comments('write', 'PUT', `${C}/comments/{commentId}/resolution`, 'resolve_slide_comment', 'Resolve or reopen a comment'),
  comments('write', 'POST', `${C}/comment-attachments`, 'request_slide_comment_attachments', 'Start uploads for a comment', { status: 201 }),
  comments('write', 'PATCH', `${C}/comment-messages/{messageId}`, 'edit_slide_comment', 'Edit a message', { description: 'Only one that an API key wrote.' }),
  comments('write', 'DELETE', `${C}/comment-messages/{messageId}`, 'delete_slide_comment', 'Delete a message', { description: 'Only one that an API key wrote. Deleting the first message deletes the comment.' }),

  exports_('write', 'POST', `${C}/exports`, 'export_carousel', 'Export a carousel', { description: 'Starts drawing the slides as JPEGs. Poll the export until its status leaves `rendering`.', status: 202, location: { path: '/exports', id: 'export.id' } }),
  exports_('read', 'GET', '/exports/{exportId}', 'get_export', 'Read an export', { description: 'Once ready, it has the URL of each image and of the zip. Download them with the same API key.' }),

  styles('read', 'GET', '/styles', 'list_styles', 'List styles', { list: { items: 'styles' } }),
  styles('write', 'POST', '/styles', 'create_style', 'Create a style', { status: 201, once: 'batchId', location: { path: '/styles', id: 'style.id' } }),
  styles('read', 'GET', '/styles/{styleId}', 'get_style', 'Read a style', { description: 'Its instructions and a page of its reference pictures, in `images`.' }),
  styles('write', 'PATCH', '/styles/{styleId}', 'update_style', 'Update a style', { description: '`failed` lists each step that did not apply.' }),
  styles('write', 'DELETE', '/styles/{styleId}', 'delete_style', 'Delete a style'),
  styles('write', 'POST', '/starter-styles', 'create_starter_styles', 'Add starter styles', { status: 201 }),

  uploads('read', 'GET', '/uploads', 'list_uploads', 'List uploads', { list: { items: 'uploads', cursor: 'cursor' }, hidden: ['carouselId'] }),
  uploads('write', 'POST', '/uploads', 'upload_media', 'Upload an image', { description: 'Takes the image as base64, or a public URL to fetch it from. For larger files, start a media upload.', status: 201, hidden: ['carouselId'] }),
  uploads('write', 'PATCH', '/uploads/{uploadId}', 'update_upload', 'Rename an upload'),
  uploads('read', 'GET', '/uploads/{uploadId}/file', 'get_upload_file', 'Read a file of an upload'),
  uploads('write', 'POST', '/upload-deletions', 'delete_uploads', 'Delete uploads', { description: 'Up to a batch of ids at once.' }),
  uploads('write', 'POST', '/media-uploads', 'request_media_upload', 'Start media uploads', { description: 'Returns a signed URL per file. Send each file there, then finalize.', status: 201, hidden: ['carouselId'] }),
  uploads('write', 'POST', '/media-uploads/finalize', 'finalize_media_upload', 'Finalize media uploads'),
  uploads('read', 'GET', '/photos', 'get_photo', 'Read photos as pictures', { description: 'Returns the pictures in `images`, in the order asked for.', hidden: ['photoId'], required: ['photoIds'] }),

  images('write', 'POST', '/image-generations', 'generate_image', 'Generate an image', { description: "Spends the brand's prepaid image wallet. Poll the generation until its status leaves `generating`.", status: 202, once: 'requestId', location: { path: '/image-generations', id: 'generationId' } }),
  images('read', 'GET', '/image-generations/{generationId}', 'get_image_generation', 'Read an image generation'),

  sources('read', 'GET', '/source-posts', 'list_convertible_posts', 'List synced posts', { description: 'Posts synced from the connected TikTok, Instagram and Facebook accounts.', list: { items: 'posts', cursor: 'before' } }),
  sources('write', 'POST', '/post-syncs', 'sync_posts', 'Sync posts', { description: 'Starts an import of posts and metrics. Poll the syncs until each is complete or failed.', status: 202 }),
  sources('read', 'GET', '/post-syncs', 'list_post_syncs', 'Read syncs', { list: { items: 'syncs' } }),
  sources('read', 'GET', '/conversions', 'list_conversions', 'List conversions', { list: { items: 'conversions', cursor: 'before' } }),
  sources('write', 'POST', '/conversions', 'convert_post', 'Convert a video to a carousel', {
    description: 'Makes a blank carousel, and downloads and transcribes the video in the background. Without an `Idempotency-Key`, it returns the newest carousel the video has. With a new one, it adds another.',
    status: 202,
    once: 'requestId',
    location: { path: '/conversions', id: 'conversionId' },
  }),
  sources('read', 'GET', '/conversions/{conversionId}', 'get_conversion', 'Read a conversion'),
  sources('read', 'GET', '/source-videos/{videoId}/transcript', 'get_transcript', 'Read a transcript', { description: 'Takes the `videoId` of a conversion or a carousel.' }),

  posts('read', 'GET', '/post-targets', 'list_post_targets', 'List accounts to post to', { description: 'The connected TikTok, Instagram and Facebook accounts, with what each takes of these files. Give `carouselId` or `mediaIds`.', list: { items: 'targets' } }),
  posts('read', 'GET', '/posts', 'list_posts', 'List posts', { description: 'Newest first. Posts that also go to a platform the API does not cover are left out.', list: { items: 'posts', cursor: 'cursor' }, hidden: ['carouselId'] }),
  posts('publish', 'POST', '/posts', 'schedule_post', 'Publish or schedule a post', { description: 'Posts at once unless you give `scheduledAt`. Send an `Idempotency-Key`, so that a retry never posts twice.', status: 201, once: 'batchId' }),
  posts('publish', 'PATCH', '/posts/{postId}', 'reschedule_post', 'Reschedule a post'),
  posts('publish', 'DELETE', '/posts/{postId}', 'cancel_scheduled_post', 'Cancel a scheduled post'),

  replies('read', 'GET', '/auto-replies', 'get_auto_replies', 'Read accounts and rules'),
  replies('read', 'GET', '/auto-replies/activity', 'list_auto_reply_activity', 'List activity', { list: { items: 'events', cursor: 'cursor' } }),
  replies('read', 'GET', '/auto-replies/posts', 'list_auto_reply_posts', 'List posts a rule can cover', { list: { items: 'posts', cursor: 'cursor' } }),
  replies('publish', 'POST', '/auto-reply-rules', 'create_auto_reply_rule', 'Create a rule', { status: 201 }),
  replies('read', 'GET', '/auto-reply-rules/{ruleId}', 'get_auto_reply_rule', 'Read a rule'),
  replies('publish', 'PUT', '/auto-reply-rules/{ruleId}', 'update_auto_reply_rule', 'Replace a rule'),
  replies('publish', 'PUT', '/auto-reply-rules/{ruleId}/status', 'set_auto_reply_rule_status', 'Turn a rule on or off'),
  replies('publish', 'DELETE', '/auto-reply-rules/{ruleId}', 'delete_auto_reply_rule', 'Delete a rule'),
  replies('read', 'GET', '/reply-events/{eventId}/public-reply', 'get_public_reply', 'Read a public reply'),
  replies('publish', 'POST', '/reply-events/{eventId}/public-reply', 'update_public_reply', 'Post or replace a public reply', {
    description: 'Posts a new comment, then deletes the old reply. Send an `Idempotency-Key`, so that a retry never posts twice.',
    keeps: ['uncertain', 'old_reply_left'],
  }),
  replies('publish', 'DELETE', '/reply-events/{eventId}/public-reply', 'delete_public_reply', 'Delete a public reply'),

  videos('read', 'GET', '/videos', 'list_videos', 'List videos', { list: { items: 'videos' } }),
  videos('write', 'POST', '/videos', 'create_video', 'Create a video', { status: 201, once: 'requestId', location: { path: '/videos', id: 'video.id' } }),
  videos('read', 'GET', V, 'get_video', 'Read a video'),
  videos('write', 'PATCH', V, 'update_video', 'Update a video'),
  videos('write', 'POST', `${V}/thumbnails`, 'create_video_thumbnail', 'Create a thumbnail board', { status: 201, once: 'requestId' }),
  videos('read', 'GET', `${V}/assets`, 'list_video_assets', 'List assets', { list: { items: 'assets' } }),
  videos('write', 'POST', `${V}/assets`, 'request_video_asset_upload', 'Start an asset upload', { status: 201 }),
  videos('read', 'GET', `${V}/drafts`, 'list_video_drafts', 'List drafts', { list: { items: 'drafts' } }),
  videos('write', 'POST', `${V}/drafts`, 'request_video_draft_upload', 'Start a draft upload', { status: 201, once: 'requestId' }),
  videos('write', 'POST', '/video-files/{type}/{fileId}/uploads', 'request_video_file_upload', 'Start a file upload again', { status: 201 }),
  videos('write', 'POST', '/video-files/{type}/{fileId}/finalize', 'finalize_video_upload', 'Finalize a file upload'),
  videos('read', 'GET', '/video-files/{type}/{fileId}/url', 'get_video_file_url', 'Read a download URL'),
  videos('write', 'DELETE', '/video-assets/{assetId}', 'delete_video_asset', 'Delete an asset'),
  videos('read', 'GET', `${V}/notifications`, 'get_notification_settings', 'Read your notifications'),
  videos('write', 'PUT', `${V}/notifications/{type}`, 'set_notification_email', 'Turn a notification email on or off', { description: 'For the owner of the key only.' }),
  // Who outside the team sees a video, with their addresses and the link itself, is a matter of publishing.
  videos('publish', 'GET', `${V}/sharing`, 'get_video_sharing', 'Read who can open the link'),
  videos('publish', 'PATCH', `${V}/sharing`, 'update_video_sharing', 'Change who can open the link'),
  videos('publish', 'POST', `${V}/sharing/link-replacements`, 'replace_video_link', 'Replace the link', { status: 201 }),
  videos('publish', 'POST', `${V}/sharing/people`, 'add_video_people', 'Add people by email'),
  videos('publish', 'PATCH', `${V}/sharing/people/{email}`, 'set_video_person_role', "Change a person's role"),
  videos('publish', 'DELETE', `${V}/sharing/people/{email}`, 'remove_video_person', 'Remove a person'),
  videos('publish', 'DELETE', `${V}/sharing/requests/{email}`, 'decline_video_access', 'Decline a request for access'),

  reviews('read', 'GET', `${V}/comments`, 'list_video_comments', 'List comments', { list: { items: 'comments' } }),
  reviews('write', 'POST', '/video-drafts/{draftId}/comments', 'create_video_comment', 'Comment on a draft', { status: 201, once: 'requestId' }),
  reviews('write', 'POST', '/video-comments/{commentId}/replies', 'create_video_comment_reply', 'Reply to a comment', { status: 201, once: 'requestId' }),
  reviews('write', 'POST', '/video-comments/{commentId}/attachments', 'request_video_comment_attachments', 'Start uploads for a comment', { status: 201 }),
  reviews('write', 'PUT', '/video-comments/{commentId}/resolution', 'set_video_comment_resolved', 'Resolve or reopen a comment'),
  reviews('write', 'PATCH', '/video-comments/{commentId}', 'edit_video_comment_reply', 'Edit a reply that waits'),
  reviews('write', 'DELETE', '/video-comments/{commentId}', 'delete_video_comment', 'Delete a comment'),
]

/** Whether a retry of this route's request can be told from a new one. */
export const takesIdempotencyKey = ({ method, unkept }: ApiRoute) => (method === 'POST' || method === 'PATCH') && !unkept

const segments = (path: string) => path.split('/').slice(1)
const PARAM = /^\{\w+\}$/

/** The `{param}` names of a path. */
export const pathParams = (path: string) => segments(path).filter((part) => PARAM.test(part)).map((part) => part.slice(1, -1))

/** A segment of a URL as text, or null when it is badly encoded. */
export function decodeSegment(segment: string): string | null {
  try {
    return decodeURIComponent(segment)
  } catch {
    return null
  }
}

/** The routes of a URL's path, by method, with its params decoded. A fixed segment wins over a param. Null when there are none. */
export function matchPath(path: string): { params: Record<string, string>; byMethod: Map<string, ApiRoute> } | null {
  const given = segments(path)
  const fixed = (route: ApiRoute) => segments(route.path).filter((part) => !PARAM.test(part)).length
  const fits = API_ROUTES.filter((route) => {
    const parts = segments(route.path)
    return parts.length === given.length && parts.every((part, i) => (PARAM.test(part) ? given[i] !== '' : part === given[i]))
  }).sort((a, b) => fixed(b) - fixed(a))
  const [best] = fits
  if (!best) return null
  // Decoded only now, so that a %2F in an id is no new segment.
  const params = segments(best.path).flatMap((part, i) => (PARAM.test(part) ? [[part.slice(1, -1), decodeSegment(given[i]!)] as const] : []))
  if (params.some(([, value]) => value === null)) return null
  return {
    params: Object.fromEntries(params) as Record<string, string>,
    byMethod: new Map(fits.filter((route) => route.path === best.path).map((route) => [route.method, route])),
  }
}
