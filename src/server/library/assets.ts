// The brand media library: pictures a brand keeps to put on slides. Every function is an operation that takes the actor
// and checks the brand's ownership itself; the server functions, API routes and a future MCP tool are adapters.
import { env } from 'cloudflare:workers'
import { and, desc, eq, isNull, lt, or } from 'drizzle-orm'
import { z } from 'zod'
import { newId } from '#/lib/carousel-doc'
import { requireBrand } from '#/server/brands'
import { cursor, cursorOf, decode } from '#/server/carousel/cursor'
import { db } from '#/server/db/client'
import { BRAND_ASSET_KINDS, brandAsset } from '#/server/db/schema'

type Actor = { userId: string }

/** Where a brand's library asset is served, for the signed-in owner. */
export const brandAssetUrl = (brandId: string, assetId: string) => `/api/brands/${brandId}/assets/${assetId}/file`

const libraryKey = (brandId: string, assetId: string) => `brands/${brandId}/library/${assetId}`

const VIEW = {
  id: brandAsset.id,
  brandId: brandAsset.brandId,
  kind: brandAsset.kind,
  fileName: brandAsset.fileName,
  contentType: brandAsset.contentType,
  sizeBytes: brandAsset.sizeBytes,
  width: brandAsset.width,
  height: brandAsset.height,
  createdAt: brandAsset.createdAt,
}
type Row = Pick<typeof brandAsset.$inferSelect, keyof typeof VIEW>
export type BrandAssetView = Row & { url: string }
const view = (row: Row): BrandAssetView => ({ ...row, url: brandAssetUrl(row.brandId, row.id) })

export const listBrandAssetsInput = z.object({
  brandId: z.string().min(1),
  kind: z.enum(BRAND_ASSET_KINDS).optional(),
  cursor: cursor.optional(),
  limit: z.number().int().min(1).max(100).default(50),
})

/** The brand's ready, not removed assets, newest first, a page at a time. `next` is the cursor for the page after. */
export async function listBrandAssets(
  actor: Actor,
  input: z.input<typeof listBrandAssetsInput>,
): Promise<{ ok: true; assets: BrandAssetView[]; next: string | null } | { ok: false; error: 'not_found' }> {
  const { brandId, kind, cursor: after, limit } = listBrandAssetsInput.parse(input)
  if (!(await requireBrand(actor.userId, brandId))) return { ok: false, error: 'not_found' }
  const before = after ? decode(after) : undefined
  const rows = await db
    .select(VIEW)
    .from(brandAsset)
    .where(
      and(
        eq(brandAsset.brandId, brandId),
        isNull(brandAsset.deletedAt),
        eq(brandAsset.status, 'ready'),
        kind ? eq(brandAsset.kind, kind) : undefined,
        before ? or(lt(brandAsset.createdAt, before.at), and(eq(brandAsset.createdAt, before.at), lt(brandAsset.id, before.id))) : undefined,
      ),
    )
    .orderBy(desc(brandAsset.createdAt), desc(brandAsset.id))
    .limit(limit + 1)
  const page = rows.slice(0, limit)
  const last = page.at(-1)
  return { ok: true, assets: page.map(view), next: rows.length > limit && last ? cursorOf(last.createdAt, last.id) : null }
}

export const uploadBrandAssetInput = z.object({
  brandId: z.string().min(1),
  fileName: z.string().trim().min(1).max(255),
  contentType: z.string().min(1),
  bytes: z.instanceof(Uint8Array),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
})

/** Adds a picture to the brand's library, ready at once. Any image type is accepted; there is no size cap yet. */
export async function uploadBrandAsset(
  actor: Actor,
  input: z.infer<typeof uploadBrandAssetInput>,
): Promise<{ ok: true; asset: BrandAssetView } | { ok: false; error: 'not_found' | 'unsupported_type' | 'empty_file' }> {
  if (!(await requireBrand(actor.userId, input.brandId))) return { ok: false, error: 'not_found' }
  const contentType = input.contentType.split(';')[0].trim().toLowerCase()
  if (!/^image\/[a-z0-9.+-]+$/.test(contentType)) return { ok: false, error: 'unsupported_type' }
  if (input.bytes.byteLength === 0) return { ok: false, error: 'empty_file' }
  const id = newId('as')
  const r2Key = libraryKey(input.brandId, id)
  await env.MEDIA.put(r2Key, input.bytes, { httpMetadata: { contentType } })
  try {
    const [row] = await db
      .insert(brandAsset)
      .values({
        id,
        brandId: input.brandId,
        uploadedByUserId: actor.userId,
        kind: 'photo',
        origin: 'upload',
        status: 'ready',
        fileName: input.fileName,
        contentType,
        sizeBytes: input.bytes.byteLength,
        r2Key,
        width: input.width,
        height: input.height,
      })
      .returning(VIEW)
    return { ok: true, asset: view(row) }
  } catch (error) {
    await env.MEDIA.delete(r2Key).catch(() => {})
    throw error
  }
}

export const brandAssetInput = z.object({ brandId: z.string().min(1), assetId: z.string().min(1) })

const owned = (brandId: string, assetId: string) =>
  db
    .select({ deletedAt: brandAsset.deletedAt })
    .from(brandAsset)
    .where(and(eq(brandAsset.id, assetId), eq(brandAsset.brandId, brandId)))
    .get()

/**
 * Takes an asset out of the library. It stays in storage and in the carousels that show it. Removing a removed asset is
 * a no-op.
 */
export async function removeBrandAsset(actor: Actor, input: z.infer<typeof brandAssetInput>): Promise<{ ok: true } | { ok: false; error: 'not_found' }> {
  if (!(await requireBrand(actor.userId, input.brandId))) return { ok: false, error: 'not_found' }
  if (!(await owned(input.brandId, input.assetId))) return { ok: false, error: 'not_found' }
  await db
    .update(brandAsset)
    .set({ deletedAt: new Date() })
    .where(and(eq(brandAsset.id, input.assetId), eq(brandAsset.brandId, input.brandId), isNull(brandAsset.deletedAt)))
  return { ok: true }
}

/** Puts a removed asset back in the library. Restoring one that is not removed is a no-op. */
export async function restoreBrandAsset(actor: Actor, input: z.infer<typeof brandAssetInput>): Promise<{ ok: true } | { ok: false; error: 'not_found' }> {
  if (!(await requireBrand(actor.userId, input.brandId))) return { ok: false, error: 'not_found' }
  if (!(await owned(input.brandId, input.assetId))) return { ok: false, error: 'not_found' }
  await db
    .update(brandAsset)
    .set({ deletedAt: null })
    .where(and(eq(brandAsset.id, input.assetId), eq(brandAsset.brandId, input.brandId)))
  return { ok: true }
}

/** Where a ready asset lives in R2. A removed asset still answers, so a carousel that shows it renders. */
export async function brandAssetFile(actor: Actor, input: z.infer<typeof brandAssetInput>) {
  if (!(await requireBrand(actor.userId, input.brandId))) return { ok: false, error: 'not_found' } as const
  const row = await db
    .select({ key: brandAsset.r2Key, contentType: brandAsset.contentType })
    .from(brandAsset)
    .where(and(eq(brandAsset.id, input.assetId), eq(brandAsset.brandId, input.brandId), eq(brandAsset.status, 'ready')))
    .get()
  return row ? ({ ok: true, ...row } as const) : ({ ok: false, error: 'not_found' } as const)
}
