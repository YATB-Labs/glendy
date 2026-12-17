import { env } from 'cloudflare:workers'
import { and, asc, count, desc, eq, inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import { MAX_IMAGES, MAX_INSTRUCTIONS, MAX_STYLES, MAX_TITLE, UNTITLED, imageSize, refusal, type StyleError } from '#/lib/styles'
import { ownedBrand } from '#/server/brands'
import { deleteAll } from '#/server/carousel/keys'
import { db } from '#/server/db/client'
import { brand, carouselExportImage, carouselStyle, carouselStyleCarousel, carouselStyleImage, carouselStylePost, post, postAsset } from '#/server/db/schema'
import { readImageForModel, type ImageReadError, type ModelImage } from '#/server/images'
import { PageArgs, readPage } from '#/server/paging'
import { inspirationCarousels, inspirationSlideKey, type InspirationCarouselView } from './inspiration'
import { madeCarousels, shownExportId, type MadeCarouselView } from './made-carousel-view'
import { addStarterStyles, isStarterAssetKey, STARTER_SLUGS, starterObjectKey, starterOffers, type StarterOffer } from './starters'

type Actor = { userId: string }
type Fail<E extends StyleError> = { ok: false; error: E }

const stylePrefix = (brandId: string, styleId: string) => `brands/${brandId}/styles/${styleId}/`
const imageKey = (brandId: string, styleId: string, imageId: string) => `${stylePrefix(brandId, styleId)}${imageId}`
const CARD_INSTRUCTIONS_CHARS = 300

export function ownedStyle(userId: string, styleId: string) {
  return db
    .select({ id: carouselStyle.id, brandId: carouselStyle.brandId, title: carouselStyle.title })
    .from(carouselStyle)
    .innerJoin(brand, eq(brand.id, carouselStyle.brandId))
    .where(and(eq(carouselStyle.id, styleId), eq(brand.ownerUserId, userId)))
    .get()
}

export const touch = (styleId: string) => db.update(carouselStyle).set({ updatedAt: new Date() }).where(eq(carouselStyle.id, styleId))

const storedTitle = (title: string) => title.trim() || UNTITLED
const storedInstructions = (instructions: string) => (instructions.trim() ? instructions : '')

const tooLong = (fields: { title?: string; instructions?: string }) =>
  (fields.title !== undefined && storedTitle(fields.title).length > MAX_TITLE) ||
  (fields.instructions !== undefined && storedInstructions(fields.instructions).length > MAX_INSTRUCTIONS)

export type StyleImageView = { id: string; width: number; height: number; ordinal: number }

export type StyleView = {
  id: string
  brandId: string
  title: string
  instructions: string
  /** Added from one of Glendy's starters, so deleting it can be undone from the library. */
  starter: boolean
  images: StyleImageView[]
  inspirationCarousels: InspirationCarouselView[]
  madeCarousels: MadeCarouselView[]
  isEmpty: boolean
  createdAt: Date
  updatedAt: Date
}

async function styleView(styleId: string): Promise<StyleView | null> {
  const row = await db
    .select({ id: carouselStyle.id, brandId: carouselStyle.brandId, title: carouselStyle.title, instructions: carouselStyle.instructions, starterSlug: carouselStyle.starterSlug, createdAt: carouselStyle.createdAt, updatedAt: carouselStyle.updatedAt })
    .from(carouselStyle)
    .where(eq(carouselStyle.id, styleId))
    .get()
  if (!row) return null
  const { starterSlug, ...fields } = row
  const images = await db
    .select({ id: carouselStyleImage.id, width: carouselStyleImage.width, height: carouselStyleImage.height, ordinal: carouselStyleImage.ordinal })
    .from(carouselStyleImage)
    .where(eq(carouselStyleImage.styleId, styleId))
    .orderBy(asc(carouselStyleImage.ordinal))
  const [carousels, made] = await Promise.all([inspirationCarousels(styleId), madeCarousels(styleId)])
  return {
    ...fields,
    starter: starterSlug !== null,
    images,
    inspirationCarousels: carousels,
    madeCarousels: made,
    isEmpty: images.length === 0 && carousels.length === 0 && made.length === 0 && row.instructions === '',
  }
}

export const listStylesInput = z.object({
  /** Defaults to the actor's first brand. */
  brandId: z.string().min(1).optional(),
})

/** A fan tile: an uploaded image, a slide of an inspiration carousel, or a slide of a carousel made in Glendy (its export's image). */
export type StyleFanTile = { kind: 'image' | 'slide'; id: string } | { kind: 'made'; id: string; ordinal: number }

export type StyleListItem = {
  id: string
  title: string
  instructions: string
  imageCount: number
  carouselCount: number
  /** The carousels made in Glendy this style holds, so a Share sheet can say which style already has one. */
  madeCarouselIds: string[]
  /** Up to three tiles for the card: uploaded images the first slide of each ready inspiration carousel, and of each ready carousel made in Glendy, in turn. */
  fan: StyleFanTile[]
  isEmpty: boolean
  /** Added from one of Glendy's starters. */
  starter: boolean
  createdAt: Date
  updatedAt: Date
}

const ids = z.array(z.string())
const madeTiles = z.array(z.object({ id: z.string(), ordinal: z.number() }))
const interleave = <T>(...lists: T[][]) => Array.from({ length: Math.max(...lists.map((l) => l.length)) }, (_, i) => lists.map((l) => l[i])).flat().filter((t): t is T => t !== undefined)

export async function listStyles(
  actor: Actor,
  input: z.input<typeof listStylesInput>,
): Promise<{ ok: true; brandId: string; styles: StyleListItem[]; starters: StarterOffer[] } | Fail<'not_found'>> {
  const { brandId } = listStylesInput.parse(input)
  const owned = await ownedBrand(actor.userId, brandId)
  if (!owned) return { ok: false, error: 'not_found' }
  const [styles, starters] = await Promise.all([brandStyles(owned.id), starterOffers(owned.id)])
  return { ok: true, brandId: owned.id, styles, starters }
}

/** A brand's styles, newest first, for a caller that already knows the brand is the actor's. */
export async function brandStyles(brandId: string): Promise<StyleListItem[]> {
  const rows = await db
    .select({
      id: carouselStyle.id,
      title: carouselStyle.title,
      instructions: sql<string>`substr(${carouselStyle.instructions}, 1, ${CARD_INSTRUCTIONS_CHARS})`,
      starterSlug: carouselStyle.starterSlug,
      createdAt: carouselStyle.createdAt,
      updatedAt: carouselStyle.updatedAt,
      // Spelled out: drizzle writes no table alias in a subquery, and i.id would shadow carousel_style.id.
      imageCount: sql<number>`(select count(*) from ${carouselStyleImage} i where i.style_id = carousel_style.id)`,
      carouselCount: sql<number>`(select count(*) from ${carouselStylePost} l where l.style_id = carousel_style.id) + (select count(*) from ${carouselStyleCarousel} m where m.style_id = carousel_style.id)`,
      madeIds: sql<string>`(select json_group_array(m.carousel_id) from ${carouselStyleCarousel} m where m.style_id = carousel_style.id)`,
      fan: sql<string>`(select json_group_array(id) from (select i.id from ${carouselStyleImage} i where i.style_id = carousel_style.id order by i.ordinal limit 3))`,
      // The first image slide of each ready linked carousel, oldest link first. Readiness matches inspirationState.
      slides: sql<string>`(select json_group_array(id) from (
        select a.id from ${carouselStylePost} l
        join ${post} p on p.id = l.post_id and p.process_status = 'ready' and p.media_type = 'carousel'
        join ${postAsset} a on a.post_id = l.post_id and a.role = 'image'
          and a.ordinal = (select min(f.ordinal) from ${postAsset} f where f.post_id = l.post_id and f.role = 'image')
        where l.style_id = carousel_style.id order by l.created_at, l.post_id limit 3))`,
      // The first picked slide of each ready carousel made in Glendy, oldest first. Readiness matches madeCarouselState.
      made: sql<string>`(select json_group_array(json_object('id', export_id, 'ordinal', ordinal)) from (
        select e.id as export_id, (select min(x.ordinal) from ${carouselExportImage} x where x.export_id = e.id
          and (m.slide_ordinals is null or x.ordinal in (select value from json_each(m.slide_ordinals)))) as ordinal
        from ${carouselStyleCarousel} m
        join carousel_export e on e.id = ${shownExportId('m.carousel_id')} and e.status = 'ready'
        where m.style_id = carousel_style.id and ordinal is not null order by m.created_at, m.carousel_id limit 3))`,
    })
    .from(carouselStyle)
    .where(eq(carouselStyle.brandId, brandId))
    .orderBy(desc(carouselStyle.updatedAt), desc(carouselStyle.id))
  return rows.map(({ fan, slides, made, madeIds, starterSlug, ...row }) => ({
    ...row,
    madeCarouselIds: ids.parse(JSON.parse(madeIds)),
    starter: starterSlug !== null,
    fan: interleave<StyleFanTile>(
      ids.parse(JSON.parse(fan)).map((id) => ({ kind: 'image' as const, id })),
      ids.parse(JSON.parse(slides)).map((id) => ({ kind: 'slide' as const, id })),
      madeTiles.parse(JSON.parse(made)).map((tile) => ({ kind: 'made' as const, ...tile })),
    ).slice(0, 3),
    isEmpty: row.imageCount === 0 && row.carouselCount === 0 && row.instructions === '',
  }))
}

export const restoreStartersInput = z.object({
  /** Defaults to the actor's first brand. */
  brandId: z.string().min(1).optional(),
  /** Which starters to add back. Omitted adds every one the brand is missing. */
  slugs: z.array(z.enum(STARTER_SLUGS as [string, ...string[]])).optional(),
})

/** Adds Glendy's starter styles back to the actor's brand. Idempotent: a starter the brand already has is skipped. */
export async function restoreStarters(
  actor: Actor,
  input: z.infer<typeof restoreStartersInput>,
): Promise<{ ok: true; styleIds: string[] } | Fail<'not_found' | 'too_many_styles'>> {
  const owned = await ownedBrand(actor.userId, input.brandId)
  if (!owned) return { ok: false, error: 'not_found' }
  const wanted = (await starterOffers(owned.id)).filter((s) => !input.slugs || input.slugs.includes(s.slug))
  const [{ n }] = await db.select({ n: count() }).from(carouselStyle).where(eq(carouselStyle.brandId, owned.id))
  if (n + wanted.length > MAX_STYLES) return { ok: false, error: 'too_many_styles' }
  return { ok: true, styleIds: await addStarterStyles(owned.id, actor.userId, input.slugs) }
}

export const getStyleInput = z.object({ styleId: z.string().min(1) })

export async function getStyle(actor: Actor, input: z.infer<typeof getStyleInput>): Promise<{ ok: true; style: StyleView } | Fail<'not_found'>> {
  const owned = await ownedStyle(actor.userId, input.styleId)
  const style = owned ? await styleView(owned.id) : null
  return style ? { ok: true, style } : { ok: false, error: 'not_found' }
}

export const createStyleInput = z.object({
  brandId: z.string().min(1).optional(),
  /** Made by the client, so a double submit is one style. */
  id: z.uuid(),
  title: z.string().optional(),
  instructions: z.string().optional(),
})

/** Creates a style, or returns the one this id already made. */
export async function createStyle(
  actor: Actor,
  input: z.infer<typeof createStyleInput>,
): Promise<{ ok: true; style: StyleView; created: boolean } | Fail<'not_found' | 'too_many_styles' | 'too_long'>> {
  const owned = await ownedBrand(actor.userId, input.brandId)
  if (!owned) return { ok: false, error: 'not_found' }
  const existing = await db.select({ brandId: carouselStyle.brandId }).from(carouselStyle).where(eq(carouselStyle.id, input.id)).get()
  if (existing) {
    const style = existing.brandId === owned.id ? await styleView(input.id) : null
    return style ? { ok: true, style, created: false } : { ok: false, error: 'not_found' }
  }
  if (tooLong(input)) return { ok: false, error: 'too_long' }
  const [{ n }] = await db.select({ n: count() }).from(carouselStyle).where(eq(carouselStyle.brandId, owned.id))
  if (n >= MAX_STYLES) return { ok: false, error: 'too_many_styles' }
  await db
    .insert(carouselStyle)
    .values({
      id: input.id,
      brandId: owned.id,
      createdByUserId: actor.userId,
      title: storedTitle(input.title ?? ''),
      instructions: storedInstructions(input.instructions ?? ''),
    })
    .onConflictDoNothing()
  const style = await styleView(input.id)
  return style ? { ok: true, style, created: true } : { ok: false, error: 'not_found' }
}

export const updateStyleInput = z.object({
  styleId: z.string().min(1),
  title: z.string().optional(),
  instructions: z.string().optional(),
})

/** Writes only the fields given, so a title save never overwrites instructions typed in another tab. */
export async function updateStyle(
  actor: Actor,
  input: z.infer<typeof updateStyleInput>,
): Promise<{ ok: true; style: StyleView } | Fail<'not_found' | 'too_long'>> {
  const owned = await ownedStyle(actor.userId, input.styleId)
  if (!owned) return { ok: false, error: 'not_found' }
  if (tooLong(input)) return { ok: false, error: 'too_long' }
  await db
    .update(carouselStyle)
    .set({
      updatedAt: new Date(),
      ...(input.title !== undefined && { title: storedTitle(input.title) }),
      ...(input.instructions !== undefined && { instructions: storedInstructions(input.instructions) }),
    })
    .where(eq(carouselStyle.id, owned.id))
  const style = await styleView(owned.id)
  return style ? { ok: true, style } : { ok: false, error: 'not_found' }
}

export const deleteStyleInput = z.object({ styleId: z.string().min(1) })

/** Deletes a style and its images. Idempotent: a style that is gone, or was never the actor's, returns ok. */
export async function deleteStyle(actor: Actor, input: z.infer<typeof deleteStyleInput>): Promise<{ ok: true }> {
  const owned = await ownedStyle(actor.userId, input.styleId)
  if (!owned) return { ok: true }
  await deleteAll(stylePrefix(owned.brandId, owned.id))
  await db.delete(carouselStyle).where(eq(carouselStyle.id, owned.id))
  return { ok: true }
}

export const addStyleImageInput = z.object({
  styleId: z.string().min(1),
  /** Made by the client before the upload, so a retried upload is the same image. */
  imageId: z.uuid(),
  fileName: z.string().trim().min(1).max(200),
  contentType: z.string(),
  bytes: z.instanceof(Uint8Array),
})

/** Stores a reference slide at the end of the style. A retry with the same `imageId` returns the image it made. */
export async function addStyleImage(
  actor: Actor,
  input: z.infer<typeof addStyleImageInput>,
): Promise<{ ok: true; image: StyleImageView; created: boolean } | Fail<'not_found' | 'unsupported_type' | 'too_large' | 'too_many_images'>> {
  const owned = await ownedStyle(actor.userId, input.styleId)
  if (!owned) return { ok: false, error: 'not_found' }
  const existing = await image(input.imageId)
  if (existing) return existing.styleId === owned.id ? { ok: true, image: existing.view, created: false } : { ok: false, error: 'not_found' }

  const refused = refusal({ type: input.contentType, size: input.bytes.byteLength })
  if (refused) return { ok: false, error: refused }
  const size = imageSize(input.bytes, input.contentType)
  if (!size) return { ok: false, error: 'unsupported_type' }
  const imageCount = sql<number>`(select count(*) from ${carouselStyleImage} where ${carouselStyleImage.styleId} = ${owned.id})`
  const stillUnderImageLimit = sql`${imageCount} < ${MAX_IMAGES}`
  const [{ n }] = await db.select({ n: count() }).from(carouselStyleImage).where(eq(carouselStyleImage.styleId, owned.id))
  if (n >= MAX_IMAGES) return { ok: false, error: 'too_many_images' }

  const key = imageKey(owned.brandId, owned.id, input.imageId)
  await env.MEDIA.put(key, input.bytes, { httpMetadata: { contentType: input.contentType } })
  const [inserted] = await db.batch([
    db
      .insert(carouselStyleImage)
      .select(
        db
          .select({
            id: sql`${input.imageId}`.as('id'),
            styleId: carouselStyle.id,
            ordinal: sql`(select coalesce(max(${carouselStyleImage.ordinal}) + 1, 0) from ${carouselStyleImage} where ${carouselStyleImage.styleId} = ${owned.id})`.as('ordinal'),
            r2Key: sql`${key}`.as('r2_key'),
            fileName: sql`${input.fileName}`.as('file_name'),
            contentType: sql`${input.contentType}`.as('content_type'),
            sizeBytes: sql`${input.bytes.byteLength}`.as('size_bytes'),
            width: sql`${size.width}`.as('width'),
            height: sql`${size.height}`.as('height'),
            createdAt: sql`(unixepoch() * 1000)`.as('created_at'),
          })
          .from(carouselStyle)
          .where(and(eq(carouselStyle.id, owned.id), stillUnderImageLimit)),
      )
      .onConflictDoNothing()
      .returning({ id: carouselStyleImage.id }),
    touch(owned.id),
  ])
  const saved = await image(input.imageId)
  if (saved?.styleId === owned.id) return { ok: true, image: saved.view, created: inserted.length > 0 }
  if (!saved) await env.MEDIA.delete(key)
  return { ok: false, error: saved ? 'not_found' : 'too_many_images' }
}

async function image(imageId: string) {
  const row = await db
    .select({ styleId: carouselStyleImage.styleId, id: carouselStyleImage.id, width: carouselStyleImage.width, height: carouselStyleImage.height, ordinal: carouselStyleImage.ordinal })
    .from(carouselStyleImage)
    .where(eq(carouselStyleImage.id, imageId))
    .get()
  if (!row) return null
  const { styleId, ...view } = row
  return { styleId, view }
}

export const removeStyleImageInput = z.object({ styleId: z.string().min(1), imageId: z.string().min(1) })

/** Removes a reference slide and closes the gap it leaves in the order. Idempotent. */
export async function removeStyleImage(actor: Actor, input: z.infer<typeof removeStyleImageInput>): Promise<{ ok: true }> {
  const owned = await ownedStyle(actor.userId, input.styleId)
  if (!owned) return { ok: true }
  const row = await db
    .select({ key: carouselStyleImage.r2Key })
    .from(carouselStyleImage)
    .where(and(eq(carouselStyleImage.id, input.imageId), eq(carouselStyleImage.styleId, owned.id)))
    .get()
  if (!row) return { ok: true }
  await db.batch([
    db.delete(carouselStyleImage).where(eq(carouselStyleImage.id, input.imageId)),
    db
      .update(carouselStyleImage)
      .set({ ordinal: sql`(select count(*) from ${carouselStyleImage} o where o.style_id = carousel_style_image.style_id and o.ordinal < carousel_style_image.ordinal)` })
      .where(eq(carouselStyleImage.styleId, owned.id)),
    touch(owned.id),
  ])
  if (!isStarterAssetKey(row.key)) await env.MEDIA.delete(row.key)
  return { ok: true }
}

export const reorderStyleImagesInput = z.object({ styleId: z.string().min(1), imageIds: z.array(z.string().min(1)).max(MAX_IMAGES) })

/** Puts the style's images in the order given, cover first. `imageIds` must name each of its images exactly once. */
export async function reorderStyleImages(
  actor: Actor,
  input: z.infer<typeof reorderStyleImagesInput>,
): Promise<{ ok: true; images: StyleImageView[] } | Fail<'not_found' | 'invalid_order'>> {
  const owned = await ownedStyle(actor.userId, input.styleId)
  if (!owned) return { ok: false, error: 'not_found' }
  const current = await db.select({ id: carouselStyleImage.id }).from(carouselStyleImage).where(eq(carouselStyleImage.styleId, owned.id))
  const ids = new Set(current.map((r) => r.id))
  if (new Set(input.imageIds).size !== input.imageIds.length || input.imageIds.length !== ids.size || !input.imageIds.every((id) => ids.has(id))) {
    return { ok: false, error: 'invalid_order' }
  }
  await db.batch([
    touch(owned.id),
    ...input.imageIds.map((id, ordinal) => db.update(carouselStyleImage).set({ ordinal }).where(eq(carouselStyleImage.id, id))),
  ])
  const style = await styleView(owned.id)
  return style ? { ok: true, images: style.images } : { ok: false, error: 'not_found' }
}

export const styleImageKeyInput = z.object({ styleId: z.string().min(1), imageId: z.string().min(1) })

export async function styleImageKey(actor: Actor, input: z.infer<typeof styleImageKeyInput>) {
  const row = await db
    .select({ key: carouselStyleImage.r2Key, contentType: carouselStyleImage.contentType })
    .from(carouselStyleImage)
    .innerJoin(carouselStyle, eq(carouselStyle.id, carouselStyleImage.styleId))
    .innerJoin(brand, eq(brand.id, carouselStyle.brandId))
    .where(and(eq(carouselStyleImage.id, input.imageId), eq(carouselStyle.id, input.styleId), eq(brand.ownerUserId, actor.userId)))
    .get()
  return row ? ({ ok: true, ...row } as const) : ({ ok: false, error: 'not_found' } as const)
}

/** A style as a model reads it: its words, and each reference image's R2 key and identity, in the order it sees them. A starter's slides are its shared copies. */
export type StyleSnapshot = { id: string; title: string; instructions: string; references: { key: string; contentType: string; reference: StyleImageReference }[] }

/**
 * A brand's style for the model: its title and instructions, and every reference image, the uploaded ones by ordinal,
 * then the slides of its ready carousels made in Glendy, then those of its ready inspiration carousels, each in link
 * order. Null when the style is not that brand's, so a caller checks ownership and snapshots in one call.
 */
export async function styleSnapshot(brandId: string, styleId: string): Promise<StyleSnapshot | null> {
  const style = await db
    .select({ id: carouselStyle.id, title: carouselStyle.title, instructions: carouselStyle.instructions })
    .from(carouselStyle)
    .where(and(eq(carouselStyle.id, styleId), eq(carouselStyle.brandId, brandId)))
    .get()
  if (!style) return null
  const images = await db
    .select({ id: carouselStyleImage.id, key: carouselStyleImage.r2Key, contentType: carouselStyleImage.contentType })
    .from(carouselStyleImage)
    .where(eq(carouselStyleImage.styleId, styleId))
    .orderBy(asc(carouselStyleImage.ordinal))
  const slideIds = (await inspirationCarousels(styleId)).flatMap((c) => c.slides.map((s) => s.assetId))
  const rows = slideIds.length ? await db.select({ id: postAsset.id, key: postAsset.r2Key, contentType: postAsset.contentType }).from(postAsset).where(inArray(postAsset.id, slideIds)) : []
  const byId = new Map(rows.map((r) => [r.id, { key: r.key, contentType: r.contentType, reference: { kind: 'inspiration' as const, assetId: r.id } }]))
  const slides = slideIds.flatMap((id) => byId.get(id) ?? [])
  const madeSlides = (await madeCarousels(styleId)).flatMap((c) => c.slides.map((s) => ({ exportId: c.exportId as string, ordinal: s.ordinal })))
  const madeRows = madeSlides.length
    ? await db
        .select({ exportId: carouselExportImage.exportId, ordinal: carouselExportImage.ordinal, key: carouselExportImage.r2Key })
        .from(carouselExportImage)
        .where(inArray(carouselExportImage.exportId, [...new Set(madeSlides.map((s) => s.exportId))]))
    : []
  const made = madeSlides
    .flatMap((s) => madeRows.find((r) => r.exportId === s.exportId && r.ordinal === s.ordinal) ?? [])
    .map(({ key, exportId, ordinal }) => ({ key, contentType: 'image/jpeg', reference: { kind: 'made' as const, exportId, ordinal } }))
  const uploaded = images.map(({ id, key, contentType }) => ({ key: isStarterAssetKey(key) ? starterObjectKey(key) : key, contentType, reference: { kind: 'image' as const, imageId: id } }))
  return { ...style, references: [...uploaded, ...made, ...slides] }
}

/** The resized JPEGs one `get_style` response carries at most, so an MCP client or the board chat can take each page. */
export const STYLE_PAGE_BYTES = 2 * 1024 * 1024

export const styleReferencePageInput = getStyleInput.extend(PageArgs.shape)

/**
 * One page of an owned style's reference images, as resized JPEGs, within `STYLE_PAGE_BYTES`. Each reference says
 * which it is, in `get_style_image`'s terms, and has a null image when it can't be read (gone, unsupported, too big).
 */
export async function styleReferencePage(
  actor: Actor,
  input: z.infer<typeof styleReferencePageInput>,
): Promise<{ ok: true; references: { reference: StyleImageReference; image: ModelImage | null }[]; total: number; nextCursor: string | null } | { ok: false; error: 'not_found' | 'bad_cursor' }> {
  const owned = await ownedStyle(actor.userId, input.styleId)
  const snapshot = owned ? await styleSnapshot(owned.brandId, owned.id) : null
  if (!snapshot) return { ok: false, error: 'not_found' }
  const read = await readPage(snapshot.references, input, async (r) => {
    const got = await readImageForModel({ key: r.key, contentType: r.contentType })
    return got.ok ? got.image : null
  }, { bytes: STYLE_PAGE_BYTES, size: (image) => image?.bytes.byteLength ?? 0 })
  if (!read.ok) return read
  return { ok: true, references: read.page.map(({ item, read: image }) => ({ reference: item.reference, image })), total: snapshot.references.length, nextCursor: read.nextCursor }
}

const styleRefId = z.string().min(1)

export const styleImageReferenceInput = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('image'),
    imageId: styleRefId.describe('Uploaded or starter style image id from get_style().style.images[].id.'),
  }),
  z.object({
    kind: z.literal('inspiration'),
    assetId: styleRefId.describe('Inspiration slide assetId from get_style().style.inspirationCarousels[].slides[].assetId.'),
  }),
  z.object({
    kind: z.literal('made'),
    exportId: styleRefId.describe('Made carousel exportId from get_style().style.madeCarousels[].exportId.'),
    ordinal: z.number().int().min(0).describe('0-based slide ordinal from get_style().style.madeCarousels[].slides[].ordinal.'),
  }),
])

