// generate_image: a picture made by an image model through AI Gateway, paid from the brand's wallet at exactly what the
// gateway paid for it, and saved in the brand's library like any upload. An upper estimate of its cost
// (src/lib/image-models.ts) is held before the model runs; the IMAGE_GENERATE Workflow then settles the hold, or gives all
// of it back when the image fails.
import { env } from 'cloudflare:workers'
import { and, eq, exists, getTableColumns, inArray, lt, notExists } from 'drizzle-orm'
import { z } from 'zod'
import { newId } from '#/lib/carousel-doc'
import {
  IMAGE_ASPECTS,
  IMAGE_FORMATS,
  IMAGE_MODELS,
  IMAGE_QUALITIES,
  IMAGE_RESOLUTIONS,
  imageHoldMicros,
  imageSettings,
  MAX_REFERENCES,
  type ImageError,
  type ImageModel,
} from '#/lib/image-models'
import { imageSize } from '#/lib/styles'
import { uploadPath } from '#/lib/uploads'
import { billingEnabled } from '#/server/billing/flags'
import { chargedMicros, holdForImage, settleImageHold, walletBalanceMicros, walletUrl } from '#/server/billing/wallet'
import { memberOf, ownedBrand, requireManager, type BrandActor } from '#/server/brands'
import { AiFailure, generateImage as askForImage, requestCostMicros } from '#/server/carousel/ai'
import type { ActorVia } from '#/server/carousel/carousels'
import { db } from '#/server/db/client'
import { brand, brandAsset, imageGeneration, walletLedger } from '#/server/db/schema'
import { MAX_SOURCE_IMAGE_BYTES, readImageForModel } from '#/server/images'
import { captureServerException } from '#/server/posthog'
import { startOnce } from '#/server/workflows'
import { startAnalysis } from './analysis'
import { brandAssetRow, libraryKey } from './assets'
import { signedUploadUrl } from './files'

type Actor = BrandActor & { via?: ActorVia }

/** The flat fields as one model's settings. Fields the model doesn't take are errors, not ignored. */
const settingsOf = (input: Partial<Record<'model' | 'size' | 'quality' | 'aspectRatio' | 'resolution' | 'outputFormat', string>>) => {
  const { model, size, quality, aspectRatio, resolution, outputFormat } = input
  return imageSettings.safeParse(Object.fromEntries(Object.entries({ model, size, quality, aspectRatio, resolution, outputFormat }).filter(([, value]) => value !== undefined)))
}

export const generateImageInput = z
  .object({
    brandId: z.string().min(1).optional().describe("Brand id. Omit to use the active brand."),
    prompt: z.string().trim().min(1).max(8000).describe('What the image shows, or how to change the reference images.'),
    model: z
      .enum(IMAGE_MODELS)
      .default('openai/gpt-image-2.6-flare')
      .describe('openai/gpt-image-2.6-flare for fast iteration, openai/gpt-image-2.6-sunburst for detailed work (same price), or google/nano-banana-3.'),
    size: z
      .string()
      .optional()
      .describe('GPT models only: WIDTHxHEIGHT, such as 1024x1280 for a 4:5 slide. Default 1024x1024. Edges are multiples of 16 up to 3840, the ratio is at most 3:1, and the area 655360 to 8294400 pixels.'),
    quality: z.enum(IMAGE_QUALITIES).optional().describe('GPT models only. Default medium. At 1024x1024: low $0.025, medium $0.043, high $0.053, xhigh $0.094, max $0.211, plus the prompt and about $0.012 for each reference.'),
    aspectRatio: z.enum(IMAGE_ASPECTS).optional().describe('Nano Banana 3 only. Default 1:1.'),
    resolution: z.enum(IMAGE_RESOLUTIONS).optional().describe('Nano Banana 3 only. Default 1K. 1K $0.034, 2K $0.050, 4K $0.113, plus the model\'s thinking, usually $0.002 to $0.02.'),
    outputFormat: z.enum(IMAGE_FORMATS).optional().describe('Default jpeg. Nano Banana 3 at 4K takes only jpeg.'),
    referenceUploadIds: z
      .array(z.string().min(1))
      .max(Math.max(...Object.values(MAX_REFERENCES)))
      .default([])
      .describe("Uploads of the same brand (ids from list_uploads) to edit or to follow. GPT models take 16, Nano Banana 3 takes 14."),
    requestId: z.uuid().optional().describe('Your UUID for this image. Send the same one again if a call times out, so the image is made and paid for once. Use a new one after a failed image.'),
  })
  .superRefine((input, ctx) => {
    for (const { path, message } of settingsOf(input).error?.issues ?? []) ctx.addIssue({ code: 'custom', path, message })
    if (input.referenceUploadIds.length > MAX_REFERENCES[input.model]) ctx.addIssue({ code: 'custom', path: ['referenceUploadIds'], message: `This model takes at most ${MAX_REFERENCES[input.model]}` })
  })

