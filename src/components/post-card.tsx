// A post as the video picker shows it: a card in the grid, and the phone preview of the one selected. `cover` draws
// the post's cover in the given classes; by default it is the stored cover, and the landing page's demo draws its own.
import type { ReactNode } from 'react'
import { useI18n } from '#/i18n/react'
import { Cover, accountLabel, dayFormat, duration, kindKey } from '#/components/carousel'
import type { ConvertiblePost } from '#/server/carousel/conversions'

type DrawCover = (className: string) => ReactNode

export function PostCard({ post, selected, onSelect, cover }: { post: ConvertiblePost; selected: boolean; onSelect: () => void; cover?: DrawCover }) {
  const { t, locale } = useI18n()
  const length = post.mediaType === 'video' ? duration(post.durationMs) : null
  const coverClass = `w-full ${post.blocked ? 'opacity-50' : ''}`
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onSelect}
      className="block w-full rounded-2xl text-start focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-500"
    >
      <div
        className={`relative overflow-hidden rounded-2xl transition-shadow ${selected ? 'ring-3 ring-brand-500 ring-offset-2' : 'hover:ring-2 hover:ring-zinc-200'}`}
      >
        {cover ? cover(coverClass) : <Cover post={post} className={coverClass} />}
        <span className="absolute top-1.5 start-1.5 rounded-full bg-white/90 px-2 py-0.5 text-[11px] font-medium text-zinc-800">
          {t(kindKey(post))}
        </span>
        {post.conversionId && (
          <span className="absolute bottom-1.5 start-1.5 rounded-full bg-brand-600 px-2 py-0.5 text-[11px] font-medium text-white">{t('publishing.cardConverted')}</span>
        )}
      </div>
      <p dir="auto" className="mt-2 line-clamp-2 text-xs text-zinc-800 sm:text-sm">{post.caption || t('publishing.noCaption')}</p>
      <p className="mt-0.5 hidden text-xs text-zinc-500 sm:block">{[post.postedAt && dayFormat(locale).format(new Date(post.postedAt)), length].filter(Boolean).join(' · ')}</p>
    </button>
  )
}

/** Neutral phone bezel shared by video and carousel feed previews. */
export function PhoneFrame({ className = '', children }: { className?: string; children: ReactNode }) {
  return (
    <div className={`mx-auto aspect-[9/18] w-full overflow-hidden rounded-[2.5rem] border-[6px] border-zinc-900 bg-zinc-900 ${className}`}>
      {children}
    </div>
  )
}

/** The selected post in a phone frame, with its account, caption and `meta` line; a prompt to pick one without it. */
export function PhonePreview({ post, meta, className = '', cover }: { post: ConvertiblePost | null; meta: string | null; className?: string; cover?: DrawCover }) {
  const { t } = useI18n()
  return (
    <PhoneFrame className={className}>
      {post ? (
        <div className="relative size-full">
          {cover ? cover('size-full') : <Cover post={post} className="size-full" />}
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-zinc-950/85 to-transparent px-4 pt-16 pb-5 text-sm text-white">
            <p className="font-semibold"><bdi>{accountLabel(post)}</bdi></p>
            <p dir="auto" className="mt-1 line-clamp-3">{post.caption || t('publishing.noCaption')}</p>
            <p className="mt-1.5 text-xs text-white/75">{meta}</p>
          </div>
        </div>
      ) : (
        <p className="flex size-full items-center justify-center bg-zinc-50 p-6 text-center text-sm text-zinc-500">{t('publishing.cardPickVideo')}</p>
      )}
    </PhoneFrame>
  )
}
