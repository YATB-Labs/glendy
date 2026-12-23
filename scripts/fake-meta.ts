// A stand-in for Facebook Login for Business and the Graph API (Instagram accounts and Facebook Pages), for local
// development and verify:flow. Meta only redirects to registered https URLs, so the real one can't be used from
// localhost. Point META_AUTH_ORIGIN and META_GRAPH_ORIGIN in .dev.vars at it. Usage: npm run fake:meta
import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import { buffer } from 'node:stream/consumers'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'
import { FAKE_COVER } from './fake-tiktok.ts'

export const FAKE_META_PORT = Number(process.env.FAKE_PORT_BASE ?? 3100) + 2

// Instagram account ids are above Number.MAX_SAFE_INTEGER and are sent unquoted here, to prove they survive.
export const FAKE_INSTAGRAM_ACCOUNTS = {
  studio: { id: '17841400123456789', username: 'dana.studio', name: 'Dana Studio', biography: 'Studio vlogs', followers_count: 12_300, follows_count: 210, media_count: 30 },
  makes: { id: '17841400123456790', username: 'dana.makes', name: 'Dana Makes', biography: '', followers_count: 950, follows_count: 33, media_count: 3 },
} as const
export const FAKE_PAGES = {
  bakery: { id: '61550000000001', name: "Dana's Bakery", username: 'danasbakery', link: 'https://www.facebook.com/danasbakery', about: 'Fresh bread daily', followers_count: 5_400, fan_count: 5_100 },
} as const
type Asset = { kind: 'instagram'; key: keyof typeof FAKE_INSTAGRAM_ACCOUNTS } | { kind: 'page'; key: keyof typeof FAKE_PAGES }

/** The permissions each fake login configuration asks for, as in .dev.vars.example and docs/app-review/meta.md. Any
 *  other id is the Instagram view-and-post one. */
const BASIC = 'instagram_basic'
const INSIGHTS = 'instagram_manage_insights'
const PUBLISH = 'instagram_content_publish'
const COMMENTS = ['instagram_manage_comments', 'instagram_manage_messages']
export const FAKE_META_CONFIGS: Record<string, { pages: boolean; permissions: string[] }> = {
  'fake-instagram-view-config': { pages: false, permissions: [BASIC, INSIGHTS] },
  'fake-instagram-config': { pages: false, permissions: [BASIC, PUBLISH, INSIGHTS] },
  'fake-instagram-view-comments-config': { pages: false, permissions: [BASIC, INSIGHTS, ...COMMENTS] },
  'fake-instagram-view-publish-comments-config': { pages: false, permissions: [BASIC, PUBLISH, INSIGHTS, ...COMMENTS] },
  'fake-pages-config': { pages: true, permissions: ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts', 'business_management'] },
}
const ALL_PERMISSIONS = [...new Set(Object.values(FAKE_META_CONFIGS).flatMap((c) => c.permissions))]

const NEWEST = Date.UTC(2026, 10, 1)
const graphTime = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, '+0000')
const IG_TYPES = ['VIDEO', 'IMAGE', 'CAROUSEL_ALBUM'] as const

/** An Instagram account's media, newest first: a reel, an image and a carousel in turn, one a day. */
export function fakeInstagramMedia(key: keyof typeof FAKE_INSTAGRAM_ACCOUNTS, port = FAKE_META_PORT) {
  const { id, media_count } = FAKE_INSTAGRAM_ACCOUNTS[key]
  return Array.from({ length: media_count }, (_, i) => {
    const type = IG_TYPES[i % 3]
    const cover = `http://localhost:${port}/__fake/cover/${id}-${i}.png?oe=7FFFFFFF`
    return {
      id: `${id}${String(i).padStart(3, '0')}`,
      caption: `Post ${i}`,
      media_type: type,
      media_product_type: type === 'VIDEO' ? 'REELS' : 'FEED',
      permalink: `https://www.instagram.com/p/fake${id.slice(-4)}${i}/`,
      ...(type === 'VIDEO' ? { thumbnail_url: cover, media_url: `http://localhost:${port}/__fake/video.mp4` } : { media_url: cover }),
      timestamp: graphTime(NEWEST - i * 86_400_000),
      like_count: 10 * (i + 1),
      comments_count: i + 1,
    }
  })
}

/** A Page's published posts, newest first: a photo, a link, a text post and an album. */
export function fakePagePosts(key: keyof typeof FAKE_PAGES, port = FAKE_META_PORT) {
  const { id } = FAKE_PAGES[key]
  const kinds = ['photo', 'link', null, 'album'] as const
  return kinds.map((kind, i) => ({
    id: `${id}_${100 + i}`,
    permalink_url: `https://www.facebook.com/${id}/posts/${100 + i}`,
    created_time: graphTime(NEWEST - i * 86_400_000),
    message: `Page post ${i}`,
    ...(kind ? { attachments: { data: [{ media_type: kind }] } } : {}),
    ...(kind === 'photo' || kind === 'album' ? { full_picture: `http://localhost:${port}/__fake/cover/${id}-${i}.png` } : {}),
    ...(i === 0 ? { shares: { count: 3 } } : {}),
    reactions: { data: [], summary: { total_count: 5 * (i + 1) } },
    comments: { data: [], summary: { total_count: i } },
  }))
}

/** A Graph-style page of `items` starting after `after`. */
function paged<T extends { id: string }>(items: T[], after: string | null, limit: number) {
  const start = after ? items.findIndex((x) => x.id === after) + 1 : 0
  const data = items.slice(start, start + limit)
  const more = start + limit < items.length
  return {
    data,
    paging: {
      cursors: { before: data[0]?.id ?? '', after: data.at(-1)?.id ?? '' },
      ...(more ? { next: `https://graph.facebook.com/next?after=${data.at(-1)?.id}` } : {}),
    },
  }
}

/** Each post the fake published, with the bytes it fetched from the URL Glendy gave it, for verify:flow. */
export type FakeMetaPost = {
  kind: 'instagram_image' | 'instagram_reel' | 'instagram_carousel' | 'page_photo' | 'page_photos' | 'page_reel'
  accountId: string
  id: string
  caption: string
  /** The file fetched, or a carousel's or multi-photo post's first one. */
  bytes: Buffer
  contentType: string | null
  permalink: string
  /** A carousel's or multi-photo post's files in order, each with the URL Glendy gave for it. */
  items?: { url: string; kind: 'image' | 'video'; bytes: Buffer; contentType: string | null }[]
  /** An Instagram Reel's options as sent, with the cover image fetched from cover_url. */
  reel?: { thumbOffset: string | null; cover: { bytes: Buffer; contentType: string | null } | null; trialParams: string | null; shareToFeed: string | null }
  /** A Page Reel's thumbnail as POST /{video-id}/thumbnails sent it, or `refused` when the fake refused it. */
  thumbnail?: { bytes: Buffer; type: string; preferred: string | null } | 'refused'
}
export const FAKE_META_POSTS: FakeMetaPost[] = []

