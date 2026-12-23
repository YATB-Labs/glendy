// The starter styles. Their slides are in R2, not in git. No imports here: scripts/starter-styles-r2.ts loads this in Node.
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

const slidesFor = (directory: string, width: number, height: number, sizes: readonly number[]): readonly StarterSlide[] =>
  sizes.map((sizeBytes, i) => {
    const fileName = `slide-${String(i + 1).padStart(2, '0')}.jpg`
    return { fileName, path: `/starter-styles/${directory}/${fileName}`, width, height, sizeBytes }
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
      'Where a base image needs cleanup, use any type of image generation: remove burned-in captions, clean up source video frames, or fix anything else that needs it.',
      'Do all decoration as editable layers in the frame where possible (divider, subtitles), not inside a generated image.',
    ].join('\n'),
    slides: slidesFor('split-dialogue/v2', 1080, 1440, [457807, 452174, 454593, 445458, 451329, 448116]),
  },
  {
    slug: 'editorial-guide',
    title: 'Editorial Photo Guide',
    instructions: [
      'Full-bleed candid photography with a deep black bottom vignette gradient for crisp readability.',
      'Left-align all text in the lower third: bold all-caps white or sky-blue sans-serif section header, uppercase serif takeaway with one warm-yellow accent phrase, and 3–4 short italic serif bullet points.',
      'Slide 1 is a bold 3-line all-caps hook with a light-blue serif subheadline.',
      'Keep copy tight, scannable, and magazine-editorial.',
    ].join('\n'),
    slides: slidesFor('editorial-guide/v2', 1086, 1448, [436795, 486582, 599733, 435086, 415868, 480393, 584461, 515572]),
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
    slides: slidesFor('editorial-spotlight/v2', 1086, 1448, [456581, 512413, 350443, 450503, 442553, 406159, 437881, 564403, 446106]),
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
