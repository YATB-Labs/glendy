// The image sizes each platform uses, for the size picker and the MCP guide. Every one makes a size slides can have.
import type { PlainKey } from '#/i18n/translate'
import { MIN_SIDE, exportSize, ratioAspect, sizeAspect, type Aspect } from './carousel-doc'

type Spec = `${number}x${number}` | `${number}:${number}`

/** The size to make for a platform's own: its ratio at our usual size, or its px, enlarged by whole steps when a side is too short for a slide. */
function made(spec: Spec): { aspect: Aspect; times: number } {
  const [width, height] = spec.split(/[x:]/).map(Number)
  const times = spec.includes(':') ? 1 : Math.ceil(MIN_SIDE / Math.min(width, height))
  const aspect = spec.includes(':') ? ratioAspect(width, height) : sizeAspect(width * times, height * times)
  if (!aspect) throw new Error(`No slide can be ${spec}`)
  return { aspect, times }
}
/** The message that names what the size is for. */
export type SizeUse = Extract<PlainKey, `editor.use${string}`>
const size = (use: SizeUse, spec: Spec, posts = false) => ({ use, spec, posts, ...made(spec) })

/** `posts` marks what a carousel posted from the app becomes. The rest is to download. */
export const PLATFORM_SIZES = [
  {
    name: 'Instagram',
    sizes: [size('editor.usePictureSquare', '1080x1080', true), size('editor.usePictureLandscape', '1350x1080', true), size('editor.usePicturePortrait', '1080x1350', true), size('editor.useStory', '1080x1920')],
  },
  {
    name: 'Facebook',
    sizes: [
      size('editor.useTimeline', '1200x630', true),
      size('editor.useHighlighted', '1200x717', true),
      size('editor.useLinkRectangular', '1200x628'),
      size('editor.useLinkSquare', '154x154'),
      size('editor.useEventCover', '1920x1080'),
    ],
  },
  {
    name: 'X (Twitter)',
    sizes: [
      size('editor.useSingleImage', '1200x675'),
      size('editor.useTwoImages', '700x800'),
      size('editor.useThreeImagesFirst', '700x800'),
      size('editor.useThreeImagesRest', '1200x686'),
      size('editor.useFourImages', '1200x600'),
      size('editor.useLink', '1200x628'),
      size('editor.useProfileHeader', '1500x500'),
    ],
  },
  { name: 'YouTube', sizes: [size('editor.useThumbnail', '1280x720'), size('editor.useCommunityPost', '1:1')] },
  {
    name: 'Pinterest',
    sizes: [size('editor.usePin1', '2:3'), size('editor.usePin2', '9:16'), size('editor.usePin3', '600x236'), size('editor.usePin4', '1000x1500'), size('editor.useBoardLarge', '222x150'), size('editor.useBoardSmall', '55x55')],
  },
  { name: 'LinkedIn', sizes: [size('editor.useLink', '552x289'), size('editor.useSingleImage', '1200x627'), size('editor.useCompanyMain', '1128x376'), size('editor.useCompanyPhoto', '264x176')] },
  { name: 'Reddit', sizes: [size('editor.usePictureSquare', '606x606')] },
  { name: 'Snapchat', sizes: [size('editor.useStory', '1080x1920'), size('editor.useGeofilter', '1080x1920')] },
]
export type PlatformSizes = (typeof PLATFORM_SIZES)[number]

/** An aspect's ratio in its smallest whole numbers, such as 3 and 4, or against 1 when those are long, such as 1.91 and 1. */
export function ratioOf(aspect: Aspect): readonly [string, string] {
  const [width, height] = exportSize(aspect)
  const divisor = (a: number, b: number): number => (b ? divisor(b, a % b) : a)
  const by = divisor(width, height)
  if (Math.max(width, height) / by <= 21) return [String(width / by), String(height / by)]
  const short = Math.min(width, height)
  return [String(Number((width / short).toFixed(2))), String(Number((height / short).toFixed(2)))]
}
