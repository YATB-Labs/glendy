// What Glendy sees in a library picture (docs/design/media-library.md): a small copy, one describe-model call that names
// and describes it, a new name when its file name says nothing, and one vector in the brand's namespace of the
// ASSET_INDEX for search. The ASSET_ANALYZE Workflow runs these one step each; every step can run again safely.
import { env } from 'cloudflare:workers'
import { and, eq, isNull } from 'drizzle-orm'
import { describeImage, DESCRIBE_MODEL, embedTexts, EMBEDDING_MODEL, type ImageDescription } from '#/server/carousel/ai'
import { db } from '#/server/db/client'
import { brandAsset, brandAssetAnalysis } from '#/server/db/schema'
import { startOnce } from '#/server/workflows'

export type AnalyzeParams = { assetId: string; attempt: number }

/** The longest side of the copy the describe model sees, in pixels. A picture of any size costs the same to describe. */
const SMALL_COPY = 1024

/** Where an asset's small copy is stored, beside the picture. */
export const smallKey = (r2Key: string) => `${r2Key}.small.webp`

/** The name an asset shows: the one Glendy or the creator gave it, or else its file name without the extension. */
export const displayName = (name: string | null, fileName: string) => name ?? (fileName.replace(/\.[^.]+$/, '') || fileName)

/**
 * Queues the analysis of an asset just added to the library and starts its Workflow. An asset that already has one keeps
 * it. A Workflow that can't start leaves the analysis failed; the asset is usable either way.
 */
export async function startAnalysis(assetId: string) {
  await db.insert(brandAssetAnalysis).values({ assetId, status: 'queued' }).onConflictDoNothing()
  try {
    await startOnce(env.ASSET_ANALYZE, `${assetId}-1`, { assetId, attempt: 1 })
  } catch (error) {
    console.error('Starting a library analysis failed', { assetId, detail: String(error).slice(0, 500) })
    await failAnalysis(assetId, 'start_failed')
  }
}

/** The asset a run analyzes, marked working, or null when the run is stale or the analysis already ended. */
export async function analysisForRun({ assetId, attempt }: AnalyzeParams) {
  const run = await db
    .select({ brandId: brandAsset.brandId, r2Key: brandAsset.r2Key, thumbnailR2Key: brandAsset.thumbnailR2Key, fileName: brandAsset.fileName, status: brandAssetAnalysis.status })
    .from(brandAssetAnalysis)
    .innerJoin(brandAsset, eq(brandAsset.id, brandAssetAnalysis.assetId))
    .where(and(eq(brandAssetAnalysis.assetId, assetId), eq(brandAssetAnalysis.attempt, attempt)))
    .get()
  if (!run || run.status === 'ready' || run.status === 'failed') return null
  await db.update(brandAssetAnalysis).set({ status: 'working' }).where(eq(brandAssetAnalysis.assetId, assetId))
  return run
}
export type AnalysisRun = NonNullable<Awaited<ReturnType<typeof analysisForRun>>>

/**
 * Stores a small WebP copy of the picture beside it, which the library grid also shows, and fills in the picture's
 * size when the upload didn't send it. Returns the copy's key. A run that stored one already reuses it.
 */
export async function makeSmallCopy(assetId: string, run: AnalysisRun): Promise<string> {
  if (run.thumbnailR2Key) return run.thumbnailR2Key
  const object = await env.MEDIA.get(run.r2Key)
  if (!object) throw new Error(`the picture is missing from storage: ${run.r2Key}`)
  const original = new Blob([await object.arrayBuffer()])
  const info = await env.IMAGES.info(original.stream())
  const small = await env.IMAGES.input(original.stream())
    .transform({ width: SMALL_COPY, height: SMALL_COPY, fit: 'scale-down' })
    .output({ format: 'image/webp', quality: 80 })
  const key = smallKey(run.r2Key)
  // R2 needs a known length, which a transform's stream doesn't have.
  await env.MEDIA.put(key, await small.response().arrayBuffer(), { httpMetadata: { contentType: 'image/webp' } })
  const size = 'width' in info ? { width: info.width, height: info.height } : {}
  await db.update(brandAsset).set({ thumbnailR2Key: key }).where(eq(brandAsset.id, assetId))
  if (size.width) await db.update(brandAsset).set(size).where(and(eq(brandAsset.id, assetId), isNull(brandAsset.width)))
  return key
}

/** The describe model's answer for the small copy. */
export async function describeAsset(run: AnalysisRun, smallKey: string): Promise<ImageDescription> {
  const object = await env.MEDIA.get(smallKey)
  if (!object) throw new Error(`the small copy is missing from storage: ${smallKey}`)
  return describeImage({ bytes: new Uint8Array(await object.arrayBuffer()), contentType: 'image/webp' }, run.fileName)
}

/**
 * Saves what the model saw and, when it found the file name says nothing, names the asset after its title. A name
 * Glendy or the creator already gave is kept.
 */
export async function saveDescription(assetId: string, d: ImageDescription) {
  await db.batch([
    db
      .update(brandAssetAnalysis)
      .set({ model: DESCRIBE_MODEL, title: d.title, description: d.description, tags: d.tags, colors: d.colors, visibleText: d.visibleText, nameWasDescriptive: d.nameIsDescriptive })
      .where(eq(brandAssetAnalysis.assetId, assetId)),
    ...(d.nameIsDescriptive ? [] : [db.update(brandAsset).set({ name: d.title, nameSource: 'generated' }).where(and(eq(brandAsset.id, assetId), isNull(brandAsset.nameSource)))]),
  ])
}

/** The text an asset is found by: its name and everything the model saw in it. */
export function searchText(a: { name: string; description: string | null; tags: string[] | null; colors: string[] | null; visibleText: string | null }) {
  return [
    a.name,
    a.description,
    a.tags?.length ? `Tags: ${a.tags.join(', ')}` : null,
    a.colors?.length ? `Colors: ${a.colors.join(', ')}` : null,
    a.visibleText ? `Text in the picture: ${a.visibleText}` : null,
  ]
    .filter(Boolean)
    .join('\n')
}

/**
 * Embeds the asset's search text into its brand's namespace and marks the analysis ready. Run again after a rename, so
 * the new name finds it. An asset with no description yet is skipped.
 */
export async function indexAsset(assetId: string) {
  const row = await db
    .select({
      brandId: brandAsset.brandId,
      name: brandAsset.name,
      fileName: brandAsset.fileName,
      description: brandAssetAnalysis.description,
      tags: brandAssetAnalysis.tags,
      colors: brandAssetAnalysis.colors,
      visibleText: brandAssetAnalysis.visibleText,
    })
    .from(brandAsset)
    .innerJoin(brandAssetAnalysis, eq(brandAssetAnalysis.assetId, brandAsset.id))
    .where(eq(brandAsset.id, assetId))
    .get()
  if (!row?.description) return
  const [values] = await embedTexts([searchText({ ...row, name: displayName(row.name, row.fileName) })])
  await env.ASSET_INDEX.upsert([{ id: assetId, namespace: row.brandId, values }])
  await db
    .update(brandAssetAnalysis)
    .set({ status: 'ready', errorCode: null, embeddingModel: EMBEDDING_MODEL, indexedAt: new Date() })
    .where(eq(brandAssetAnalysis.assetId, assetId))
}

export async function failAnalysis(assetId: string, errorCode: string) {
  await db.update(brandAssetAnalysis).set({ status: 'failed', errorCode }).where(eq(brandAssetAnalysis.assetId, assetId))
}