const usd = (micros: number) => micros / 1_000_000

export type ImageGenerationView = {
  generationId: string
  brandId: string
  status: 'generating' | 'ready' | 'failed'
  model: ImageModel
  /** The library picture and its URL, once `ready`. An API key has no session to open it with, so its URL is signed. */
  uploadId: string | null
  url: string | null
  /** The final charge, once finished: 0 when it failed. */
  costUsd: number | null
  /** What is held from the wallet while it is generating. */
  heldUsd: number | null
  /** Null for a member, who can spend the wallet but not see it. */
  balanceUsd: number | null
  errorCode: ImageError | null
}

/** A generation of a brand the actor is in, whoever asked for it. */
const generationRow = (actor: Actor, id: string) =>
  db
    .select(getTableColumns(imageGeneration))
    .from(imageGeneration)
    .innerJoin(brand, eq(brand.id, imageGeneration.brandId))
    .where(and(eq(imageGeneration.id, id), memberOf(actor)))
    .get()

/** The wallet's balance, for the brand's owners and admins. */
async function balanceFor(actor: Actor, brandId: string) {
  return (await requireManager(actor, brandId)).ok ? usd(await walletBalanceMicros(brandId)) : null
}

async function view(actor: Actor, row: typeof imageGeneration.$inferSelect): Promise<ImageGenerationView> {
  const ready = row.status === 'ready'
  return {
    generationId: row.id,
    brandId: row.brandId,
    status: row.status,
    model: row.settings.model,
    uploadId: ready ? row.assetId : null,
    url: !ready ? null : actor.via === 'api' ? (await signedUploadUrl(row.brandId, row.assetId)).url : new URL(uploadPath(row.brandId, row.assetId), env.BETTER_AUTH_URL).toString(),
    costUsd: row.costMicros === null ? null : usd(row.costMicros),
    heldUsd: row.status === 'generating' ? usd(row.holdMicros) : null,
    balanceUsd: await balanceFor(actor, row.brandId),
    errorCode: row.errorCode,
  }
}

export type GenerateImageResult =
  | { ok: true; generation: ImageGenerationView }
  | { ok: false; error: 'billing_off' | 'not_found' }
  | { ok: false; error: 'reference_not_found'; uploadIds: string[] }
  | { ok: false; error: 'insufficient_balance'; requiredUsd: number; balanceUsd: number | null; topUpUrl: string }

