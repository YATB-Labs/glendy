// Glendy's tools (docs/design/carousel-editor.md, "Agents and MCP: one operation layer"): what a creator can do to a
// carousel, as named tools with zod inputs over the same operations the editor calls. Glendy's chat runs them in its
// answers, and the MCP server will list TOOLS as they are. Every tool takes the actor and checks ownership through the
// operation it calls. Boxes are px on the design canvas, the units Glendy writes slides in (./agent-edits.ts).
import { and, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import { applyAll, type CarouselDoc, newId, Op } from '#/lib/carousel-doc'
import { db } from '#/server/db/client'
import { carouselPhoto, videoTranscript } from '#/server/db/schema'
import { listBrandAssets, searchBrandAssets } from '#/server/library/assets'
import { canvasHeight, EDIT_DESCRIPTIONS, EDIT_INPUTS, EDIT_TOOLS, editOps, parseSource, pxBox, sourceKey, type EditCall, type EditTool, type PhotoSource, type ResolvedPhoto } from './agent-edits'
import { applyCarouselOps, frameAt, owned, redoCarousel, undoCarousel } from './carousels'
import { usePhotoForCarousel } from './library-photos'
import { getPhotoEdit, removeCaptions } from './photo-edits'
import { sourceVideo } from './photos'
import { textOf } from './take-agent'

type Actor = { userId: string }
type Carousel = { id: string; conversionId: string; brandId: string }

/** The transcript lines of the carousel's video, with their moments. Empty before it is transcribed. */
export async function transcriptOf(conversionId: string) {
  const video = await sourceVideo(conversionId)
  if (!video) return []
  const row = await db.select({ segments: videoTranscript.segments }).from(videoTranscript).where(eq(videoTranscript.assetId, video.assetId)).get()
  return (row?.segments ?? []).map(({ startMs, endMs, text }) => ({ startMs, endMs, text }))
}

/** The video moment, and the line said then, of each of `photoIds` that has one. */
async function photoFacts(conversionId: string, photoIds: string[]) {
  if (photoIds.length === 0) return new Map<string, { timeMs: number | null; said: string | null }>()
  const [rows, lines] = await Promise.all([
    db.select({ id: carouselPhoto.id, timeMs: carouselPhoto.timeMs }).from(carouselPhoto).where(and(eq(carouselPhoto.conversionId, conversionId), inArray(carouselPhoto.id, photoIds))),
    transcriptOf(conversionId),
  ])
  const said = (t: number | null) => (t === null ? null : (lines.find((l) => t >= l.startMs && t < l.endMs)?.text ?? null))
  return new Map(rows.map((r) => [r.id, { timeMs: r.timeMs, said: said(r.timeMs) }]))
}

/** The document as an agent reads it: every layer's box in px, a photo's moment and the words said then, html's words. */
export async function agentView(c: Carousel, doc: CarouselDoc) {
  const photoIds = doc.slides.flatMap((s) => s.layers.flatMap((l) => (l.type === 'photo' ? [l.photoId] : [])))
  const facts = await photoFacts(c.conversionId, photoIds)
  return {
    title: doc.title,
    aspect: doc.aspect,
    canvas: { width: 1080, height: canvasHeight(doc.aspect) },
    slides: doc.slides.map((s, i) => ({
      id: s.id,
      number: i + 1,
      layers: s.layers.map((l) => {
        const common = { id: l.id, type: l.type, ...pxBox(l, doc.aspect), rotation: l.rotation, opacity: l.opacity }
        if (l.type === 'photo') return { ...common, photoId: l.photoId, crop: l.crop, ...(facts.get(l.photoId) ?? { timeMs: null, said: null }) }
        if (l.type === 'html') return { ...common, name: l.name, words: textOf(l.html).slice(0, 300) }
        if (l.type === 'text') return { ...common, text: l.text }
        return { ...common, shape: l.shape, fill: l.fill }
      }),
    })),
  }
}

/**
 * The photo each source names, as a carousel photo: a frame of the video (cut once, then reused), a copy of an upload,
 * or a photo the carousel's video already has. A source that fails is left out.
 */
export async function resolvePhotos(actor: Actor, c: Carousel, sources: PhotoSource[]): Promise<Map<string, ResolvedPhoto>> {
  const unique = new Map(sources.flatMap((s) => (sourceKey(s) ? [[sourceKey(s) as string, parseSource(s)] as const] : [])))
  const ids = new Map<string, string>()
  await Promise.all(
    [...unique].map(async ([key, s]) => {
      if (!s) return
      const found = s.kind === 'frame' ? await frameAt(c, s.ms) : s.kind === 'upload' ? await usePhotoForCarousel(actor, { carouselId: c.id, assetId: s.id }) : { ok: true as const, photoId: s.id }
      if (found.ok) ids.set(key, found.photoId)
    }),
  )
  const rows = ids.size
    ? await db
        .select({ id: carouselPhoto.id, width: carouselPhoto.width, height: carouselPhoto.height })
        .from(carouselPhoto)
        .where(and(eq(carouselPhoto.conversionId, c.conversionId), inArray(carouselPhoto.id, [...ids.values()])))
    : []
  const sizes = new Map(rows.map((r) => [r.id, r.width > 0 && r.height > 0 ? r.width / r.height : 1]))
  return new Map([...ids].flatMap(([key, id]) => (sizes.has(id) ? [[key, { photoId: id, aspect: sizes.get(id) as number }] as const] : [])))
}

const sourcesOf = (call: EditCall): PhotoSource[] => (call.tool === 'add_photo' || call.tool === 'replace_photo' ? [call.input.source] : [])

/**
 * Edit calls as one batch of ops on `doc`, each call seeing the ones before it. A call that fails is skipped and
 * reported by its index, so the rest still apply. Returns the ops and the layer ids the calls added.
 */
export async function stageEdits(actor: Actor, c: Carousel, doc: CarouselDoc, calls: EditCall[]) {
  const photos = await resolvePhotos(actor, c, calls.flatMap(sourcesOf))
  let current = doc
  const ops: Op[] = []
  const results: ({ ok: true; layerId?: string } | { ok: false; error: string })[] = []
  for (const call of calls) {
    const layerId = newId('ly')
    const made = editOps(current, call, (s) => photos.get(sourceKey(s) ?? ''), layerId)
    const applied = 'error' in made ? made : applyAll(current, made)
    if ('error' in applied) {
      results.push({ ok: false, error: applied.error })
      continue
    }
    current = applied.doc
    ops.push(...(made as Op[]))
    results.push(call.tool === 'add_photo' ? { ok: true, layerId } : { ok: true })
  }
  return { ops, results }
}

/** A tool with its zod input: Glendy's chat and the MCP server call `run` with the actor. */
export type CarouselTool = { name: string; description: string; input: z.ZodObject; run: (actor: Actor, input: never) => Promise<unknown> }

const tool = <I extends z.ZodObject>(name: string, description: string, input: I, run: (actor: Actor, input: z.infer<I>) => Promise<unknown>) => ({ name, description, input, run }) as CarouselTool

const carouselId = z.string().min(1).describe('The carousel, by id.')
const batchId = z.uuid().optional().describe('Your id for this change. Sending the same id again applies it once.')

/** An edit tool as a standalone call: it reads the latest document, and its ops land as one revision. */
const editTool = (name: EditTool) =>
  tool(name, EDIT_DESCRIPTIONS[name], EDIT_INPUTS[name].extend({ carouselId, batchId }), async (actor, input) => {
    const { carouselId: id, batchId: batch, ...rest } = input as { carouselId: string; batchId?: string }
    const row = await owned(actor, id)
    if (!row?.doc) return { ok: false, error: 'not_found' }
    const { ops, results } = await stageEdits(actor, row, row.doc, [{ tool: name, input: rest } as EditCall])
    if (!results[0].ok) return results[0]
    if (ops.length === 0) return { ok: true, revision: row.revision }
    const edited = await applyCarouselOps(actor, { carouselId: id, batchId: batch ?? crypto.randomUUID(), ops })
    return edited.ok ? { ...results[0], revision: edited.revision } : edited
  })

export const TOOLS: CarouselTool[] = [
  tool('get_carousel', 'Reads the carousel: its slides and their layers, back to front, with each box in px. A photo layer says its video moment and the words said then.', z.object({ carouselId }), async (actor, { carouselId: id }) => {
    const row = await owned(actor, id)
    return row?.doc ? { ok: true, revision: row.revision, ...(await agentView(row, row.doc)) } : { ok: false, error: 'not_found' }
  }),
  tool('read_transcript', "Reads the video's transcript: each line with the ms it starts and ends at, for finding the frame to show.", z.object({ carouselId }), async (actor, { carouselId: id }) => {
    const row = await owned(actor, id)
    return row ? { ok: true, lines: await transcriptOf(row.conversionId) } : { ok: false, error: 'not_found' }
  }),
  tool(
    'find_uploads',
    "Finds photos in the creator's Uploads by what they show, or lists the newest when query is null.",
    z.object({ carouselId, query: z.string().nullable().describe('Words for what the photo shows, or null.') }),
    async (actor, { carouselId: id, query }) => {
      const row = await owned(actor, id)
      if (!row) return { ok: false, error: 'not_found' }
      const found = query?.trim() ? await searchBrandAssets(actor, { brandId: row.brandId, query, limit: 20 }) : await listBrandAssets(actor, { brandId: row.brandId, kind: 'photo', limit: 20 })
      return found.ok ? { ok: true, uploads: found.assets.filter((a) => a.kind === 'photo').map((a) => ({ uploadId: a.id, name: a.name })) } : found
    },
  ),
  ...EDIT_TOOLS.map(editTool),
  tool(
    'edit_carousel',
    "Applies raw ops to the document as one revision, for any change the other tools don't cover. Boxes here are fractions: x and w of the slide's width, y of its height, h of its width.",
    z.object({ carouselId, batchId, ops: z.array(Op).min(1).max(200) }),
    (actor, { carouselId: id, batchId: batch, ops }) => applyCarouselOps(actor, { carouselId: id, batchId: batch ?? crypto.randomUUID(), ops }),
  ),
  tool(
    'remove_captions',
    "Removes the burned-in captions from a photo layer's photo. It runs in the background: read it with get_photo_edit until it is no longer working.",
    z.object({ carouselId, slideId: z.string().min(1), layerId: z.string().min(1) }),
    (actor, input) => removeCaptions(actor, input),
  ),
  tool('get_photo_edit', 'Reads a photo edit started by remove_captions.', z.object({ editId: z.string().min(1) }), (actor, input) => getPhotoEdit(actor, input)),
  tool(
    'undo_carousel',
    "Undoes a change: a revision by its number, such as one of Glendy's answers, or your newest change.",
    z.object({ carouselId, revision: z.number().int().min(1).optional() }),
    (actor, input) => undoCarousel(actor, input),
  ),
  tool('redo_carousel', 'Redoes your newest undo.', z.object({ carouselId }), (actor, input) => redoCarousel(actor, input)),
]

/** Runs a tool by name with raw input, as an adapter receives it. */
export async function runTool(actor: Actor, name: string, raw: unknown) {
  const found = TOOLS.find((t) => t.name === name)
  if (!found) return { ok: false, error: 'unknown_tool' } as const
  const parsed = found.input.safeParse(raw)
  if (!parsed.success) return { ok: false, error: 'invalid_input', issues: parsed.error.issues.slice(0, 5).map((i) => `${i.path.join('.')}: ${i.message}`) } as const
  return found.run(actor, parsed.data as never)
}
