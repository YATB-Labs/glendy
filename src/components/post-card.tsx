// A post as the video picker shows it: a card in the grid, and the phone preview of the one selected. `cover` draws
// the post's cover in the given classes; by default it is the stored cover, and the landing page's demo draws its own.
import { useRef, type ReactNode } from 'react'
import { Cover, accountLabel, day, duration, kindLabel } from '#/components/carousel'
import type { ConvertiblePost } from '#/server/carousel/boards'

type DrawCover = (className: string) => ReactNode

/**
 * `disabled` is a post already on the board: picked for good, so a click does nothing. `order` numbers the card's pick
 * while picking several; `null` there shows the empty circle of a card that isn't picked. `onExtend` is the shortcut that
 * adds a card to the pick instead of replacing it: ⌘, Ctrl or Shift and a click, or a long press on touch.
 */
export function PostCard({
  post,
  selected,
  disabled,
  order,
  onSelect,
  onExtend,
  cover,
}: {
  post: ConvertiblePost
  selected: boolean
  disabled?: boolean
  order?: number | null
  onSelect: () => void
  onExtend?: () => void
  cover?: DrawCover
}) {
  const length = post.mediaType === 'video' ? duration(post.durationMs) : null
  const coverClass = `w-full ${post.blocked || disabled ? 'opacity-50' : ''}`
  // The long press's timer, and whether it fired, so the click that follows it on release does nothing.
  const press = useRef<{ timer?: number; fired: boolean }>({ fired: false })
  const release = () => window.clearTimeout(press.current.timer)
  return (
    <button
      type="button"
      aria-pressed={selected}
      disabled={disabled}
      onClick={(e) => {
        if (press.current.fired) press.current.fired = false
        else if (onExtend && (e.metaKey || e.ctrlKey || e.shiftKey)) onExtend()
        else onSelect()
      }}
      onPointerDown={(e) => {
        press.current.fired = false
        if (!onExtend || e.pointerType !== 'touch') return
        release()
        press.current.timer = window.setTimeout(() => {
          press.current.fired = true
          onExtend()
        }, 450)
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onPointerLeave={release}
      // A long press opens no menu or callout over the card.
      onContextMenu={(e) => onExtend && e.preventDefault()}
      className="block w-full rounded-2xl text-left select-none [-webkit-touch-callout:none] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-500 disabled:cursor-default"
    >
      <div
        className={`relative overflow-hidden rounded-2xl motion-safe:transition-[box-shadow,scale] ${selected ? 'ring-3 ring-brand-500 ring-offset-2' : 'hover:ring-2 hover:ring-zinc-200'} ${order ? 'scale-95' : ''}`}
      >
        {cover ? cover(coverClass) : <Cover post={post} className={coverClass} />}
        <span className="absolute top-1.5 left-1.5 rounded-full bg-white/90 px-2 py-0.5 text-[11px] font-medium text-zinc-800">
          {kindLabel(post)}
        </span>
        {order !== undefined && (
          <span
            className={`absolute top-1.5 right-1.5 flex size-7 items-center justify-center rounded-full border-2 border-white text-xs font-semibold text-white shadow-soft ${order ? 'bg-brand-600' : 'bg-zinc-900/20'}`}
          >
            {order && <span className="sr-only">Pick </span>}
            {order}
          </span>
        )}
        {(disabled || post.boardId) && (
          <span className="absolute bottom-1.5 left-1.5 rounded-full bg-brand-600 px-2 py-0.5 text-[11px] font-medium text-white">{disabled ? 'On this board' : 'Converted'}</span>
        )}
      </div>
      <p className="mt-2 line-clamp-2 text-xs text-zinc-800 sm:text-sm">{post.caption || 'No caption'}</p>
      <p className="mt-0.5 hidden text-xs text-zinc-500 sm:block">{[post.postedAt && day.format(new Date(post.postedAt)), length].filter(Boolean).join(' · ')}</p>
    </button>
  )
}

/** The selected post in a phone frame, with its account, caption and `meta` line; a prompt to pick one without it. */
export function PhonePreview({ post, meta, className = '', cover }: { post: ConvertiblePost | null; meta: string | null; className?: string; cover?: DrawCover }) {
  return (
    <div className={`mx-auto aspect-[9/18] w-full overflow-hidden rounded-[2.5rem] border-[6px] border-zinc-900 bg-zinc-900 ${className}`}>
      {post ? (
        <div className="relative size-full">
          {cover ? cover('size-full') : <Cover post={post} className="size-full" />}
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-zinc-950/85 to-transparent px-4 pt-16 pb-5 text-sm text-white">
            <p className="font-semibold">{accountLabel(post)}</p>
            <p className="mt-1 line-clamp-3">{post.caption || 'No caption'}</p>
            <p className="mt-1.5 text-xs text-white/75">{meta}</p>
          </div>
        </div>
      ) : (
        <p className="flex size-full items-center justify-center bg-zinc-50 p-6 text-center text-sm text-zinc-500">Pick a video to preview it here.</p>
      )}
    </div>
  )
}
