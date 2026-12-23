// What the creator should know before a post goes out, though it stops nothing (noticesFor). The post form and a scheduled
// post's sheet show it, and a chip or a posted row its short form.
import type { ReactNode } from 'react'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
import type { PostNotice } from '#/lib/publish-rules'

export const NOTICE = {
  instagram_carousel_no_music: { title: 'publishing.noticeNoMusicTitle', body: 'publishing.noticeNoMusicBody', short: 'publishing.noticeNoMusicShort' },
} as const satisfies Record<PostNotice, Record<'title' | 'body' | 'short', PlainKey>>

/** `children`: what to do instead. */
export function PostNotices({ notices, children }: { notices: PostNotice[]; children?: ReactNode }) {
  const { t } = useI18n()
  return notices.map((notice) => (
    <div key={notice} role="note" className="mt-4 flex gap-2.5 rounded-2xl bg-amber-50 px-4 py-3.5 text-amber-800">
      <svg aria-hidden viewBox="0 0 20 20" className="mt-px size-5 shrink-0 fill-none stroke-current stroke-[1.7] [stroke-linecap:round] [stroke-linejoin:round]">
        <path d="M7.5 9V4.8l8-1.6v7.3M7.5 12.5v2.2M13.6 13.9a2 2 0 0 0 1.9-1.4M3 3l14 14" />
        <circle cx="5.5" cy="14.8" r="2" />
      </svg>
      <div className="min-w-0">
        <p className="text-sm font-semibold text-amber-900">{t(NOTICE[notice].title)}</p>
        <p className="mt-0.5 text-[13px]/[19px]">{t(NOTICE[notice].body)}</p>
        {children && <div className="mt-2.5">{children}</div>}
      </div>
    </div>
  ))
}