async function fetchMedia(url: string) {
  try {
    const response = await fetch(url, { redirect: 'error' })
    if (!response.ok) return null
    return { bytes: Buffer.from(await response.arrayBuffer()), contentType: response.headers.get('content-type') }
  } catch {
    return null
  }
}

const bareIds = (json: string) => json.replace(/"(id|recipient_id|video_id)":"(\d{16,})"/g, '"$1":$2')

/** What a fake Instagram comment needs. `parentId` makes it a reply. `idField`: Instagram Login delivers the comment's
 *  id as `id`, Unified Login's examples as `comment_id`. */
export type FakeComment = { accountId: string; mediaId: string; fromId: string; username?: string; text: string; parentId?: string; idField?: 'id' | 'comment_id' }
/** Everything the fake sent on an account's behalf, for verify:flow and the click-through page. */
export type FakeSend = {
  /** `link`: Ask first's second message, sent to the person who tapped. */
  kind: 'public' | 'private' | 'link'
  accountId: string
  commentId: string
  message: string
  id: string
  /** When it reached the fake. */
  at: number
  /** A private reply's recipient in the message thread. */
  recipientId?: string
  /** Ask first: the message's button, a postback (the first message) or a link. */
  button?: { type: 'postback'; title: string; payload: string } | { type: 'web_url'; title: string; url: string }
}
type Failure =
  | 'auth'
  | 'permission'
  | 'rate'
  | 'rate_transient'
  | 'temporary'
  | 'gone'
  | 'no_user'
  | 'failed'
  | 'lost'
  | 'window'
  | 'window_messenger'
  | 'already_replied'
  | 'already_replied_messenger'
  | 'messages_closed'
  | 'template'
const GRAPH_FAILURES: Record<Exclude<Failure, 'lost'>, { code: number; message: string; error_subcode?: number; is_transient?: boolean }> = {
  auth: { code: 190, message: 'Error validating access token: Session has expired' },
  permission: { code: 10, message: 'Application does not have permission for this action' },
  rate: { code: 613, message: 'Calls to this API have exceeded the rate limit.' },
  // A rate limit Meta also marks is_transient.
  rate_transient: { code: 4, message: '(#4) Application request limit reached', is_transient: true },
  // Meta's "try again later", which doesn't say whether the message went out.
  temporary: { code: 2, message: 'An unexpected error has occurred. Please retry your request later.', is_transient: true },
  // What Meta answered on 2026-12-22 for a comment and a commenter it could no longer find.
  gone: { code: 100, error_subcode: 33, message: 'Unsupported post request. Object does not exist, cannot be loaded due to missing permissions, or does not support this operation' },
  no_user: { code: 100, error_subcode: 2534014, message: 'The requested user cannot be found.' },
  failed: { code: 100, message: 'This request was refused' },
  window: { code: 100, error_subcode: 2534022, message: 'This message is sent outside of allowed window.' },
  // The Messenger Platform's answers, which graph.facebook.com may give instead.
  window_messenger: { code: 10, error_subcode: 2018278, message: '(#10) This message is sent outside of allowed window.' },
  already_replied: { code: 100, message: 'A private reply has already been sent for this comment.' },
  already_replied_messenger: { code: 10900, message: 'Activity already replied to' },
  messages_closed: { code: 10, message: 'This account does not allow access to messages.' },
  // A guess at a refused button: Meta documents private replies as text only. Not proven live.
  template: { code: 100, message: 'This account cannot use a button template for private replies' },
}

