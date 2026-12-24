// Real content for the landing page's demos, from the founder’s own YATB brand (@youraveragetechbro), copied out of
// production with his OK: Reel covers, uploads, his saved style's slides, and his "How to Become an AI-Native Dev" carousels
// (src/lib/landing-yatb/part*.json, each the carousel's doc with its board frames left out). Files are in public/landing/yatb,
// and Part 1's in R2 (landing-yatb/r2-files.json, put there by `npm run starters:r2`).
import type { CarouselDoc } from '#/lib/carousel-doc'
import part1 from './landing-yatb/part1.json' with { type: 'json' }
import part2 from './landing-yatb/part2.json' with { type: 'json' }

const DIR = '/landing/yatb'
const PART1 = '/site/landing/ai-native-part-1'
const yatbPhoto = (photoId: string) => `${DIR}/photos/${photoId}.jpg`

/** The carousels on the hero board, a row each. */
export const YATB_TAKES = [
  // Its saved title is "Ep. 1 · Style comparison (YATB / A / B / C)", from when its styles were being picked.
  { name: 'How to Become an AI-Native Dev · Part 1 of 7', doc: part1 as CarouselDoc, photoSrc: (photoId: string) => `${PART1}/photos/${photoId}.jpg` },
  { name: 'How to Become an AI-Native Dev · Part 2 of 7', doc: part2 as CarouselDoc, photoSrc: yatbPhoto },
]

/** His Reels, newest first, as the video picker shows them. */
export const YATB_REELS = ['software-dying', 'ai-agents', 'tech-stack', 'system-1', 'three-agents', 'ai-native-ep2', 'went-viral'].map((slug) => `${DIR}/covers/${slug}.jpg`)

/** His YATB style's first slides, then the starter styles every brand gets. */
export const YATB_STYLES = [
  { title: 'YATB', mine: true, slides: [1, 2, 3].map((n) => `${DIR}/ainative/0${n}.jpg`) },
  ...[
    ['Editorial Spotlight', 'editorial-spotlight/v3'],
    ['Clean White Breakdown', 'clean-breakdown'],
    ['Scrapbook Editorial', 'scrapbook-editorial/v3'],
    ['Split-Screen Podcast', 'split-dialogue/v3'],
  ].map(([title, directory]) => ({ title, mine: false, slides: [1, 2, 3].map((n) => `/starter-styles/${directory}/slide-0${n}.jpg`) })),
]

/** Six of his uploads (Uploads in the app): desk and camera b-roll and a screen. */
export const YATB_UPLOADS = Array.from({ length: 6 }, (_, i) => `${DIR}/uploads/0${i + 1}.jpg`)

/** Part 1 as exported for posting, one JPEG per slide. */
export const YATB_POSTED = Array.from({ length: part1.slides.length }, (_, i) => `${PART1}/0${i + 1}.jpg`)
/** The first seconds of the TikTok that Part 1 was made from, muted. */
export const YATB_VIDEO = { src: `${PART1}/source.mp4`, poster: `${PART1}/source-poster.jpg` }
export const YATB_AVATAR = yatbPhoto('ph_1c791769ebac')
export const YATB_HANDLE = 'youraveragetechbro'
