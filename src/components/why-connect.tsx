import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
import { GlendyMark } from './glendy-mark'
import { CARD } from './ui'

type Reason = { label: PlainKey; detail: PlainKey; icon: ReactNode; beta?: boolean }

const REASONS: Reason[] = [
  {
    label: 'onboarding.whyPosts',
    detail: 'onboarding.whyPostsDetail',
    icon: <path d="M5 3h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm11 0h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2h-3a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM5 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2Zm11 0h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2h-3a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2Z" />,
  },
  {
    label: 'onboarding.whyConvert',
    detail: 'onboarding.whyConvertDetail',
    icon: <path d="M9 4h6a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2ZM4 7v10M20 7v10" />,
  },
  {
    label: 'onboarding.whyPublish',
    detail: 'onboarding.whyPublishDetail',
    icon: <path d="M6 4h12a3 3 0 0 1 3 3v11a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3ZM8 2v4M16 2v4M3 10h18" />,
  },
]
const REPLIES: Reason = {
  label: 'onboarding.whyReplies',
  detail: 'onboarding.whyRepliesDetail',
  beta: true,
  icon: <path d="M21 15a3 3 0 0 1-3 3H8l-5 4V6a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3ZM8 8.5h8M8 12.5h5" />,
}

const Icon = ({ children, className }: { children: ReactNode; className: string }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
    {children}
  </svg>
)

/**
 * A curious mascot on a badge that asks what a new creator asks: "Do I have to connect my account?". Hovering it, or a
 * tap or Enter, opens what connecting is for. `replies` adds comment auto-replies: pass it only for a creator who has them.
 */
export function WhyConnect({ replies, connected }: { replies: boolean; connected: boolean }) {
  const { t, rich } = useI18n()
  const id = useId()
  const root = useRef<HTMLDivElement>(null)
  const [hovered, setHovered] = useState(false)
  const [pinned, setPinned] = useState(false)
  const [below, setBelow] = useState(false)
  const open = hovered || pinned

  const close = () => {
    setHovered(false)
    setPinned(false)
  }
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    const onPointer = (e: PointerEvent) => !root.current?.contains(e.target as Node) && close()
    addEventListener('keydown', onKey)
    addEventListener('pointerdown', onPointer)
    return () => {
      removeEventListener('keydown', onKey)
      removeEventListener('pointerdown', onPointer)
    }
  }, [open])
  // With one platform the card is short, and above the badge the panel would start over the top of the page.
  const place = useCallback((panel: HTMLDivElement | null) => {
    if (panel && panel.getBoundingClientRect().top + scrollY < 0) setBelow(true)
  }, [])

  return (
    <div
      ref={root}
      className="relative flex justify-center"
      onPointerLeave={(e) => e.pointerType !== 'touch' && setHovered(false)}
      onBlur={(e) => e.relatedTarget && !e.currentTarget.contains(e.relatedTarget) && close()}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onPointerEnter={(e) => e.pointerType !== 'touch' && setHovered(true)}
        onClick={() => setPinned(!pinned)}
        className="group flex cursor-pointer flex-col items-center rounded-3xl focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-500"
      >
        {/* The badge hides the mascot's lower half, so it peeks over. */}
        <span className="h-14 [clip-path:inset(-24px_-24px_0)]">
          <GlendyMark size={104} mood={open || connected ? 'convinced' : 'curious'} />
        </span>
        <span className="relative rounded-full border border-brand-100 bg-brand-50 px-4 py-1.5 text-sm font-semibold text-brand-700 transition-colors group-hover:border-brand-500">
          {t('onboarding.whyQuestion')}
        </span>
      </button>
      {open && (
        <div ref={place} id={id} role="region" aria-labelledby={`${id}-title`} className={`absolute inset-x-0 z-10 ${below ? 'top-full pt-2' : 'bottom-full pb-2'}`}>
          <div className={`relative p-5 text-sm shadow-xl motion-safe:animate-flyout-in ${CARD}`}>
            {!below && <span className="absolute inset-x-0 -bottom-1.5 mx-auto size-3 rotate-45 bg-white" aria-hidden />}
            <div className="flex items-start justify-between gap-3">
              <h2 id={`${id}-title`} className="text-base font-semibold text-balance">{rich('onboarding.whyAnswer', { em: (words) => <em>{words}</em> })}</h2>
              <button
                type="button"
                aria-label={t('common.close')}
                onClick={close}
                className="-m-2.5 hidden size-11 shrink-0 place-items-center rounded-full text-zinc-500 focus-visible:outline-2 focus-visible:outline-brand-500 pointer-coarse:grid"
              >
                <Icon className="size-4.5"><path d="M18 6 6 18M6 6l12 12" /></Icon>
              </button>
            </div>
            <ul className="mt-4 space-y-3.5">
              {(replies ? [...REASONS, REPLIES] : REASONS).map((reason) => (
                <li key={reason.label} className="flex gap-3">
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-600">
                    <Icon className="size-4.5">{reason.icon}</Icon>
                  </span>
                  <div className="min-w-0">
                    <p className="font-medium">
                      {t(reason.label)}{' '}
                      {reason.beta && <span className="ms-1 inline-block rounded-full bg-brand-50 px-2 py-0.5 text-xs text-brand-700">{t('onboarding.whyBeta')}</span>}
                    </p>
                    <p className="text-zinc-600">{t(reason.detail)}</p>
                  </div>
                </li>
              ))}
            </ul>
            <p className="mt-4 border-t border-zinc-200 pt-3.5 text-xs/[1.125rem] text-zinc-600">{t(replies ? 'onboarding.whyInControlReplies' : 'onboarding.whyInControl')}</p>
          </div>
        </div>
      )}
    </div>
  )
}