/** Holds an upper estimate of the cost and starts making it. Poll getImageGeneration until its status leaves `generating`. */
export async function generateImage(actor: Actor, raw: z.input<typeof generateImageInput>): Promise<GenerateImageResult> {
  if (!billingEnabled()) return { ok: false, error: 'billing_off' }
  const input = generateImageInput.parse(raw)
  const settings = settingsOf(input).data!
  const id = input.requestId ?? crypto.randomUUID()
  let row = await generationRow(actor, id)
  const isNew = !row
  if (!row) {
    const target = await ownedBrand(actor, input.brandId)
    if (!target) return { ok: false, error: 'not_found' }
    const referenceAssetIds = [...new Set(input.referenceUploadIds)]
    const missing = await missingReferences(target.id, referenceAssetIds)
    if (missing.length > 0) return { ok: false, error: 'reference_not_found', uploadIds: missing }

    const holdMicros = imageHoldMicros(settings, input.prompt, referenceAssetIds.length)
    const values: typeof imageGeneration.$inferInsert = {
      id,
      userId: actor.userId,
      brandId: target.id,
      prompt: input.prompt,
      settings,
      referenceAssetIds,
      assetId: newId('as'),
      status: 'generating',
      holdMicros,
      createdAt: new Date(),
    }
    // One transaction: a generation the balance can't cover is gone again before anyone sees it.
    await db.batch([
      db.insert(imageGeneration).values(values).onConflictDoNothing(),
      holdForImage(id),
      db.delete(imageGeneration).where(and(eq(imageGeneration.id, id), notExists(db.select().from(walletLedger).where(eq(walletLedger.referenceId, id))))),
    ])
    row = await generationRow(actor, id)
    if (!row) return { ok: false, error: 'insufficient_balance', requiredUsd: usd(holdMicros), balanceUsd: await balanceFor(actor, target.id), topUpUrl: walletUrl(target.id) }
  }
  // Also starts one that a crashed earlier call paid for but never started; a running one is found, not doubled.
  if (row.status === 'generating') {
    try {
      await startOnce(env.IMAGE_GENERATE, id, { generationId: id })
    } catch (error) {
      captureServerException(error, 'worker')
      // A repeated request may have a run that is still working. If it has none, the cron refunds it.
      if (isNew) {
        await failImageGeneration(id, 'generation_failed')
        row = (await generationRow(actor, id)) ?? row
      }
    }
  }
  return { ok: true, generation: await view(actor, row) }
}

/** The ids that are not a ready picture in the brand's library. */
async function missingReferences(brandId: string, ids: string[]) {
  if (ids.length === 0) return []
  const rows = await db
    .select({ id: brandAsset.id })
    .from(brandAsset)
    .where(and(eq(brandAsset.brandId, brandId), eq(brandAsset.kind, 'photo'), eq(brandAsset.status, 'ready'), inArray(brandAsset.id, ids)))
  return ids.filter((id) => !rows.some((row) => row.id === id))
}

export const getImageGenerationInput = z.object({ generationId: z.string().min(1).describe('The generationId generate_image returned.') })

/** Reads an image generation, waiting up to `waitMs` for it to finish. */
export async function getImageGeneration(
  actor: Actor,
  input: z.infer<typeof getImageGenerationInput>,
  { waitMs = 0 } = {},
): Promise<{ ok: true; generation: ImageGenerationView } | { ok: false; error: 'not_found' }> {
  const deadline = Date.now() + waitMs
  for (;;) {
    const row = await generationRow(actor, input.generationId)
    if (!row) return { ok: false, error: 'not_found' }
    if (row.status !== 'generating' || Date.now() >= deadline) return { ok: true, generation: await view(actor, row) }
    await new Promise((resolve) => setTimeout(resolve, 1000))
  }
}

// Row reads and writes for the IMAGE_GENERATE Workflow.

export type GenerateParams = { generationId: string }

/** The generation as the Workflow needs it, or null once it has finished. */
export const generationForRun = async (generationId: string) =>
  (await db
    .select()
    .from(imageGeneration)
    .where(and(eq(imageGeneration.id, generationId), eq(imageGeneration.status, 'generating')))
    .get()) ?? null

type Run = NonNullable<Awaited<ReturnType<typeof generationForRun>>>

const madeImage = z.object({ contentType: z.string(), sizeBytes: z.number(), width: z.number(), height: z.number(), logId: z.string() })
export type MadeImage = z.infer<typeof madeImage> & { costMicros: number }

/**
 * Has the model make the image, stores it where the library picture will be, and reads what it cost. The model is paid per
 * call, so an image already stored there is used instead of asking again: its facts are kept beside it.
 */
export async function makeImage(run: Run): Promise<MadeImage> {
  const key = libraryKey(run.brandId, run.assetId)
  const stored = (await env.MEDIA.head(key))?.customMetadata?.made
  const made = stored ? madeImage.parse(JSON.parse(stored)) : await makeAndStore(run, key)
  return { ...made, costMicros: await requestCostMicros(made.logId) }
}

