// Which of a brand's accounts the editor's Share sheet can post a carousel to, and why one can't.
import type { PublishTarget } from '#/server/publish/jobs'
import { EXPORT_SIZE, type Aspect } from './carousel-doc'
import { whatAccountGets, type TargetReason } from './publish-rules'

/** Why an account can't take this carousel: what stops posting to it at all, or what its platform makes of the slides. */
export type PostBlock = NonNullable<PublishTarget['blocked']> | TargetReason

type Account = Pick<PublishTarget, 'platform' | 'blocked'>
type Carousel = { count: number; aspect: Aspect }

/** Null when the account can take `count` slides drawn at `aspect`; else the reason it can't. The slides are exported
 *  as photos, one file each. */
export function postable(account: Account, { count, aspect }: Carousel): PostBlock | null {
  if (account.blocked) return account.blocked
  // Nothing picked yet: Post is off, and an empty post would block every account.
  if (count === 0) return null
  const [width, height] = EXPORT_SIZE[aspect]
  const slides = Array.from({ length: count }, () => ({ kind: 'image' as const, sizeBytes: 0, durationMs: null, width, height }))
  const gets = whatAccountGets(account.platform, slides)
  return gets.ok ? null : gets.reason
}
