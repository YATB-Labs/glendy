// The transcript and storyboard rows the CONVERT Workflow writes for a video asset. Every write is an insert that
// ignores a row already there, so a retried step or a second conversion of the same post changes nothing.
import { and, eq, isNull } from 'drizzle-orm'
import { db } from '#/server/db/client'
import { postAsset, storyboardSheet, videoTranscript } from '#/server/db/schema'
import { AUDIO_CHUNK_S, SHEET, WHISPER, type TranscriptChunk } from './media'
import { toSrt } from './srt'

export async function hasTranscript(assetId: string) {
  return Boolean(await db.select({ id: videoTranscript.assetId }).from(videoTranscript).where(eq(videoTranscript.assetId, assetId)).get())
}

/** Joins the chunks into the video's one transcript row, with its SRT, and fills in the video's length when the
 *  scrape didn't give one. Runs only after every chunk is transcribed, so a partial transcript is never saved. */
export async function saveTranscript(assetId: string, chunks: TranscriptChunk[]) {
  const segments = chunks.flatMap((c) => c.segments)
  const text = chunks.map((c) => c.text).filter(Boolean).join(' ')
  const last = chunks.at(-1)
  const heardMs = last?.durationS ? Math.round(((chunks.length - 1) * AUDIO_CHUNK_S + last.durationS) * 1000) : null
  await db.batch([
    db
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
      .onConflictDoNothing(),
    db
      .update(postAsset)
      .set({ durationMs: heardMs })
      .where(and(eq(postAsset.id, assetId), isNull(postAsset.durationMs))),
  ])
}

export async function assetDuration(assetId: string) {
  return (await db.select({ durationMs: postAsset.durationMs }).from(postAsset).where(eq(postAsset.id, assetId)).get())?.durationMs ?? null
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