async function makeAndStore(run: Run, key: string): Promise<z.infer<typeof madeImage>> {
  const { bytes, logId } = await askForImage(run.settings, run.prompt, await readReferences(run))
  const contentType = `image/${run.settings.outputFormat}`
  const size = imageSize(bytes, contentType)
  if (!size) throw new AiFailure('generation_failed', `the image model returned something that is not ${contentType}`)
  if (bytes.byteLength > MAX_SOURCE_IMAGE_BYTES) throw new AiFailure('generation_failed', `the image is too large: ${bytes.byteLength} bytes`)
  const made = { contentType, sizeBytes: bytes.byteLength, width: size.width, height: size.height, logId }
  const save = () => env.MEDIA.put(key, bytes, { httpMetadata: { contentType }, customMetadata: { made: JSON.stringify(made) } })
  // Tried again here, because a retry of the whole step would pay the model again.
  await save().catch(save)
  return made
}

async function readReferences(run: Run) {
  const rows = run.referenceAssetIds.length === 0 ? [] : await db.select({ id: brandAsset.id, key: brandAsset.r2Key, contentType: brandAsset.contentType }).from(brandAsset).where(inArray(brandAsset.id, run.referenceAssetIds))
  return Promise.all(
    run.referenceAssetIds.map(async (id) => {
      const row = rows.find((r) => r.id === id)
      const read = row ? await readImageForModel(row) : { ok: false as const, error: 'not_found' }
      if (!read.ok) throw new AiFailure('generation_failed', `reference ${id}: ${read.error}`)
      return read.image.bytes
    }),
  )
}

/**
 * Settles the hold to the image's cost and adds the picture to the library, both or neither: a generation that was
 * refunded while the model worked keeps no picture. Safe to run again.
 */
export async function finishImageGeneration(run: Run, { costMicros, contentType, sizeBytes, width, height }: MadeImage): Promise<'ready' | 'failed'> {
  const fileName = `generated-image.${run.settings.outputFormat}`
  await db.batch([
    ...closing(run.id, costMicros, { status: 'ready' }),
    db.insert(brandAsset).values(brandAssetRow({ userId: run.userId }, { id: run.assetId, brandId: run.brandId, fileName, contentType, sizeBytes, width, height }, 'ready')).onConflictDoNothing(),
    db.delete(brandAsset).where(and(eq(brandAsset.id, run.assetId), exists(failed(run.id)))),
  ])
  if (await failed(run.id).get()) {
    await env.MEDIA.delete(libraryKey(run.brandId, run.assetId))
    return 'failed'
  }
  await startAnalysis(run.assetId)
  return 'ready'
}

const failed = (generationId: string) =>
  db.select({ id: imageGeneration.id }).from(imageGeneration).where(and(eq(imageGeneration.id, generationId), eq(imageGeneration.status, 'failed')))

/** Ends a generation that is still running as failed and gives its whole hold back. Never touches a finished one. */
export async function failImageGeneration(generationId: string, errorCode: ImageError) {
  await db.batch(closing(generationId, 0, { status: 'failed', errorCode }))
  const row = await db.select().from(imageGeneration).where(eq(imageGeneration.id, generationId)).get()
  if (row?.status === 'failed') await env.MEDIA.delete(libraryKey(row.brandId, row.assetId))
}

/** The two writes that end a generation: the settlement first, because it needs the row to still be `generating`. */
const closing = (generationId: string, costMicros: number, end: { status: 'ready' | 'failed'; errorCode?: ImageError }) =>
  [
    settleImageHold(generationId, costMicros),
    db
      .update(imageGeneration)
      .set({ ...end, costMicros: chargedMicros, finishedAt: new Date() })
      .where(and(eq(imageGeneration.id, generationId), eq(imageGeneration.status, 'generating'))),
  ] as const

// Longer than a working run takes. One that is still going after its refund finishes without a picture or a charge.
const ABANDONED_MS = 60 * 60 * 1000

/** Refunds generations whose Workflow never started or died without ending them. */
export async function refundAbandonedImages(now = new Date()) {
  const rows = await db
    .select({ id: imageGeneration.id })
    .from(imageGeneration)
    .where(and(eq(imageGeneration.status, 'generating'), lt(imageGeneration.createdAt, new Date(now.getTime() - ABANDONED_MS))))
    .limit(50)
  for (const { id } of rows) await failImageGeneration(id, 'generation_failed')
}
