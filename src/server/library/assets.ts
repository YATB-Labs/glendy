// The brand media library: pictures a brand keeps to put on slides, and the videos and files on its comments (./files.ts). Every function is an operation that takes the actor
// and checks the brand's ownership itself; the server functions, API routes and a future MCP tool are adapters.
import { env } from 'cloudflare:workers'
import { and, asc, desc, eq, gt, inArray, lt, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import { newId } from '#/lib/carousel-doc'
import { imageSize, MAX_IMAGE_BYTES } from '#/lib/styles'
import { storyboardPath, uploadPath } from '#/lib/uploads'
import { requireBrand, memberOf } from '#/server/brands'
import { cursor, cursorOf, decode } from '#/server/carousel/cursor'
import { deleteAll } from '#/server/carousel/keys'
import { dropParts } from '#/server/videos/files'
import { db } from '#/server/db/client'
import { embedTexts } from '#/server/carousel/ai'
import { BRAND_ASSET_KINDS, brand, brandAsset, brandAssetAnalysis, brandAssetStoryboard, brandAssetTranscript, carousel, carouselPhoto } from '#/server/db/schema'
import { readImageForModel, type ImageReadError, type ModelImage } from '#/server/images'
import { displayName, reindexAsset, smallKey, startAnalysis, storyboardPrefix } from './analysis'

type Actor = { userId: string }

export const libraryKey = (brandId: string, assetId: string) => `brands/${brandId}/library/${assetId}`

/**
 * A carousel uses an upload when its document holds the id of a photo copied from it (./carousel/library-photos.ts).
 * Read as a join condition between `carousel` and `carousel_photo`, it feeds the filter, the count and the list of "used in".
 */
const usesPhoto = sql`${carousel.conversionId} = ${carouselPhoto.conversionId} and instr(${carousel.doc}, '"' || ${carouselPhoto.id} || '"') > 0`
const usedIn = (used: 'any' | 'used' | 'unused') =>
  used === 'any' ? undefined : sql`${used === 'unused' ? sql`not exists` : sql`exists`} (select 1 from ${carousel} join ${carouselPhoto} on ${usesPhoto} where ${carouselPhoto.assetId} = ${brandAsset.id})`

/** The carousels that use the upload, newest first. */
async function carouselsUsing(assetId: string) {
  return db
    .selectDistinct({ id: carousel.id, conversionId: carousel.conversionId, title: carousel.title, createdAt: carousel.createdAt })
    .from(carousel)
    .innerJoin(carouselPhoto, usesPhoto)
    .where(eq(carouselPhoto.assetId, assetId))
    .orderBy(desc(carousel.createdAt), desc(carousel.id))
    .then((rows) => rows.map(({ id, conversionId, title }) => ({ id, conversionId, title })))
}

const VIEW = {
  id: brandAsset.id,
  brandId: brandAsset.brandId,
  kind: brandAsset.kind,
  name: brandAsset.name,
  nameSource: brandAsset.nameSource,
  fileName: brandAsset.fileName,
  contentType: brandAsset.contentType,
  sizeBytes: brandAsset.sizeBytes,
  width: brandAsset.width,
  height: brandAsset.height,
  durationMs: brandAsset.durationMs,
  createdAt: brandAsset.createdAt,
  hasSmallCopy: brandAsset.thumbnailR2Key,
  // Null for an asset uploaded before analysis existed.
  analysis: brandAssetAnalysis.status,
  description: brandAssetAnalysis.description,
  tags: brandAssetAnalysis.tags,
  carouselCount: sql<number>`(select count(distinct ${carousel.id}) from ${carousel} join ${carouselPhoto} on ${usesPhoto} where ${carouselPhoto.assetId} = ${brandAsset.id})`,
}
const selectView = () => db.select(VIEW).from(brandAsset).leftJoin(brandAssetAnalysis, eq(brandAssetAnalysis.assetId, brandAsset.id))
type Row = NonNullable<Awaited<ReturnType<ReturnType<typeof selectView>['get']>>>
/**
 * An asset as clients see it. `name` is what to show (see `displayName`), `analysis` whether Glendy is still naming and
 * indexing it (`queued`, `working`) or done (`ready`, `failed`), and `thumbnailUrl` its small copy, or the picture itself.
 * A video has none until its frame is cut, and any other file never has one.
 */
export type BrandAssetView = Omit<Row, 'hasSmallCopy' | 'name'> & { name: string; url: string; thumbnailUrl: string | null }
const view = ({ hasSmallCopy, ...row }: Row): BrandAssetView => ({
  ...row,
  name: displayName(row.name, row.fileName),
  url: uploadPath(row.brandId, row.id),
  thumbnailUrl: hasSmallCopy || row.kind === 'photo' ? uploadPath(row.brandId, row.id, Boolean(hasSmallCopy)) : null,
})

/** The most assets one page of listBrandAssets reads. */
export const MAX_ASSET_PAGE = 100

const SORTS = ['newest', 'oldest'] as const
const USED = ['any', 'used', 'unused'] as const

export const listBrandAssetsInput = z.object({
  brandId: z.string().min(1),
  kind: z.enum(BRAND_ASSET_KINDS).optional(),
  cursor: cursor.optional(),
  limit: z.number().int().min(1).max(MAX_ASSET_PAGE).default(50),
  sort: z.enum(SORTS).default('newest'),
  used: z.enum(USED).default('any'),
})

/** The brand's ready assets, newest first or oldest first, a page at a time. `next` is the cursor for the page after. */
export async function listBrandAssets(
  actor: Actor,
  input: z.input<typeof listBrandAssetsInput>,
): Promise<{ ok: true; assets: BrandAssetView[]; next: string | null } | { ok: false; error: 'not_found' }> {
  const { brandId, kind, cursor: after, limit, sort, used } = listBrandAssetsInput.parse(input)
  if (!(await requireBrand(actor, brandId))) return { ok: false, error: 'not_found' }
  const from = after ? decode(after) : undefined
  const newest = sort === 'newest'
  const [past, order] = newest ? [lt, desc] : [gt, asc]
  const rows = await selectView()
    .where(
      and(
        eq(brandAsset.brandId, brandId),
        eq(brandAsset.status, 'ready'),
        kind ? eq(brandAsset.kind, kind) : undefined,
        usedIn(used),
        from ? or(past(brandAsset.createdAt, from.at), and(eq(brandAsset.createdAt, from.at), past(brandAsset.id, from.id))) : undefined,
      ),
    )
    .orderBy(order(brandAsset.createdAt), order(brandAsset.id))
    .limit(limit + 1)
  const page = rows.slice(0, limit)
  const last = page.at(-1)
  return { ok: true, assets: page.map(view), next: rows.length > limit && last ? cursorOf(last.createdAt, last.id) : null }
}

export const MAX_BRAND_ASSET_BYTES = MAX_IMAGE_BYTES

export const uploadBrandAssetInput = z.object({
  brandId: z.string().min(1),
  fileName: z.string().trim().min(1).max(255),
  contentType: z.string().min(1),
  bytes: z.instanceof(Uint8Array),
  name: z.string().trim().min(1).max(120).optional(),
  width: z.number().int().positive().optional(),
  height: z.number().int().positive().optional(),
})

/** A new library row, as every upload path writes it. `status` says whether its picture is in R2 yet. */
export function brandAssetRow(
  actor: Actor,
  input: { id?: string; brandId: string; fileName: string; contentType: string; sizeBytes: number; name?: string | null; width?: number; height?: number },
  status: 'uploading' | 'ready',
) {
  const id = input.id ?? newId('as')
  return {
    id,
    brandId: input.brandId,
    uploadedByUserId: actor.userId,
    kind: 'photo' as const,
    origin: 'upload' as const,
    status,
    name: input.name,
    nameSource: input.name ? ('user' as const) : undefined,
    fileName: input.fileName,
    contentType: input.contentType,
    sizeBytes: input.sizeBytes,
    r2Key: libraryKey(input.brandId, id),
    width: input.width,
    height: input.height,
  }
}

/**
 * Adds a picture to the brand's library, ready at once, and starts Glendy's analysis of it, which names it when its file
 * name says nothing and makes it searchable. Any raster image type (excluding SVG) up to 10 MiB is accepted.
 */
export async function uploadBrandAsset(
  actor: Actor,
  input: z.infer<typeof uploadBrandAssetInput>,
): Promise<{ ok: true; asset: BrandAssetView } | { ok: false; error: 'not_found' | 'unsupported_type' | 'empty_file' | 'too_large' }> {
  if (!(await requireBrand(actor, input.brandId))) return { ok: false, error: 'not_found' }
  const contentType = input.contentType.split(';')[0].trim().toLowerCase()
  if (contentType === 'image/svg+xml' || !/^image\/[a-z0-9.+-]+$/.test(contentType)) return { ok: false, error: 'unsupported_type' }
  if (input.bytes.byteLength === 0) return { ok: false, error: 'empty_file' }
  if (input.bytes.byteLength > MAX_BRAND_ASSET_BYTES) return { ok: false, error: 'too_large' }
  const detected = input.width === undefined && input.height === undefined ? imageSize(input.bytes, contentType) : null
  const width = input.width ?? detected?.width
  const height = input.height ?? detected?.height
  const values = brandAssetRow(actor, { ...input, contentType, sizeBytes: input.bytes.byteLength, width, height }, 'ready')
  const { id, r2Key } = values
  await env.MEDIA.put(r2Key, input.bytes, { httpMetadata: { contentType } })
  try {
    await db.insert(brandAsset).values(values)
  } catch (error) {
    await env.MEDIA.delete(r2Key).catch(() => {})
    throw error
  }
  await startAnalysis(id)
  const row = await selectView().where(eq(brandAsset.id, id)).get()
  if (!row) throw new Error(`the asset just added is missing: ${id}`)
  return { ok: true, asset: view(row) }
}

// shortcut: a fixed cut-off for bge-m3 cosine scores. A related query scored 0.57 and an unrelated one 0.33 on a real
// screenshot; tune it on real libraries, or rerank instead.
const MIN_SCORE = 0.45
/** The most matches one search returns. A vector query has no next page. */
export const MAX_ASSET_MATCHES = 50

export const searchBrandAssetsInput = z.object({
  brandId: z.string().min(1),
  query: z.string().trim().min(1).max(200),
  kind: z.enum(BRAND_ASSET_KINDS).optional(),
  limit: z.number().int().min(1).max(MAX_ASSET_MATCHES).default(30),
  used: z.enum(USED).default('any'),
})

/**
 * The brand's library assets that best match a search, by meaning, best first: the query is embedded and compared with
 * each analyzed asset's name and what Glendy saw in it. Assets not analyzed yet aren't found.
 */
export async function searchBrandAssets(
  actor: Actor,
  input: z.input<typeof searchBrandAssetsInput>,
): Promise<{ ok: true; assets: BrandAssetView[] } | { ok: false; error: 'not_found' }> {
  const { brandId, query, kind, limit, used } = searchBrandAssetsInput.parse(input)
  if (!(await requireBrand(actor, brandId))) return { ok: false, error: 'not_found' }
  const [vector] = await embedTexts([query])
  // The index doesn't know kinds, so a search for one asks for the most matches Vectorize gives and keeps its own.
  const { matches } = await env.ASSET_INDEX.query(vector, { topK: kind ? 100 : limit, namespace: brandId })
  const scores = new Map(matches.filter((m) => m.score >= MIN_SCORE).map((m) => [m.id, m.score]))
  if (scores.size === 0) return { ok: true, assets: [] }
  const rows = await selectView().where(
    and(eq(brandAsset.brandId, brandId), sql`${brandAsset.id} IN (SELECT value FROM json_each(${JSON.stringify([...scores.keys()])}))`, eq(brandAsset.status, 'ready'), kind && eq(brandAsset.kind, kind), usedIn(used)),
  )
  const score = (id: string) => scores.get(id) ?? 0
  return { ok: true, assets: rows.sort((a, b) => score(b.id) - score(a.id)).slice(0, limit).map(view) }
}

export const brandAssetInput = z.object({ brandId: z.string().min(1), assetId: z.string().min(1) })

/** The actor's library assets among `ids`, whatever their status, optionally only in one brand. Someone else's are left out. */
const ownedAssets = (actor: Actor, ids: string[], brandId?: string) =>
  db
    .select({ id: brandAsset.id, brandId: brandAsset.brandId, kind: brandAsset.kind, r2Key: brandAsset.r2Key, uploadId: brandAsset.uploadId, sizeBytes: brandAsset.sizeBytes })
    .from(brandAsset)
    .innerJoin(brand, eq(brand.id, brandAsset.brandId))
    // As one parameter: D1 takes 100, and a deletion alone can name 100 ids.
    .where(and(sql`${brandAsset.id} IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`, memberOf(actor), brandId ? eq(brandAsset.brandId, brandId) : undefined))

export const renameUploadInput = z.object({
  uploadId: z.string().min(1).describe('Upload id (e.g. from list_uploads).'),
  brandId: z.string().min(1).optional().describe('Optional brand id to scope the lookup.'),
  name: z.string().trim().min(1).max(120).describe('The new name.'),
})

/** Names an upload as the creator chose. Glendy never renames it after this, and search finds it by the new name. */
export async function renameUpload(actor: Actor, raw: z.input<typeof renameUploadInput>): Promise<{ ok: true } | { ok: false; error: 'not_found' }> {
  const input = renameUploadInput.parse(raw)
  const [found] = await ownedAssets(actor, [input.uploadId], input.brandId)
  if (!found) return { ok: false, error: 'not_found' }
  await db.update(brandAsset).set({ name: input.name, nameSource: 'user' }).where(eq(brandAsset.id, found.id))
  // The name is saved either way; a vector that keeps the old name still finds the asset by what it shows.
  await reindexAsset(found.id).catch((error: unknown) => console.error('Indexing a renamed asset failed', { assetId: found.id, detail: String(error).slice(0, 500) }))
  return { ok: true }
}

export const renameBrandAssetInput = brandAssetInput.extend({ name: z.string().trim().min(1).max(120) })

export const renameBrandAsset = (actor: Actor, raw: z.input<typeof renameBrandAssetInput>) => {
  const { assetId, ...input } = renameBrandAssetInput.parse(raw)
  return renameUpload(actor, { ...input, uploadId: assetId })
}

export const deleteBrandAssetsInput = z.object({
  assetIds: z.array(z.string().min(1)).min(1).max(100),
  brandId: z.string().min(1).optional(),
})

/**
 * Deletes assets for good: their search vectors, files, small copies and storyboards in R2, and their rows with the
 * analyses, which takes them off comments too. The
 * vectors and files go first, so a failure leaves the assets listed for another try instead of orphaned. An id that is
 * gone, or isn't the actor's, is `missing`, so a repeat is not an error.
 */
export async function deleteBrandAssets(actor: Actor, raw: z.input<typeof deleteBrandAssetsInput>): Promise<{ ok: true; deleted: string[]; missing: string[] }> {
  const { assetIds, brandId } = deleteBrandAssetsInput.parse(raw)
  const ids = [...new Set(assetIds)]
  const rows = await ownedAssets(actor, ids, brandId)
  if (rows.length > 0) {
    const found = rows.map((r) => r.id)
    // shortcut: an analysis still running when the asset is deleted can write its small copy or vector afterwards. Both
    // are unreachable (search loads rows from D1); sweep them if storage cost ever matters.
    await env.ASSET_INDEX.deleteByIds(found)
    await env.MEDIA.delete(rows.flatMap((r) => [r.r2Key, smallKey(r.r2Key)]))
    for (const r of rows) {
      if (r.kind === 'video') await deleteAll(storyboardPrefix(r.r2Key))
      if (r.uploadId) await dropParts({ objectKey: r.r2Key, sizeBytes: r.sizeBytes })
    }
    await db.batch([db.delete(brandAssetAnalysis).where(inArray(brandAssetAnalysis.assetId, found)), db.delete(brandAsset).where(inArray(brandAsset.id, found))])
  }
  const gone = new Set(rows.map((r) => r.id))
  return { ok: true, deleted: ids.filter((id) => gone.has(id)), missing: ids.filter((id) => !gone.has(id)) }
}

export async function deleteBrandAsset(actor: Actor, input: z.infer<typeof brandAssetInput>): Promise<{ ok: true } | { ok: false; error: 'not_found' }> {
  const { deleted } = await deleteBrandAssets(actor, { assetIds: [input.assetId], brandId: input.brandId })
  return deleted.length > 0 ? { ok: true } : { ok: false, error: 'not_found' }
}

/** One asset with its full analysis details (colors and visible text included), for inspecting a single upload. */
export type BrandAssetDetail = BrandAssetView & {
  colors: string[] | null
  visibleText: string | null
  carousels: { id: string; conversionId: string; title: string }[]
  /** What is said in a video, with when. Null for any other upload, and until it is transcribed. */
  transcript: { startMs: number; text: string }[] | null
  /** The images of a video's storyboard, in order. */
  storyboard: string[]
}

/** Reads one ready asset from the brand's library with its analysis details. */
export async function getBrandAsset(
  actor: Actor,
  input: z.infer<typeof brandAssetInput>,
): Promise<{ ok: true; asset: BrandAssetDetail } | { ok: false; error: 'not_found' }> {
  const { brandId, assetId } = brandAssetInput.parse(input)
  if (!(await requireBrand(actor, brandId))) return { ok: false, error: 'not_found' }
  const row = await db
    .select({ ...VIEW, colors: brandAssetAnalysis.colors, visibleText: brandAssetAnalysis.visibleText })
    .from(brandAsset)
    .leftJoin(brandAssetAnalysis, eq(brandAssetAnalysis.assetId, brandAsset.id))
    .where(and(eq(brandAsset.id, assetId), eq(brandAsset.brandId, brandId), eq(brandAsset.status, 'ready')))
    .get()
  if (!row) return { ok: false, error: 'not_found' }
  const { colors, visibleText, ...base } = row
  const [carousels, transcript, sheets] = await Promise.all([
    carouselsUsing(assetId),
    db.select({ segments: brandAssetTranscript.segments }).from(brandAssetTranscript).where(eq(brandAssetTranscript.assetId, assetId)).get(),
    db.select({ sheet: brandAssetStoryboard.sheet }).from(brandAssetStoryboard).where(eq(brandAssetStoryboard.assetId, assetId)).orderBy(asc(brandAssetStoryboard.sheet)),
  ])
  return {
    ok: true,
    asset: {
      ...view(base),
      colors,
      visibleText,
      carousels,
      transcript: transcript?.segments.map(({ startMs, text }) => ({ startMs, text })) ?? null,
      storyboard: sheets.map(({ sheet }) => storyboardPath(brandId, assetId, sheet)),
    },
  }
}

/** Where a ready photo lives in R2. */
export async function brandAssetFile(actor: Actor, input: z.infer<typeof brandAssetInput>) {
  if (!(await requireBrand(actor, input.brandId))) return { ok: false, error: 'not_found' } as const
  const row = await db
    .select({ key: brandAsset.r2Key, contentType: brandAsset.contentType })
    .from(brandAsset)
    .where(and(eq(brandAsset.id, input.assetId), eq(brandAsset.brandId, input.brandId), eq(brandAsset.kind, 'photo'), eq(brandAsset.status, 'ready')))
    .get()
  return row ? ({ ok: true, ...row } as const) : ({ ok: false, error: 'not_found' } as const)
}

export const getUploadImageInput = z.object({
  uploadId: z.string().min(1).describe('Upload id (e.g. from list_uploads).'),
  brandId: z.string().min(1).optional().describe('Optional brand id to scope the lookup.'),
})

export type UploadImageMeta = {
  id: string
  brandId: string
  kind: BrandAssetView['kind']
  name: string
  fileName: string
  contentType: string
  sizeBytes: number
  createdAt: Date
  width: number | null
  height: number | null
  description: string | null
  tags: string[] | null
  colors: string[] | null
  visibleText: string | null
  carousels: { carouselId: string; conversionId: string; title: string }[]
}

/**
 * Reads an owned, ready library upload's metadata and resized JPEG preview directly from R2 + Cloudflare Images.
 * Uses the asset's small WebP copy when available, falling back to the original R2 object.
 */
export async function getUploadImage(
  actor: Actor,
  raw: z.input<typeof getUploadImageInput>,
): Promise<{ ok: true; upload: UploadImageMeta; image: ModelImage } | { ok: false; error: ImageReadError | 'not_ready' }> {
  const input = getUploadImageInput.parse(raw)
  if (input.brandId && !(await requireBrand(actor, input.brandId))) {
    return { ok: false, error: 'not_found' }
  }
  const row = await db
    .select({
      id: brandAsset.id,
      brandId: brandAsset.brandId,
      kind: brandAsset.kind,
      status: brandAsset.status,
      name: brandAsset.name,
      fileName: brandAsset.fileName,
      contentType: brandAsset.contentType,
      sizeBytes: brandAsset.sizeBytes,
      createdAt: brandAsset.createdAt,
      r2Key: brandAsset.r2Key,
      thumbnailR2Key: brandAsset.thumbnailR2Key,
      width: brandAsset.width,
      height: brandAsset.height,
      description: brandAssetAnalysis.description,
      tags: brandAssetAnalysis.tags,
      colors: brandAssetAnalysis.colors,
      visibleText: brandAssetAnalysis.visibleText,
    })
    .from(brandAsset)
    .innerJoin(brand, eq(brand.id, brandAsset.brandId))
    .leftJoin(brandAssetAnalysis, eq(brandAssetAnalysis.assetId, brandAsset.id))
    .where(
      and(
        eq(brandAsset.id, input.uploadId),
        memberOf(actor),
        input.brandId ? eq(brandAsset.brandId, input.brandId) : undefined,
      ),
    )
    .get()
  if (!row || row.status === 'failed') return { ok: false, error: 'not_found' }
  if (row.status !== 'ready') return { ok: false, error: 'not_ready' }
  if (row.kind !== 'photo') return { ok: false, error: 'unsupported_type' }

  const image = await readImageForModel({
    key: row.thumbnailR2Key ?? row.r2Key,
    fallbackKey: row.thumbnailR2Key ? row.r2Key : null,
    contentType: row.thumbnailR2Key ? 'image/webp' : row.contentType,
  })
  if (!image.ok) return image

  return {
    ok: true,
    upload: {
      id: row.id,
      brandId: row.brandId,
      kind: row.kind,
      name: displayName(row.name, row.fileName),
      fileName: row.fileName,
      contentType: row.contentType,
      sizeBytes: row.sizeBytes,
      createdAt: row.createdAt,
      width: row.width,
      height: row.height,
      description: row.description,
      tags: row.tags,
      colors: row.colors,
      visibleText: row.visibleText,
      carousels: (await carouselsUsing(row.id)).map(({ id, ...c }) => ({ carouselId: id, ...c })),
    },
    image: image.image,
  }
}