export const getStyleImageInput = z.object({
  styleId: styleRefId.describe('Style id from list_styles or get_style.'),
  reference: styleImageReferenceInput.describe('Which reference image of the style to fetch.'),
})

export type StyleImageReference = z.infer<typeof styleImageReferenceInput>

/**
 * Reads one specific reference image of an owned style (uploaded/starter image, inspiration carousel slide,
 * or selected slide of a Glendy-made carousel) and returns a resized JPEG preview.
 */
export async function getStyleImage(
  actor: Actor,
  raw: z.input<typeof getStyleImageInput>,
): Promise<{ ok: true; styleId: string; reference: StyleImageReference; image: ModelImage } | { ok: false; error: ImageReadError }> {
  const { styleId, reference } = getStyleImageInput.parse(raw)

  let key: string
  let contentType: string | undefined

  if (reference.kind === 'image') {
    const found = await styleImageKey(actor, { styleId, imageId: reference.imageId })
    if (!found.ok) return { ok: false, error: 'not_found' }
    key = isStarterAssetKey(found.key) ? starterObjectKey(found.key) : found.key
    contentType = found.contentType
  } else if (reference.kind === 'inspiration') {
    const found = await inspirationSlideKey(actor, { styleId, assetId: reference.assetId })
    if (!found.ok) return { ok: false, error: 'not_found' }
    key = found.key
    contentType = found.contentType
  } else {
    const owned = await ownedStyle(actor.userId, styleId)
    if (!owned) return { ok: false, error: 'not_found' }
    const linked = (await madeCarousels(owned.id)).find(
      (c) => c.state === 'ready' && c.exportId === reference.exportId && c.slides.some((s) => s.ordinal === reference.ordinal),
    )
    if (!linked) return { ok: false, error: 'not_found' }
    const found = await db
      .select({ key: carouselExportImage.r2Key })
      .from(carouselExportImage)
      .where(and(eq(carouselExportImage.exportId, reference.exportId), eq(carouselExportImage.ordinal, reference.ordinal)))
      .get()
    if (!found) return { ok: false, error: 'not_found' }
    key = found.key
    contentType = 'image/jpeg'
  }

  const read = await readImageForModel({ key, contentType })
  if (!read.ok) return read

  return { ok: true, styleId, reference, image: read.image }
}
