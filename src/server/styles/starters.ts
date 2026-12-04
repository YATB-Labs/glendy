import { and, eq, isNotNull } from 'drizzle-orm'
import { db } from '#/server/db/client'
import { carouselStyle, carouselStyleImage } from '#/server/db/schema'

export const ASSET_KEY_PREFIX = 'asset:'

export const isStarterAssetKey = (key: string) => key.startsWith(ASSET_KEY_PREFIX)
export const starterAssetPath = (key: string) => key.slice(ASSET_KEY_PREFIX.length).split('#')[0]
/** Where R2 keeps the one copy of a starter slide that every brand's draft model reads (`npm run starters:r2` puts them there). */
export const starterObjectKey = (key: string) => starterAssetPath(key).slice(1)

type StarterSlide = {
  fileName: string
  path: string
  width: number
  height: number
  sizeBytes: number
}

export type StarterStyle = {
  slug: string
  title: string
  instructions: string
  slides: readonly StarterSlide[]
}

const slidesFor = (slug: string, width: number, height: number, sizes: readonly number[]): readonly StarterSlide[] =>
  sizes.map((sizeBytes, i) => {
    const fileName = `slide-${String(i + 1).padStart(2, '0')}.jpg`
    return { fileName, path: `/starter-styles/${slug}/${fileName}`, width, height, sizeBytes }
  })

export const STARTER_STYLES: readonly StarterStyle[] = [
  {
    slug: 'split-dialogue',
    title: 'Split-Screen Podcast',
    instructions: [
      'Two equal horizontal frames stacked vertically with a thin crisp white divider between them.',
      'Use warm studio or candid video frames, alternating speakers or two moments of the same point.',
      'Center clean chartreuse/soft lime-yellow sans-serif subtitles near the bottom of each panel with a soft dark drop shadow.',
      'Keep each caption short and conversational (one punchy sentence per panel).',
      'Optional minimal uppercase brand watermark in the top-right corner, ending on a single-panel editorial CTA slide.',
    ].join('\n'),
    slides: slidesFor('split-dialogue', 1080, 1440, [294754, 322432, 308230, 301821, 312804, 318877, 511385]),
  },
  {
    slug: 'editorial-guide',
    title: 'Editorial Photo Guide',
    instructions: [
      'Full-bleed candid photography with a deep black bottom vignette gradient for crisp readability.',
      'Left-align all text in the lower third: bold all-caps white or sky-blue sans-serif section header, uppercase serif takeaway with one warm-yellow accent phrase, and 3–4 short italic serif bullet points.',
      'Slide 1 is a bold 3-line all-caps hook with a light-blue serif subheadline; close on a centered CTA slide.',
      'Keep copy tight, scannable, and magazine-editorial.',
    ].join('\n'),
    slides: slidesFor('editorial-guide', 1086, 1448, [343316, 525394, 512457, 548010, 355582, 480826, 551955, 488901, 547070]),
  },
  {
    slug: 'editorial-spotlight',
    title: 'Editorial Spotlight',
    instructions: [
      'Warm lifestyle photography in the lower half with a smooth dark gradient vignette at the top.',
      'Place bold all-caps white sans-serif headlines in the upper third, highlighting one key word in bright yellow or sky blue.',
      'Pair with a clean serif subheadline or 2-line takeaway directly underneath.',
      'For spotlight/item slides, float a crisp centered portrait card over a softly darkened background with centered yellow serif title, bold white caps label, and sky-blue serif summary at the bottom.',
    ].join('\n'),
    slides: slidesFor('editorial-spotlight', 1086, 1448, [429878, 358255, 295340, 295189, 325025, 239333, 288479, 216597, 346175, 325574]),
  },
  {
    slug: 'scrapbook-editorial',
    title: 'Scrapbook Editorial',
    instructions: [
      'Soft textured warm off-white paper grain background with generous margins.',
      'Use expressive dark espresso-brown condensed serif headlines (italic on slide 1, upright on body slides).',
      'Slide 1 pairs the large italic headline at the top with a crisp white-outlined centered cutout and subtle accent hearts.',
      'Body slides center a crisp rectangular photo between the headline and a short 1–2 sentence dark-brown sans-serif explanation, with a tiny brand header at top, closing on an inverse dark-espresso CTA slide.',
    ].join('\n'),
    slides: slidesFor('scrapbook-editorial', 1121, 1403, [407841, 428762, 412988, 491286, 484722, 463343, 491820, 477903, 464572]),
  },
  {
    slug: 'clean-breakdown',
    title: 'Clean White Breakdown',
    instructions: [
      'Pure crisp white background with generous whitespace and centered composition.',
      'Use tall condensed high-contrast black serif headlines, accenting one key word in vivid royal blue on the cover.',
      'Pair each point with a bold medium-gray sans-serif subtitle, a short 2-line take, a centered minimalist visual or framed mockup, and a crisp bottom takeaway.',
      'Add a subtle "swipe →" prompt on slide 1, a clean comparison/checklist toward the end, and a bold closing CTA.',
    ].join('\n'),
    slides: slidesFor('clean-breakdown', 1080, 1380, [248143, 199930, 222999, 201652, 211044, 326851, 283636, 238455]),
  },
]

