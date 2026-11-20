// The transcript and storyboard rows the CONVERT Workflow writes for a video asset. Every write is an insert that
// ignores a row already there, so a retried step or a second conversion of the same post changes nothing.
import { env } from 'cloudflare:workers'
import { and, eq } from 'drizzle-orm'
import { db } from '#/server/db/client'
import { postAsset, storyboardSheet, videoTranscript } from '#/server/db/schema'
import type { DraftInput } from './ai'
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
