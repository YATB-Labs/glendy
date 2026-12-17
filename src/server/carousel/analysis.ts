// The transcript and storyboard rows the CONVERT Workflow writes for a video asset. Every write is an insert that
// ignores a row already there, so a retried step or a second conversion of the same post changes nothing.
import type { TextPart } from '@tanstack/ai'
import { env } from 'cloudflare:workers'
import { and, eq } from 'drizzle-orm'
import { db } from '#/server/db/client'
import { postAsset, storyboardSheet, videoTranscript } from '#/server/db/schema'
import { brandAssetFile, getBrandAsset, listBrandAssets } from '#/server/library/assets'
import { brandStyles, styleSnapshot, type StyleSnapshot } from '#/server/styles/styles'
import type { DraftInput } from './ai'
import type { StoredImage, StoredMessage } from './conversations'
import { imageKeys, styleParts, stylesText, uploadParts, uploadsText, type BrandAssetKind } from './draft-agent'
import { SHEET, WHISPER, type TranscriptChunk } from './media'
import { toSrt } from './srt'

export async function hasTranscript(assetId: string) {
  return Boolean(await db.select({ id: videoTranscript.assetId }).from(videoTranscript).where(eq(videoTranscript.assetId, assetId)).get())
}

/** Joins the chunks into the video's one transcript row, with its SRT. Runs only after every chunk is transcribed,
 *  so a partial transcript is never saved. A silent video gets a row with no speech. */
export async function saveTranscript(assetId: string, chunks: TranscriptChunk[]) {
  const segments = chunks.flatMap((c) => c.segments)
  const text = chunks.map((c) => c.text).filter(Boolean).join(' ')
  await db
    .insert(videoTranscript)
    .values({
      assetId,
      model: WHISPER,
      language: chunks.find((c) => c.language)?.language ?? null,
      hasSpeech: segments.some((s) => s.words.length > 0 || s.text.length > 0),
      text,
      srt: toSrt(segments),
      segments,
    })
    .onConflictDoNothing()
}

/** Records the length ffprobe measured, which is exact where the scrape's was rounded or missing, and the frame rate. */
export async function saveProbe(assetId: string, probed: { durationMs: number; fps: number | null }) {
  await db.update(postAsset).set({ durationMs: probed.durationMs, fps: probed.fps }).where(eq(postAsset.id, assetId))
}

export async function hasSheet(assetId: string, sheet: number) {
  return Boolean(
    await db
      .select({ sheet: storyboardSheet.sheet })
      .from(storyboardSheet)
      .where(and(eq(storyboardSheet.assetId, assetId), eq(storyboardSheet.sheet, sheet)))
      .get(),
  )
}

export async function saveSheet(row: { assetId: string; sheet: number; r2Key: string; frameCount: number; tileWidth: number; tileHeight: number }) {
  await db
    .insert(storyboardSheet)
    .values({
      ...row,
      startMs: row.sheet * SHEET.columns * SHEET.rows * SHEET.intervalMs,
      intervalMs: SHEET.intervalMs,
      columns: SHEET.columns,
      rows: SHEET.rows,
    })
    .onConflictDoNothing()
}

// shortcut: Anthropic caps an image at 5 MB of base64, which is 3.75 MB of bytes, and a request at about 32 MB. Bigger
// references are skipped and one style's total stays near 15 MB; resize them when styles with large screenshots need it.
const MAX_REFERENCE_BYTES = 3.5 * 1024 * 1024
const MAX_REFERENCES_TOTAL = 15 * 1024 * 1024
// shortcut: the draft sends every reference in one request, with no pages, so it reads the first 20 (the most one upload adds).
const MAX_DRAFT_REFERENCES = 20
const SUPPORTED_MODEL_IMAGES = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp'])

/** The style's reference images that the draft's get_style shows, in order: the first 20, leaving out what is gone from R2, too big for one image, or past the total. */
export async function styleReferences(style: StyleSnapshot): Promise<StyleSnapshot['references']> {
  const kept: StyleSnapshot['references'] = []
  let total = 0
  for (const reference of style.references.slice(0, MAX_DRAFT_REFERENCES)) {
    // A deleted style takes its R2 prefix with it.
    const object = await env.MEDIA.head(reference.key)
    if (!object || object.size > MAX_REFERENCE_BYTES || total + object.size > MAX_REFERENCES_TOTAL) continue
    total += object.size
    kept.push(reference)
  }
  return kept
}