export const STARTER_SLUGS = STARTER_STYLES.map((s) => s.slug)

/** A starter style the brand doesn't have, as the library offers it: its first three slides make the card's fan. */
export type StarterOffer = { slug: string; title: string; slideCount: number; covers: string[] }

async function missingStarters(brandId: string) {
  const rows = await db.select({ slug: carouselStyle.starterSlug }).from(carouselStyle).where(and(eq(carouselStyle.brandId, brandId), isNotNull(carouselStyle.starterSlug)))
  const have = new Set(rows.map((r) => r.slug))
  return STARTER_STYLES.filter((s) => !have.has(s.slug))
}

/** The starters a brand has deleted or never had, in catalog order. */
export async function starterOffers(brandId: string): Promise<StarterOffer[]> {
  return (await missingStarters(brandId)).map((s) => ({ slug: s.slug, title: s.title, slideCount: s.slides.length, covers: s.slides.slice(0, 3).map((slide) => slide.path) }))
}

/** Adds the given starters (all by default) that the brand doesn't have yet, and returns the new styles' ids. */
export async function addStarterStyles(brandId: string, userId: string, slugs: readonly string[] = STARTER_SLUGS): Promise<string[]> {
  const adding = (await missingStarters(brandId)).filter((s) => slugs.includes(s.slug))
  if (adding.length === 0) return []
  const now = Date.now()
  const styles = adding.map((starter, index) => {
    // A second apart, so the library (newest first) shows them in catalog order.
    const at = new Date(now - index * 1000)
    const id = crypto.randomUUID()
    const style = { id, brandId, createdByUserId: userId, title: starter.title, instructions: starter.instructions, starterSlug: starter.slug, createdAt: at, updatedAt: at }
    const images = starter.slides.map((slide, ordinal) => {
      const imageId = crypto.randomUUID()
      // r2_key is unique across brands, so the image id rides along after a `#` that starterAssetPath drops.
      return { id: imageId, styleId: id, ordinal, r2Key: `${ASSET_KEY_PREFIX}${slide.path}#${imageId}`, fileName: slide.fileName, contentType: 'image/jpeg', sizeBytes: slide.sizeBytes, width: slide.width, height: slide.height, createdAt: at }
    })
    return { style, images }
  })
  try {
    // A row a statement: D1 binds at most 100 parameters to one, and the five starters' slides alone are 430.
    const [first, ...rest] = styles.flatMap((s) => [db.insert(carouselStyle).values(s.style), ...s.images.map((image) => db.insert(carouselStyleImage).values(image))])
    await db.batch([first, ...rest])
  } catch (error) {
    // A concurrent call (a double click) added them first, and the unique (brand, starter) index refused ours.
    const stillMissing = (await missingStarters(brandId)).some((s) => slugs.includes(s.slug))
    if (stillMissing) throw error
    return []
  }
  return styles.map((s) => s.style.id)
}
