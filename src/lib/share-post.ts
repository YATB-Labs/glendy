// Which of a brand's accounts the editor's Share sheet can post a carousel to, and why one can't.
import type { PublishTarget } from '#/server/publish/jobs'
import { EXPORT_SIZE, type Aspect } from './carousel-doc'
import { instagramProblem } from './meta-publish'

/** Why an account can't take this carousel: what stops posting to it at all, or what this carousel is. */
export type PostBlock = NonNullable<PublishTarget['blocked']> | 'no_carousel' | 'aspect'

type Account = Pick<PublishTarget, 'platform' | 'blocked' | 'kinds' | 'maxItems'>
type Carousel = { count: number; aspect: Aspect }

/** In order: the first rule that holds is the reason. The slides are exported as photos, one file each. */
const RULES: readonly (readonly [PostBlock, (account: Account, carousel: Carousel) => boolean])[] = [
  ['no_carousel', (account, { count }) => !account.kinds.includes('image') || account.maxItems < count],
  [
    'aspect',
    (account, { aspect }) => {
      const [width, height] = EXPORT_SIZE[aspect]
      return account.platform === 'instagram' && instagramProblem({ kind: 'image', sizeBytes: 0, durationMs: null, width, height }) !== null
    },
  ],
]

/** Null when the account can take `count` slides drawn at `aspect`; else the reason it can't. */
export function postable(account: Account, carousel: Carousel): PostBlock | null {
  return account.blocked ?? RULES.find(([, holds]) => holds(account, carousel))?.[0] ?? null
}
