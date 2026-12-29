// The transcript and storyboard of a video, a post's or a library one: the Workflow steps that make them and the rows
// they write. Every write is an insert that ignores a row already there, so a retried step or a second conversion of the
// same post changes nothing.
import { env, type WorkflowStep } from 'cloudflare:workers'
import { and, eq } from 'drizzle-orm'
import { db } from '#/server/db/client'
import { brandAssetStoryboard, brandAssetTranscript, postAsset, storyboardSheet, videoTranscript } from '#/server/db/schema'
import { RETRY } from '#/server/workflows'
import { AUDIO_CHUNK_S, framesInSheet, SHEET, sheetCount, storyboardSheet as drawSheet, transcribeChunk, WHISPER, type TranscriptChunk } from './media'
import { toSrt } from './srt'

type Tables = { transcript: typeof videoTranscript; storyboard: typeof storyboardSheet }
export const POST_VIDEO: Tables = { transcript: videoTranscript, storyboard: storyboardSheet }
/** The same columns, for a library video. */
export const LIBRARY_VIDEO = { transcript: brandAssetTranscript, storyboard: brandAssetStoryboard } as unknown as Tables

type Video = { assetId: string; r2Key: string; durationMs: number }

/** Writes down what is said in the video, a minute per step, unless it has a transcript. */
export async function transcribeVideo(step: WorkflowStep, { assetId, r2Key, durationMs, hasAudio }: Video & { hasAudio: boolean }, tables: Tables) {
  if (await step.do('has-transcript', () => hasTranscript(assetId, tables))) return
  const chunks: TranscriptChunk[] = []
  for (let n = 0; hasAudio && n * AUDIO_CHUNK_S * 1000 < durationMs; n++) {
    chunks.push(await step.do(`transcribe:${n}`, RETRY, () => transcribeChunk(r2Key, n)))
  }
  await step.do('transcript', () => saveTranscript(assetId, chunks, tables))
}

/** Draws the video's storyboard, a sheet per step, skipping those it has. */
export async function storyboardVideo(step: WorkflowStep, { assetId, r2Key, durationMs }: Video, tables: Tables, keyOf: (sheet: number) => string) {
  for (let sheet = 0; sheet < sheetCount(durationMs); sheet++) {
    await step.do(`storyboard:${sheet}`, RETRY, async () => {
      if (await hasSheet(assetId, sheet, tables)) return
      const frames = framesInSheet(durationMs, sheet)
      const drawn = await drawSheet(r2Key, sheet, frames)
      await env.MEDIA.put(keyOf(sheet), drawn.jpeg, { httpMetadata: { contentType: 'image/jpeg' } })
      await saveSheet({ assetId, sheet, r2Key: keyOf(sheet), frameCount: frames, tileWidth: drawn.tileWidth, tileHeight: drawn.tileHeight }, tables)
    })
  }
}

export async function hasTranscript(assetId: string, { transcript } = POST_VIDEO) {
  return Boolean(await db.select({ id: transcript.assetId }).from(transcript).where(eq(transcript.assetId, assetId)).get())
}

/** Joins the chunks into the video's one transcript row, with its SRT. Runs only after every chunk is transcribed,
 *  so a partial transcript is never saved. A silent video gets a row with no speech. */
export async function saveTranscript(assetId: string, chunks: TranscriptChunk[], { transcript } = POST_VIDEO) {
  const segments = chunks.flatMap((c) => c.segments)
  const text = chunks.map((c) => c.text).filter(Boolean).join(' ')
  await db
    .insert(transcript)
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

export async function hasSheet(assetId: string, sheet: number, { storyboard } = POST_VIDEO) {
  return Boolean(
    await db
      .select({ sheet: storyboard.sheet })
      .from(storyboard)
      .where(and(eq(storyboard.assetId, assetId), eq(storyboard.sheet, sheet)))
      .get(),
  )
}

export async function saveSheet(row: { assetId: string; sheet: number; r2Key: string; frameCount: number; tileWidth: number; tileHeight: number }, { storyboard } = POST_VIDEO) {
  await db
    .insert(storyboard)
    .values({
      ...row,
      startMs: row.sheet * SHEET.columns * SHEET.rows * SHEET.intervalMs,
      intervalMs: SHEET.intervalMs,
      columns: SHEET.columns,
      rows: SHEET.rows,
    })
    .onConflictDoNothing()
}
