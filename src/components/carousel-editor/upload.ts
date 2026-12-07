// The editor's photo uploads (docs/design/carousel-boards.md, PR 12): a file of the creator's own, saved as a photo of the
// board through the photo route, which a new image layer then shows.
import { z } from 'zod'
import { photoUrl } from '#/components/carousel-slide'
import { siteConfig } from '#/lib/site'
import { refusal } from '#/lib/styles'

export const UPLOAD_ACCEPT = 'image/jpeg,image/png,image/webp'

const UPLOAD_ERRORS = ['not_found', 'unsupported_type', 'too_large', 'signed_out', 'network'] as const
type UploadError = (typeof UPLOAD_ERRORS)[number]

export const UPLOAD_ERROR_COPY: Record<UploadError, string> = {
  not_found: 'This board is gone. It may have been deleted.',
  unsupported_type: `${siteConfig.name} reads JPEG, PNG and WebP. Save the photo as one of those and add it again.`,
  too_large: 'That photo is over 10 MB. Try a smaller one.',
  signed_out: "You're signed out. Reload the page, sign in, and add the photo again.",
  network: `${siteConfig.name} couldn't upload that photo. Try again.`,
}

const Uploaded = z.union([
  z.object({ ok: z.literal(true), photo: z.object({ id: z.string(), width: z.number(), height: z.number() }) }),
  z.object({ ok: z.literal(false), error: z.enum(UPLOAD_ERRORS) }),
])

/** Uploads `file` as the board's photo `photoId`, refusing a wrong type or size before sending anything. */
export async function uploadPhoto(boardId: string, photoId: string, file: File): Promise<z.infer<typeof Uploaded>> {
  const refused = refusal({ type: file.type, size: file.size })
  if (refused) return { ok: false, error: refused }
  const response = await fetch(photoUrl(boardId, photoId), { method: 'POST', headers: { 'content-type': file.type }, body: file }).catch(() => null)
  // The route answers a missing session with a 401, which is not a missing board.
  if (response?.status === 401) return { ok: false, error: 'signed_out' }
  const body = Uploaded.safeParse(await response?.json().catch(() => null))
  return body.success ? body.data : { ok: false, error: 'network' }
}