/** `webhook`: where and with which app secret the fake delivers signed Instagram webhooks (comments, and later taps). */
export function startFakeMeta(port = FAKE_META_PORT, webhook?: { appOrigin: string; appSecret: string }): Promise<Server> {
  const codes = new Map<string, { assets: Asset[]; permissions: string[] }>()
  const tokens = new Map<string, Asset[]>()
  // What each token was granted, and the app it was issued to, for debug_token and /me/permissions.
  const grants = new Map<string, { permissions: string[]; appId: string }>()
  let debugTokenDown = false
  // A grant lookup answers valid but lists nothing, as a system user token's might: debug_token, /me/permissions or both.
  let debugTokenEmpty = false
  let permissionsEmpty = false
  // Comments on the accounts' posts, every send, and a switch that makes the next send of a kind fail.
  const comments = new Map<string, FakeComment>()
  const deliveries = new Map<string, string>()
  const sends: FakeSend[] = []
  const nextFailure: Partial<Record<FakeSend['kind'] | 'delete', Failure>> = {}
  // By kind and comment: every such send fails.
  const alwaysFails = new Map<string, Failure>()
  // By kind and account: sends allowed per rolling hour, then 613.
  const hourlyLimit = new Map<string, number>()
  const refused: { kind: FakeSend['kind'] | 'delete'; commentId: string; at: number }[] = []
  // Ask first: who tapped which comment's button, so only they can get its link.
  const tapped = new Map<string, string>()
  let lastComment = 0
  const newCommentId = () => `18000000000000${String(++lastComment).padStart(4, '0')}`
  /** Posts a signed delivery to the app's webhook, as Meta does. Returns the app's status. */
  async function deliver(body: string, secret = webhook?.appSecret ?? '') {
    if (!webhook) throw new Error('startFakeMeta was started without a webhook target')
    const signature = 'sha256=' + createHmac('sha256', secret).update(body).digest('hex')
    const response = await fetch(new URL('/api/webhooks/instagram', webhook.appOrigin), {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature },
      body,
    })
    return response.status
  }
  function commentDelivery(id: string, c: FakeComment) {
    const value = { [c.idField ?? 'id']: id, text: c.text, from: { id: c.fromId, ...(c.username ? { username: c.username } : {}) }, media: { id: c.mediaId, media_product_type: 'FEED' }, ...(c.parentId ? { parent_id: c.parentId } : {}) }
    return JSON.stringify({ object: 'instagram', entry: [{ id: c.accountId, time: Math.floor(Date.now() / 1000), changes: [{ field: 'comments', value }] }] })
  }
  async function postComment(c: FakeComment) {
    const id = newCommentId()
    comments.set(id, c)
    const body = commentDelivery(id, c)
    deliveries.set(id, body)
    return { commentId: id, status: await deliver(body) }
  }
  /** The failure switched on for a send: the next one's is consumed, a comment's own and the hourly limit stay. */
  function failureFor(kind: FakeSend['kind'] | 'delete', accountId: string, commentId: string): Failure | undefined {
    const next = nextFailure[kind]
    delete nextFailure[kind]
    const limit = hourlyLimit.get(`${kind}:${accountId}`)
    const full = limit !== undefined && sends.filter((x) => x.kind === kind && x.accountId === accountId && x.at > Date.now() - 3_600_000).length >= limit
    const failure = next ?? alwaysFails.get(`${kind}:${commentId}`) ?? (full ? 'rate' : undefined)
    if (failure === 'rate' || failure === 'rate_transient') refused.push({ kind, commentId, at: Date.now() })
    return failure
  }

  // Comment auto-replies: each account's subscribed fields, and a switch that fails the next subscribe.
  const subscriptions = new Map<string, string>()
  let failNextSubscribe = false
  let failNextMedia = 0
  const newMedia: { accountId: string; item: ReturnType<typeof fakeInstagramMedia>[number] }[] = []
  // Posting: a switch that makes the next carousel container fail, as Instagram does for a post it refuses, and one that
  // refuses the next Page video thumbnail, as Graph does without pages_manage_engagement.
  let failNextCarousel = false
  let failNextThumbnail = false
  const revoked: Asset[][] = []
  type File = { url: string; bytes: Buffer; contentType: string | null }
  /** `item`: a child of a carousel, which can only be posted inside one. A carousel has its children's ids. */
  type Container = {
    igId: string
    kind: 'image' | 'video' | 'carousel'
    item: boolean
    caption: string
    file: File
    children?: string[]
    checks: number
    status: string
    reel?: FakeMetaPost['reel']
  }
  const containers = new Map<string, Container>()
  /** Reel upload sessions: the file Meta fetched once uploaded, the post once finished. */
  const reels = new Map<string, { pageId: string; file: File | null; post: FakeMetaPost | null; checks: number }>()
  /** Photos uploaded with published=false, not on the Page until a feed post attaches them. */
  const unpublished = new Map<string, { pageId: string; file: File; used: boolean }>()
  let lastId = 0
  // 18 digits, above Number.MAX_SAFE_INTEGER, like Graph's ids.
  const newId = () => `17900000000000${String(++lastId).padStart(4, '0')}`

  const json = (status: number, body: unknown) => ({ status, type: 'application/json', body: bareIds(JSON.stringify(body)) })
  const graphError = () => json(400, { error: { message: 'Invalid OAuth access token', type: 'OAuthException', code: 190, fbtrace_id: 'fake' } })

  async function handle(req: IncomingMessage) {
    const url = new URL(req.url ?? '/', `http://localhost:${port}`)
    const q = url.searchParams
    const path = url.pathname.replace(/^\/v\d+\.\d+/, '')
    // Graph takes POST parameters as a form body; a file upload as multipart, whose files go in `files`.
    const files = new Map<string, Blob>()
    if (req.method === 'POST') {
      const body = await buffer(req)
      const type = req.headers['content-type'] ?? ''
      if (type.startsWith('multipart/form-data')) {
        for (const [k, v] of await new Response(body, { headers: { 'content-type': type } }).formData()) {
          if (typeof v === 'string') q.set(k, v)
          else files.set(k, v)
        }
      } else for (const [k, v] of new URLSearchParams(body.toString())) q.set(k, v)
    }

    if (req.method === 'GET' && path === '/dialog/oauth') {
      const hidden = ['redirect_uri', 'state']
        .map((k) => `<input type="hidden" name="${k}" value="${escape(q.get(k) ?? '')}">`)
        .join('')
      const config = FAKE_META_CONFIGS[q.get('config_id') ?? ''] ?? FAKE_META_CONFIGS['fake-instagram-config']
      const choices = config.pages
        ? Object.entries(FAKE_PAGES).map(([k, p]) => `<label><input type="checkbox" name="page" value="${k}" checked> ${escape(p.name)}</label>`)
        : Object.entries(FAKE_INSTAGRAM_ACCOUNTS).map(([k, a]) => `<label><input type="checkbox" name="instagram" value="${k}"> @${a.username}</label>`)
      // Each permission the configuration asks for, on by default. Turning one off makes a partial grant.
      const permissions = config.permissions.map(
        (p) => `<label><input type="checkbox" name="permission" value="${p}" checked> ${p}</label>`,
      )
      return {
        status: 200,
        type: 'text/html',
        body: `<!doctype html><title>Fake Meta</title><h1>Fake Meta</h1><p>client_id: ${escape(q.get('client_id') ?? '')} config_id: ${escape(q.get('config_id') ?? '')}</p>
<form action="/__fake/decide">${hidden}<fieldset><legend>Share</legend>${choices.join('<br>')}</fieldset><fieldset><legend>Permissions</legend>${permissions.join('<br>')}</fieldset><button name="continue" value="1">Continue</button> <button name="cancel" value="1">Cancel</button></form>`,
      }
    }

    if (req.method === 'GET' && path === '/__fake/decide') {
      const back = new URL(q.get('redirect_uri') ?? '')
      back.searchParams.set('state', q.get('state') ?? '')
      if (q.get('cancel')) {
        back.searchParams.set('error', 'access_denied')
        back.searchParams.set('error_reason', 'user_denied')
        return { status: 302, location: back.toString() }
      }
      const code = `code-${crypto.randomUUID()}`
      codes.set(code, {
        assets: [
          ...q.getAll('instagram').map((key) => ({ kind: 'instagram', key }) as Asset),
          ...q.getAll('page').map((key) => ({ kind: 'page', key }) as Asset),
        ],
        // The consent page sends continue=1, so turning every permission off grants none. A test that skips the page
        // grants everything.
        permissions: q.has('permission') || q.has('continue') ? q.getAll('permission') : ALL_PERMISSIONS,
      })
      back.searchParams.set('code', code)
      return { status: 302, location: back.toString() }
    }

    // Test control: debug_token answers with an error until turned back on, to exercise the /me/permissions fallback;
    // empty=1 makes it list no permissions, and permissions-empty=1 does the same for /me/permissions. Each switch
    // changes only when given.
    if (req.method === 'POST' && path === '/__fake/debug-token') {
      if (q.has('down')) debugTokenDown = q.get('down') === '1'
      if (q.has('empty')) debugTokenEmpty = q.get('empty') === '1'
      if (q.has('permissions-empty')) permissionsEmpty = q.get('permissions-empty') === '1'
      return json(200, { down: debugTokenDown, empty: debugTokenEmpty, permissionsEmpty })
    }

    if (req.method === 'POST' && path === '/__fake/subscribed-apps') {
      failNextSubscribe = q.get('fail') === '1'
      return json(200, { failNext: failNextSubscribe })
    }
    if (req.method === 'GET' && path === '/__fake/subscriptions') return json(200, Object.fromEntries(subscriptions))
    if (req.method === 'DELETE' && path === '/__fake/subscriptions') {
      subscriptions.clear()
      return json(200, {})
    }

    if (req.method === 'GET' && path === '/debug_token') {
      const grant = grants.get(q.get('input_token') ?? '')
      if (debugTokenDown) return json(400, { error: { message: 'An unknown error occurred', type: 'OAuthException', code: 1, fbtrace_id: 'fake' } })
      if (!(q.get('access_token') ?? '').includes('|')) return graphError()
      // Like Graph, an invalid token's answer has no app_id.
      return json(200, { data: grant ? { app_id: grant.appId, type: 'SYSTEM_USER', is_valid: true, scopes: debugTokenEmpty ? [] : grant.permissions } : { is_valid: false, error: { code: 190, message: 'Invalid OAuth access token' } } })
    }

    if (req.method === 'GET' && path === '/me/permissions') {
      const grant = grants.get(q.get('access_token') ?? '')
      if (!grant) return graphError()
      return json(200, { data: permissionsEmpty ? [] : grant.permissions.map((permission) => ({ permission, status: 'granted' })) })
    }

    if (req.method === 'GET' && path === '/oauth/access_token') {
      const issued = codes.get(q.get('code') ?? '')
      if (!issued || !q.get('client_id') || !q.get('client_secret') || !q.get('redirect_uri')) {
        return json(400, { error: { message: 'Invalid verification code format.', type: 'OAuthException', code: 100, fbtrace_id: 'fake' } })
      }
      codes.delete(q.get('code') ?? '')
      const token = `EAAfake.${crypto.randomUUID()}`
      tokens.set(token, issued.assets)
      grants.set(token, { permissions: issued.permissions, appId: q.get('client_id') ?? '' })
      return json(200, { access_token: token, token_type: 'bearer' })
    }

    if (req.method === 'GET' && path === '/oauth/revoke') {
      const assets = tokens.get(q.get('revoke_token') ?? '')
      if (!assets || !q.get('client_id') || !q.get('client_secret') || q.get('access_token') !== q.get('revoke_token')) return graphError()
      tokens.delete(q.get('revoke_token') ?? '')
      grants.delete(q.get('revoke_token') ?? '')
      revoked.push(assets)
      return json(200, { success: 'true' })
    }

    if (req.method === 'GET' && path === '/__fake/revoked') return json(200, revoked)

    // Instagram comment controls, by query parameter: post a comment (signed webhook), deliver one again, make the next
    // send of a kind fail, read every send. GET /__fake/instagram is a page to do the same by hand.
    if (req.method === 'POST' && path === '/__fake/instagram/comment') {
      const c: FakeComment = {
        accountId: q.get('account') ?? FAKE_INSTAGRAM_ACCOUNTS.studio.id,
        mediaId: q.get('media') ?? '',
        fromId: q.get('from') ?? '17841499999999991',
        username: q.get('username') ?? undefined,
        text: q.get('text') ?? '',
        parentId: q.get('parent') ?? undefined,
        idField: q.get('field') === 'comment_id' ? 'comment_id' : 'id',
      }
      const posted = await postComment(c)
      if (q.get('back')) return { status: 303, location: q.get('back')! }
      return json(200, posted)
    }
    // A post published in the Instagram app just now, at the top of the account's media.
    if (req.method === 'POST' && path === '/__fake/instagram/publish') {
      const id = newId()
      const item = { ...fakeInstagramMedia('studio', port)[1], id, caption: q.get('caption') ?? '', permalink: `https://www.instagram.com/p/fake${id}/`, timestamp: graphTime(Math.ceil(Date.now() / 1000) * 1000) }
      newMedia.unshift({ accountId: q.get('account') ?? '', item })
      return json(200, { mediaId: id })
    }
    if (req.method === 'DELETE' && path === '/__fake/instagram/publish') {
      newMedia.length = 0
      return json(200, {})
    }
    if (req.method === 'POST' && path === '/__fake/instagram/fail-media') {
      // 2: Instagram is down; 4: its rate limit; 429: the same as a bare HTTP answer.
      failNextMedia = Number(q.get('code') ?? 2)
      return json(200, {})
    }
    if (req.method === 'POST' && path === '/__fake/instagram/redeliver') {
      const body = deliveries.get(q.get('comment') ?? '')
      if (!body) return json(404, {})
      return json(200, { status: await deliver(body, q.get('secret') ?? undefined) })
    }
    // Taps the button of the Ask first message sent for `comment`, as its recipient. format=changes delivers it as a
    // messaging_postbacks change instead of in messaging[]; mid=other reports another message id (as Instagram may);
    // recipient=none leaves recipient out; sender= taps as someone else.
    if (req.method === 'POST' && path === '/__fake/instagram/tap') {
      const sent = sends.find((x) => x.kind === 'private' && x.commentId === q.get('comment') && x.button?.type === 'postback')
      if (!sent?.button || sent.button.type !== 'postback' || !sent.recipientId) return json(404, {})
      const sender = q.get('sender') ?? sent.recipientId
      tapped.set(`${sent.accountId}:${sender}`, sent.commentId)
      const value = {
        sender: { id: sender },
        ...(q.get('recipient') === 'none' ? {} : { recipient: { id: sent.accountId } }),
        // Some subscriptions send the time as a string of seconds; messaging[] as milliseconds.
        timestamp: q.get('format') === 'changes' ? String(Math.floor(Date.now() / 1000)) : Date.now(),
        postback: { mid: q.get('mid') === 'other' ? `aWdfZAG1faWQtap${sends.length}` : sent.id, title: sent.button.title, payload: sent.button.payload },
      }
      const entry = { id: sent.accountId, time: Date.now(), ...(q.get('format') === 'changes' ? { changes: [{ field: 'messaging_postbacks', value }] } : { messaging: [value] }) }
      const status = await deliver(JSON.stringify({ object: 'instagram', entry: [entry] }))
      if (q.get('back')) return { status: 303, location: q.get('back')! }
      return json(200, { status })
    }
    if (req.method === 'POST' && path === '/__fake/instagram/fail-carousel') {
      failNextCarousel = true
      return json(200, { failNextCarousel })
    }
    if (req.method === 'POST' && path === '/__fake/facebook/fail-thumbnail') {
      failNextThumbnail = true
      return json(200, { failNextThumbnail })
    }
    if (req.method === 'POST' && path === '/__fake/instagram/fail') {
      // With comment=, every send of that kind for it fails, until failure is empty.
      const [send, failure, comment] = [q.get('send') as FakeSend['kind'] | 'delete', q.get('failure') as Failure, q.get('comment')]
      if (!comment) nextFailure[send] = failure
      else if (failure) alwaysFails.set(`${send}:${comment}`, failure)
      else alwaysFails.delete(`${send}:${comment}`)
      return json(200, nextFailure)
    }
    if (req.method === 'POST' && path === '/__fake/instagram/limit') {
      hourlyLimit.set(`${q.get('send')}:${q.get('account')}`, Number(q.get('max')))
      return json(200, {})
    }
    if (req.method === 'GET' && path === '/__fake/instagram/refused') return { status: 200, type: 'application/json', body: JSON.stringify(refused) }
    if (req.method === 'GET' && path === '/__fake/instagram/replies') {
      const up = [...comments].filter(([, c]) => c.parentId && c.fromId === c.accountId).map(([id, c]) => ({ id, commentId: c.parentId, message: c.text }))
      return { status: 200, type: 'application/json', body: JSON.stringify(up) }
    }
    // Exact JSON: the log is read by tests, not by the app, so its ids stay strings.
    if (req.method === 'GET' && path === '/__fake/instagram/sends') return { status: 200, type: 'application/json', body: JSON.stringify(sends) }
    if (req.method === 'GET' && path === '/__fake/instagram') {
      const media = fakeInstagramMedia('studio', port).slice(0, 6)
      const KIND = { public: 'Reply', private: 'Private message', link: 'Link message' }
      const rows = sends
        .map((x) => {
          const tap =
            x.button?.type === 'postback'
              ? ` <form method="post" action="/__fake/instagram/tap?comment=${x.commentId}&back=/__fake/instagram" style="display:inline"><button>Tap “${escape(x.button.title)}”</button></form>`
              : x.button?.type === 'web_url'
                ? ` [${escape(x.button.title)} → ${escape(x.button.url)}]`
                : ''
          const line = `${KIND[x.kind]}: ${escape(x.message)} (on ${x.commentId})`
          return `<li>${x.kind === 'public' && !comments.has(x.id) ? `<del>${line}</del> deleted` : line}${tap}</li>`
        })
        .join('')
      return {
        status: 200,
        type: 'text/html',
        body: `<!doctype html><meta charset="utf-8"><title>Fake Instagram</title><style>body{font:15px/1.6 system-ui,sans-serif;margin:32px}li{margin:6px 0}</style><h1>Fake Instagram: @${FAKE_INSTAGRAM_ACCOUNTS.studio.username}</h1>
<form method="post" action="/__fake/instagram/comment"><input type="hidden" name="back" value="/__fake/instagram">
<label>Post <select name="media">${media.map((m) => `<option value="${m.id}">${escape(m.caption)}</option>`).join('')}</select></label>
<label>From <input name="username" value="maya_k"></label> <label>Comment <input name="text" value="link please"></label>
<button>Comment</button></form><h2>Sent by glendy</h2><ul>${rows}</ul>`,
      }
    }

    if (req.method === 'GET' && (path.startsWith('/__fake/cover/') || path.startsWith('/__fake/avatar/'))) {
      return { status: 200, type: 'image/png', body: FAKE_COVER }
    }

    const assets = tokens.get(q.get('access_token') ?? '')
    const pageToken = q.get('access_token') ?? ''
    const limit = Number(q.get('limit') ?? 25)
    const fields = (q.get('fields') ?? '').split(',')
    const pick = (all: Record<string, unknown>) => Object.fromEntries(fields.filter((f) => f in all).map((f) => [f, all[f]]))
    const sharedInstagram = (id: string) =>
      Object.entries(FAKE_INSTAGRAM_ACCOUNTS).find(([k, a]) => a.id === id && assets?.some((s) => s.kind === 'instagram' && s.key === k))
    const sharedPage = (id: string) =>
      Object.entries(FAKE_PAGES).find(([k, p]) => p.id === id && assets?.some((s) => s.kind === 'page' && s.key === k))

    const comment = comments.get(path.slice(1))
    if (comment && (req.method === 'GET' || req.method === 'DELETE')) {
      const granted = grants.get(q.get('access_token') ?? '')?.permissions ?? []
      if (!sharedInstagram(comment.accountId) || !granted.includes('instagram_manage_comments')) return graphError()
      if (req.method === 'GET') return json(200, pick({ id: path.slice(1), text: comment.text }))
      const failure = failureFor('delete', comment.accountId, path.slice(1))
      if (failure && failure !== 'lost') return json(failure === 'auth' ? 401 : 400, { error: { ...GRAPH_FAILURES[failure], type: 'OAuthException', fbtrace_id: 'fake' } })
      comments.delete(path.slice(1))
      if (failure === 'lost') return { status: 502, type: 'text/plain', body: 'Bad gateway' }
      return json(200, { success: true })
    }
    const commentReplies = /^\/(\d+)\/replies$/.exec(path)
    if (req.method === 'POST' && commentReplies) {
      const commented = comments.get(commentReplies[1])
      if (!commented || !sharedInstagram(commented.accountId)) return graphError()
      const granted = grants.get(q.get('access_token') ?? '')?.permissions ?? []
      const failure = failureFor('public', commented.accountId, commentReplies[1]) ?? (granted.includes('instagram_manage_comments') ? undefined : 'permission')
      if (failure && failure !== 'lost') return json(failure === 'auth' ? 401 : 400, { error: { ...GRAPH_FAILURES[failure], type: 'OAuthException', fbtrace_id: 'fake' } })
      const message = q.get('message') ?? ''
      if (!message) return json(400, { error: { code: 100, message: 'Missing message', type: 'OAuthException' } })
      const id = newCommentId()
      sends.push({ kind: 'public', accountId: commented.accountId, commentId: commentReplies[1], message, id, at: Date.now() })
      // Like Instagram, the reply is a comment too, and its webhook arrives: from the account itself, under the comment.
      const reply: FakeComment = {
        accountId: commented.accountId,
        mediaId: commented.mediaId,
        fromId: commented.accountId,
        text: message,
        parentId: commentReplies[1],
        idField: commented.idField,
      }
      comments.set(id, reply)
      if (webhook) setTimeout(() => void deliver(commentDelivery(id, reply)).catch(() => undefined), 50)
      // The send happened, but its answer is lost: the app can't tell it worked.
      if (failure === 'lost') return { status: 502, type: 'text/plain', body: 'Bad gateway' }
      return json(200, { id })
    }

    // Private replies: one per comment, to its author, as the account. Graph takes the objects as JSON form fields.
    const messages = /^\/(\d+)\/messages$/.exec(path)
    if (req.method === 'POST' && messages) {
      const parse = (v: string | null) => {
        try {
          return JSON.parse(v ?? '') as Record<string, unknown>
        } catch {
          return null
        }
      }
      const recipient = parse(q.get('recipient'))
      const message = parse(q.get('message'))
      // A button template: { attachment: { type: 'template', payload: { template_type: 'button', text, buttons: [one] } } }.
      const template = (message?.attachment as { type?: string; payload?: { template_type?: string; text?: string; buttons?: FakeSend['button'][] } } | undefined)
        ?.payload
      const button = template?.template_type === 'button' && template.buttons?.length === 1 ? template.buttons[0] : undefined
      // Ask first's link: to the person who tapped, by their id, with a link button.
      if (typeof recipient?.id === 'string') {
        const commentId = tapped.get(`${messages[1]}:${recipient.id}`)
        if (!sharedInstagram(messages[1]) || !commentId) return json(400, { error: { code: 100, message: 'No matching user found', type: 'OAuthException' } })
        const failure = failureFor('link', messages[1], commentId)
        if (failure && failure !== 'lost') return json(failure === 'auth' ? 401 : 400, { error: { ...GRAPH_FAILURES[failure], type: 'OAuthException', fbtrace_id: 'fake' } })
        if (button?.type !== 'web_url' || !template?.text || !/^https:\/\//.test(button.url)) {
          return json(400, { error: { code: 100, message: 'Invalid link message', type: 'OAuthException' } })
        }
        const id = `aWdfZAG1faWQ${sends.length + 1}`
        sends.push({ kind: 'link', accountId: messages[1], commentId, message: template.text, id, at: Date.now(), recipientId: recipient.id, button })
        if (failure === 'lost') return { status: 502, type: 'text/plain', body: 'Bad gateway' }
        return json(200, { recipient_id: recipient.id, message_id: id })
      }
      const commentId = typeof recipient?.comment_id === 'string' ? recipient.comment_id : ''
      const commented = comments.get(commentId)
      if (!sharedInstagram(messages[1]) || !commented || commented.accountId !== messages[1]) {
        return json(400, { error: { code: 100, message: 'Invalid recipient', type: 'OAuthException' } })
      }
      const granted = grants.get(q.get('access_token') ?? '')?.permissions ?? []
      const already = sends.some((x) => x.kind === 'private' && x.commentId === commentId) ? 'already_replied' : undefined
      const switched = failureFor('private', messages[1], commentId)
      // The button refusal applies only to a message with a button; the text that follows goes through.
      const failure = (switched === 'template' && !button ? undefined : switched) ?? (granted.includes('instagram_manage_messages') ? already : 'permission')
      if (failure && failure !== 'lost') return json(failure === 'auth' ? 401 : 400, { error: { ...GRAPH_FAILURES[failure], type: 'OAuthException', fbtrace_id: 'fake' } })
      if (template && button?.type !== 'postback') return json(400, { error: { code: 100, message: 'Invalid button', type: 'OAuthException' } })
      const text = typeof message?.text === 'string' ? message.text : (template?.text ?? '')
      if (!text) return json(400, { error: { code: 100, message: 'Missing message text', type: 'OAuthException' } })
      // Instagram's id for the person in the thread: deliberately not the comment's from.id.
      const recipientId = `9${commented.fromId.slice(1)}`
      const id = `aWdfZAG1faWQ${sends.length + 1}`
      sends.push({ kind: 'private', accountId: commented.accountId, commentId, message: text, id, at: Date.now(), recipientId, ...(button ? { button } : {}) })
      if (failure === 'lost') return { status: 502, type: 'text/plain', body: 'Bad gateway' }
      return json(200, { recipient_id: recipientId, message_id: id })
    }

    const subscribe = /^\/(\d+)\/subscribed_apps$/.exec(path)
    if (req.method === 'POST' && subscribe) {
      if (!sharedInstagram(subscribe[1])) return graphError()
      const granted = grants.get(q.get('access_token') ?? '')?.permissions ?? []
      if (!granted.includes('instagram_manage_comments') || !granted.includes('instagram_manage_messages')) {
        return json(403, { error: { message: '(#10) Application does not have permission for this action', type: 'OAuthException', code: 10, fbtrace_id: 'fake' } })
      }
      if (failNextSubscribe) {
        failNextSubscribe = false
        return json(400, { error: { message: 'An unknown error occurred', type: 'OAuthException', code: 1, fbtrace_id: 'fake' } })
      }
      subscriptions.set(subscribe[1], q.get('subscribed_fields') ?? '')
      return json(200, { success: true })
    }

    const media = /^\/(\d+)\/media$/.exec(path)
    if (req.method === 'GET' && media) {
      if (failNextMedia) {
        const code = failNextMedia
        failNextMedia = 0
        if (code === 429) return { status: 429, type: 'text/plain', body: 'Too many requests' }
        return json(code === 2 ? 500 : 400, { error: { message: 'An unexpected error has occurred', type: 'OAuthException', code, fbtrace_id: 'fake' } })
      }
      const found = sharedInstagram(media[1])
      if (!found) return graphError()
      const items = [...newMedia.filter((p) => p.accountId === media[1]).map((p) => p.item), ...fakeInstagramMedia(found[0] as keyof typeof FAKE_INSTAGRAM_ACCOUNTS, port)]
      return json(200, paged(items, q.get('after'), limit))
    }
    const insights = /^\/(\d+)\/insights$/.exec(path)
    if (req.method === 'GET' && insights) {
      if (!assets) return graphError()
      const n = Number(insights[1].slice(-3)) + 1
      const metrics = (q.get('metric') ?? '').split(',')
      // Only the reels are shared to Facebook. Like Graph, the totals count Facebook too, and asking any other post for
      // facebook_views refuses the whole request.
      const facebook = IG_TYPES[(n - 1) % 3] === 'VIDEO' ? n : 0
      if (!facebook && metrics.includes('facebook_views')) {
        return json(400, { error: { message: 'Fatal', type: 'OAuthException', code: -1, error_subcode: 2207086, is_transient: false, fbtrace_id: 'fake' } })
      }
      const values = {
        views: 100 * n,
        reach: 80 * n,
        saved: n,
        shares: 2 * n,
        facebook_views: 30 * facebook,
        total_views: 100 * n + 30 * facebook,
        total_likes: 10 * n + facebook,
        total_comments: n + facebook,
      }
      return json(200, { data: metrics.map((name) => ({ name, period: 'lifetime', values: [{ value: values[name as keyof typeof values] ?? 0 }] })) })
    }
    // Page endpoints answer only to the Page's own token, which the system user token hands out.
    const pagePosts = /^\/(\d+)\/published_posts$/.exec(path)
    if (req.method === 'GET' && pagePosts) {
      const key = Object.entries(FAKE_PAGES).find(([, p]) => pageToken === `PAGEfake.${p.id}`)?.[0]
      if (!key || FAKE_PAGES[key as keyof typeof FAKE_PAGES].id !== pagePosts[1]) return graphError()
      // Like Graph, return only the requested top-level fields ("reactions.summary(...)" asks for "reactions").
      const wanted = new Set((q.get('fields') ?? '').split(/,(?![^{(]*[})])/).map((f) => f.split(/[.{]/)[0]))
      const posts = fakePagePosts(key as keyof typeof FAKE_PAGES, port).map((p) =>
        Object.fromEntries(Object.entries(p).filter(([k]) => wanted.has(k))),
      ) as ReturnType<typeof fakePagePosts>
      return json(200, paged(posts, q.get('after'), limit))
    }
    const fail = (code: number, subcode: number, message: string) =>
      json(400, { error: { message, type: 'OAuthException', code, error_subcode: subcode, fbtrace_id: 'fake' } })
    const igMedia = /^\/(\d+)\/media$/.exec(path)
    if (req.method === 'POST' && igMedia) {
      if (!sharedInstagram(igMedia[1])) return graphError()
      const mediaType = q.get('media_type')
      const item = q.get('is_carousel_item') === 'true'
      // Like Graph: a carousel item is a photo or a plain VIDEO, never a Reel or a carousel, and takes no caption,
      // share_to_feed or is_ai_generated; those belong on the carousel.
      if (item && (mediaType === 'REELS' || mediaType === 'CAROUSEL')) return fail(100, 2207023, 'The media type is unknown')
      if (item && ['caption', 'share_to_feed', 'is_ai_generated'].some((k) => q.has(k))) return fail(100, 0, 'Invalid parameter')
      if (mediaType === 'CAROUSEL') {
        if (failNextCarousel) {
          failNextCarousel = false
          return fail(100, 2207026, 'The post was refused')
        }
        const ids = (q.get('children') ?? '').split(',').filter(Boolean)
        if (ids.length < 2 || ids.length > 20 || new Set(ids).size !== ids.length) return fail(100, 2207028, 'A carousel takes 2 to 20 children')
        const children = ids.map((id) => containers.get(id))
        if (children.some((c) => !c || c.igId !== igMedia[1] || !c.item)) return fail(100, 2207089, 'A child is not a carousel item of this account')
        // Instagram makes the carousel from finished children only.
        if (children.some((c) => c?.status !== 'FINISHED')) return fail(9007, 2207027, 'Media ID is not available')
        const id = newId()
        containers.set(id, { igId: igMedia[1], kind: 'carousel', item: false, caption: q.get('caption') ?? '', file: children[0]!.file, children: ids, checks: 0, status: 'IN_PROGRESS' })
        return json(200, { id })
      }
      const reel = mediaType === 'REELS'
      // A plain VIDEO is only a carousel's video; a standalone one is a Reel.
      const video = reel || (item && mediaType === 'VIDEO')
      const mediaUrl = video ? q.get('video_url') : q.get('image_url')
      if (!mediaUrl || (!video && mediaType)) return fail(100, 2207023, 'The media type is unknown')
      const file = await fetchMedia(mediaUrl)
      if (!file) return fail(9004, 2207052, 'Media could not be fetched from this URI')
      if (!video && file.contentType !== 'image/jpeg') return fail(36001, 2207005, 'The image format is not supported')
      // Like Graph: trial_params only on a Reel; cover_url is fetched, and must be a JPEG.
      if (q.has('trial_params') && !reel) return fail(100, 0, 'Invalid parameter')
      const coverUrl = reel ? q.get('cover_url') : null
      const cover = coverUrl ? await fetchMedia(coverUrl) : null
      if (coverUrl && cover?.contentType !== 'image/jpeg') return fail(9004, 2207052, 'The cover could not be fetched from this URI')
      const options = reel ? { thumbOffset: q.get('thumb_offset'), cover, trialParams: q.get('trial_params'), shareToFeed: q.get('share_to_feed') } : undefined
      const id = newId()
      containers.set(id, { igId: igMedia[1], kind: video ? 'video' : 'image', item, caption: q.get('caption') ?? '', file: { ...file, url: mediaUrl }, checks: 0, status: 'IN_PROGRESS', reel: options })
      return json(200, { id })
    }
    const igPublish = /^\/(\d+)\/media_publish$/.exec(path)
    if (req.method === 'POST' && igPublish) {
      const container = containers.get(q.get('creation_id') ?? '')
      if (!sharedInstagram(igPublish[1]) || !container || container.igId !== igPublish[1]) return graphError()
      if (container.status !== 'FINISHED' || container.item) return fail(9007, 2207027, 'Media ID is not available')
      container.status = 'PUBLISHED'
      const id = newId()
      const kind = ({ video: 'instagram_reel', carousel: 'instagram_carousel', image: 'instagram_image' } as const)[container.kind]
      const permalink = `https://www.instagram.com/${container.kind === 'video' ? 'reel' : 'p'}/fake${id.slice(-4)}/`
      const items = container.children?.map((childId) => {
        const child = containers.get(childId)!
        return { kind: child.kind as 'image' | 'video', ...child.file }
      })
      FAKE_META_POSTS.push({ kind, accountId: container.igId, id, caption: container.caption, ...container.file, permalink, items, ...(container.reel ? { reel: container.reel } : {}) })
      return json(200, { id })
    }
    const pageMedia = /^\/(\d+)\/photos$/.exec(path)
    if (req.method === 'POST' && pageMedia) {
      if (pageToken !== `PAGEfake.${pageMedia[1]}`) return graphError()
      const file = await fetchMedia(q.get('url') ?? '')
      if (!file) return fail(324, 0, 'Unable to fetch the file from the URL')
      const id = newId()
      if (q.get('published') === 'false') {
        unpublished.set(id, { pageId: pageMedia[1], file: { ...file, url: q.get('url')! }, used: false })
        return json(200, { id })
      }
      const postId = `${pageMedia[1]}_${id}`
      FAKE_META_POSTS.push({ kind: 'page_photo', accountId: pageMedia[1], id: postId, caption: q.get('caption') ?? '', ...file, permalink: `https://www.facebook.com/${postId}` })
      return json(200, { id, post_id: postId })
    }
    // A Reel: start a session, upload the file to rupload (here, this server) by file_url, then finish to publish it.
    const videoReels = /^\/(\d+)\/video_reels$/.exec(path)
    if (req.method === 'POST' && videoReels) {
      const pageId = videoReels[1]
      if (pageToken !== `PAGEfake.${pageId}`) return graphError()
      if (q.get('upload_phase') === 'start') {
        const id = newId()
        reels.set(id, { pageId, file: null, post: null, checks: 0 })
        return json(200, { video_id: id, upload_url: `http://${req.headers.host}/video-upload/v27.0/${id}` })
      }
      const id = q.get('video_id') ?? ''
      const reel = reels.get(id)
      if (q.get('upload_phase') !== 'finish' || q.get('video_state') !== 'PUBLISHED') return fail(100, 0, 'Invalid parameter')
      if (!reel || reel.pageId !== pageId || !reel.file) return fail(100, 0, 'The video is not an uploaded Reel of this Page')
      reel.post ??= { kind: 'page_reel', accountId: pageId, id, caption: q.get('description') ?? '', ...reel.file, permalink: `https://www.facebook.com/reel/${id}/` }
      return json(200, { success: true })
    }
    // A Page video's thumbnail, as a JPEG file. The Reel must be published.
    const thumbnails = /^\/(\d+)\/thumbnails$/.exec(path)
    if (req.method === 'POST' && thumbnails) {
      const reel = reels.get(thumbnails[1])
      if (!reel?.post || pageToken !== `PAGEfake.${reel.pageId}`) return graphError()
      if (failNextThumbnail) {
        failNextThumbnail = false
        reel.post.thumbnail = 'refused'
        return fail(200, 0, 'Requires pages_manage_engagement permission to manage the object')
      }
      const source = files.get('source')
      if (!source) return fail(100, 0, 'Invalid parameter')
      reel.post.thumbnail = { bytes: Buffer.from(await source.arrayBuffer()), type: source.type, preferred: q.get('is_preferred') }
      return json(200, { success: true })
    }
    const upload = /^\/video-upload\/(?:v\d+\.\d+\/)?(\d+)$/.exec(url.pathname)
    if (req.method === 'POST' && upload) {
      const reel = reels.get(upload[1])
      if (!reel || req.headers.authorization !== `OAuth PAGEfake.${reel.pageId}`) return graphError()
      const fileUrl = String(req.headers.file_url ?? '')
      const file = await fetchMedia(fileUrl)
      if (!file) return fail(100, 0, 'Unable to fetch the file from file_url')
      reel.file = { ...file, url: fileUrl }
      return json(200, { success: true })
    }
    // A multi-photo post: attached_media[0..n] each name an unpublished photo of this Page, used once.
    const feed = /^\/(\d+)\/feed$/.exec(path)
    if (req.method === 'POST' && feed) {
      if (pageToken !== `PAGEfake.${feed[1]}`) return graphError()
      const ids: string[] = []
      for (let i = 0; q.has(`attached_media[${i}]`); i++) {
        try {
          ids.push(String(JSON.parse(q.get(`attached_media[${i}]`)!).media_fbid))
        } catch {
          return fail(100, 0, 'Invalid attached_media')
        }
      }
      // Graph documents code 100 "Invalid parameter" for a bad request and no subcodes; these are the fake's.
      if (ids.length === 0) return fail(100, 0, 'A multi-photo post takes at least one photo')
      const photos = ids.map((id) => unpublished.get(id))
      if (photos.some((p) => !p || p.pageId !== feed[1] || p.used) || new Set(ids).size !== ids.length) {
        return fail(100, 0, 'Invalid attached_media: a photo is not an unpublished photo of this Page')
      }
      for (const p of photos) p!.used = true
      const postId = `${feed[1]}_${newId()}`
      const items = photos.map((p) => ({ kind: 'image' as const, ...p!.file }))
      FAKE_META_POSTS.push({ kind: 'page_photos', accountId: feed[1], id: postId, caption: q.get('message') ?? '', ...photos[0]!.file, permalink: `https://www.facebook.com/${postId}`, items })
      return json(200, { id: postId })
    }
    const node = /^\/(\d+)$/.exec(path)?.[1] ?? ''
    const container = containers.get(node)
    if (req.method === 'GET' && container) {
      if (!sharedInstagram(container.igId)) return graphError()
      // A Reel, a carousel's video and a carousel take one more check to process, so the Workflow's polling is exercised.
      if (container.status === 'IN_PROGRESS' && (container.kind === 'image' || container.checks++ > 0)) container.status = 'FINISHED'
      return json(200, { status_code: container.status, status: container.status === 'FINISHED' ? 'Finished: Media has been uploaded and it is ready to be published.' : 'In Progress', id: node })
    }
    const published = FAKE_META_POSTS.find((p) => p.id === node && p.kind.startsWith('instagram'))
    if (req.method === 'GET' && published) {
      if (!sharedInstagram(published.accountId)) return graphError()
      return json(200, { permalink: published.permalink, id: node })
    }
    const reel = reels.get(node)
    if (req.method === 'GET' && reel) {
      if (pageToken !== `PAGEfake.${reel.pageId}`) return graphError()
      if (fields.includes('permalink_url')) return reel.post ? json(200, { permalink_url: new URL(reel.post.permalink).pathname, id: node }) : graphError()
      // A finished Reel takes one more check to process, so the Workflow's polling is exercised.
      if (!reel.post || reel.checks++ === 0) {
        const uploaded = reel.file ? 'complete' : 'not_started'
        return json(200, { status: { video_status: 'processing', uploading_phase: { status: uploaded }, publishing_phase: { status: 'not_started' } }, id: node })
      }
      if (!FAKE_META_POSTS.includes(reel.post)) FAKE_META_POSTS.push(reel.post)
      return json(200, { status: { video_status: 'ready', publishing_phase: { status: 'completed', publish_status: 'published' } }, id: node })
    }
    const pageNode = /^\/(\d+)$/.exec(path)
    if (req.method === 'GET' && pageNode && sharedPage(pageNode[1])) {
      const p = sharedPage(pageNode[1])![1]
      const picture = { data: { url: `http://${req.headers.host}/__fake/avatar/${p.id}.png` } }
      return json(200, { ...pick({ ...p, access_token: `PAGEfake.${p.id}` }), ...(fields.some((f) => f.startsWith('picture')) ? { picture } : {}) })
    }
    if (req.method === 'GET' && path === '/me/assigned_instagram_accounts') {
      if (!assets) return graphError()
      const data = assets.flatMap((a) => (a.kind === 'instagram' ? [{ id: FAKE_INSTAGRAM_ACCOUNTS[a.key].id }] : []))
      return json(200, { data, paging: { cursors: { before: 'b', after: 'a' } } })
    }
    if (req.method === 'GET' && path === '/me/accounts') {
      if (!assets) return graphError()
      const data = assets.flatMap((a) => {
        if (a.kind !== 'page') return []
        const p = FAKE_PAGES[a.key]
        return [{ ...p, picture: { data: { url: `http://${req.headers.host}/__fake/avatar/${p.id}.png` } } }]
      })
      return json(200, { data, paging: { cursors: { before: 'b', after: 'a' } } })
    }
    const account = Object.values(FAKE_INSTAGRAM_ACCOUNTS).find((a) => path === `/${a.id}`)
    if (req.method === 'GET' && account) {
      if (!assets?.some((a) => a.kind === 'instagram' && FAKE_INSTAGRAM_ACCOUNTS[a.key].id === account.id)) return graphError()
      const all: Record<string, unknown> = { ...account, profile_picture_url: `http://${req.headers.host}/__fake/avatar/${account.id}.png` }
      const fields = (q.get('fields') ?? '').split(',')
      return json(200, Object.fromEntries(fields.filter((f) => f in all).map((f) => [f, all[f]])))
    }

    return json(404, { error: { message: 'Unknown path', type: 'GraphMethodException', code: 100 } })
  }

  const server = createServer((req, res) => {
    handle(req)
      .then((r) => {
        res.writeHead(r.status, 'location' in r ? { location: r.location } : { 'content-type': r.type })
        res.end('body' in r ? r.body : undefined)
      })
      .catch((error: unknown) => {
        res.writeHead(500).end(String(error))
      })
  })
  return new Promise((resolve) => server.listen(port, () => resolve(server)))
}

const escape = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`)

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // Delivers webhooks to the local app, signed with its META_APP_SECRET from .dev.vars.
  const vars = parseEnv(readFileSync('.dev.vars', 'utf8')) as Record<string, string | undefined>
  await startFakeMeta(FAKE_META_PORT, { appOrigin: vars.BETTER_AUTH_URL ?? 'http://localhost:3000', appSecret: vars.META_APP_SECRET ?? '' })
  console.log(`Fake Meta on http://localhost:${FAKE_META_PORT}`)
}