/**
 * list_styles' answer (no `styleId`) or get_style's, for the draft and the editor's chat: the tool result's parts and
 * the style's title, or the error to answer with.
 */
export async function styleAnswer(brandId: string, styleId?: string): Promise<{ ok: true; content: (TextPart | StoredImage)[]; styleTitle?: string } | { ok: false; text: string }> {
  if (styleId === undefined) return { ok: true, content: [{ type: 'text', content: stylesText(await brandStyles(brandId)) }] }
  const style = await styleSnapshot(brandId, styleId)
  if (!style) return { ok: false, text: `There is no style with the id ${styleId}. Call list_styles for the creator's styles.` }
  return { ok: true, content: styleParts(style, await styleReferences(style)), styleTitle: style.title }
}

/**
 * list_uploads' answer, strictly scoped to the actor and brand through listBrandAssets.
 */
export async function listUploadsAnswer(
  actor: { userId: string },
  brandId: string,
  input: { type: BrandAssetKind | null; cursor: string | null; limit: number },
): Promise<{ ok: true; content: TextPart[] } | { ok: false; text: string }> {
  const result = await listBrandAssets(actor, {
    brandId,
    ...(input.type ? { kind: input.type } : {}),
    ...(input.cursor ? { cursor: input.cursor } : {}),
    limit: input.limit,
  })
  if (!result.ok) return { ok: false, text: "The creator's uploads could not be read." }
  return { ok: true, content: [{ type: 'text', content: uploadsText(result.assets, result.next, { type: input.type, paged: input.cursor !== null }) }] }
}

/**
 * get_upload's answer, strictly scoped to the actor and brand: the upload's metadata and its small copy (or original
 * when no small copy exists yet) as a model image when it fits Anthropic's vision limits.
 */
export async function getUploadAnswer(
  actor: { userId: string },
  brandId: string,
  uploadId: string,
): Promise<{ ok: true; content: (TextPart | StoredImage)[]; uploadName: string } | { ok: false; text: string }> {
  const [asset, file] = await Promise.all([
    getBrandAsset(actor, { brandId, assetId: uploadId }),
    brandAssetFile(actor, { brandId, assetId: uploadId, small: true }),
  ])
  if (!asset.ok || !file.ok) return { ok: false, text: `There is no upload with the id ${uploadId}. Call list_uploads for the creator's uploads.` }
  const object = await env.MEDIA.head(file.key)
  const image = object && object.size <= MAX_REFERENCE_BYTES && SUPPORTED_MODEL_IMAGES.has(file.contentType) ? { key: file.key, contentType: file.contentType } : null
  return { ok: true, content: uploadParts(asset.asset, image), uploadName: asset.asset.name }
}

/** Every image the history still shows, read from R2 as base64. One gone from R2, such as a deleted style's, is left out. */
export async function readImages(history: StoredMessage[]) {
  const keys = new Set(history.flatMap((r) => r.content.flatMap(imageKeys)))
  const read = await Promise.all(
    [...keys].map(async (key) => {
      const object = await env.MEDIA.get(key)
      return object ? [[key, Buffer.from(await object.arrayBuffer()).toString('base64')] as const] : []
    }),
  )
  return new Map(read.flat())
}

/** What the draft model reads: the transcript lines and every storyboard sheet's JPEG with its cell-to-time rule. */
export async function draftInput(assetId: string, durationMs: number): Promise<DraftInput> {
  const transcript = await db.select({ segments: videoTranscript.segments }).from(videoTranscript).where(eq(videoTranscript.assetId, assetId)).get()
  const rows = await db.select().from(storyboardSheet).where(eq(storyboardSheet.assetId, assetId)).orderBy(storyboardSheet.sheet)
  const sheets = await Promise.all(
    rows.map(async (row) => {
      const object = await env.MEDIA.get(row.r2Key)
      if (!object) throw new Error(`storyboard sheet ${row.r2Key} is missing from R2`)
      return { jpeg: new Uint8Array(await object.arrayBuffer()), startMs: row.startMs, intervalMs: row.intervalMs, columns: row.columns, rows: row.rows }
    }),
  )
  return { segments: transcript?.segments ?? [], sheets, durationMs }
}
