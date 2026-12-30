import { env } from 'cloudflare:workers'
import { createFileRoute } from '@tanstack/react-router'
import { CHANGELOG_DRAFT_R2_PREFIX } from '#/lib/changelog'
import { isInternalAdminEmail } from '#/server/internal-admin'
import { r2FileResponse } from '#/server/r2-file'
import { verifiedUserFromHeaders } from '#/server/session'

const deny = () => new Response('Not found', { status: 404, headers: { 'cache-control': 'private, no-store' } })

function draftKey(splat: string | undefined) {
  if (!splat || splat.includes('..') || splat.includes('\\') || splat.startsWith('/') || splat.includes('\0')) return null
  return `${CHANGELOG_DRAFT_R2_PREFIX}${splat}`
}

async function serve({ params, request }: { params: { _splat?: string }; request: Request }) {
  const key = draftKey(params._splat)
  if (!key) return deny()
  const user = await verifiedUserFromHeaders(request.headers)
  if (!isInternalAdminEmail(user?.email)) return deny()
  const headers = new Headers({ 'cache-control': 'private, no-store' })
  return (await r2FileResponse(env.MEDIA, key, request.headers.get('range'), headers)) ?? deny()
}

// Unpublished changelog images. Not under /site/, which is public and cached for a year.
export const Route = createFileRoute('/changelog-draft-media/$')({
  server: {
    handlers: {
      GET: serve,
      HEAD: serve,
    },
  },
})
