// The size of a carousel's slides: a preset ratio, any other ratio, an exact size in px, or a size a platform uses.
import { useId, useRef, useState, type CSSProperties, type FocusEvent, type KeyboardEvent, type ReactNode } from 'react'
import { PLATFORM_LABEL } from '#/components/publish'
import { CARD, FormError, INPUT, buttonClass } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
import { ASPECTS, MAX_SIDE, MAX_STRETCH, MIN_SIDE, aspectLabel, aspectRatio, exportSize, isPreset, ratioAspect, sizeAspect, type Aspect, type AspectPreset } from '#/lib/carousel-doc'
import { isRtl } from '#/lib/direction'
import { whatAccountGets } from '#/lib/publish-rules'
import { PLATFORM_SIZES, ratioOf, type PlatformSizes } from '#/lib/slide-sizes'

export const ASPECT_NAMES = { '4:5': 'editor.aspectPortrait', '1:1': 'editor.aspectSquare', '9:16': 'editor.aspectTall', '16:9': 'editor.aspectLandscape' } as const satisfies Record<AspectPreset, PlainKey>

const WIDTH = 384
/** About as tall as the panel gets, to keep it on screen. */
const HEIGHT = 630
const HEADING = 'text-xs font-semibold text-zinc-600'
const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500'
const LINE = 'fill-none stroke-current stroke-2 [stroke-linecap:round] [stroke-linejoin:round]'

/** Small enough for both of ResizePanel's buttons to share a line, down to a 360px phone. A longer language wraps. */
const PAIRED = 'flex-auto px-2.5! text-[13px]! max-[380px]:text-xs!'

type Props = {
  value: Aspect
  onChange: (aspect: Aspect) => void
  /** Copies the carousel at a size and opens the copy, or says it couldn't. With it, a picked size waits for Resize or Create a new carousel. */
  onCopy?: (aspect: Aspect) => Promise<boolean>
  compact?: boolean
  disabled?: boolean
}
type Place = { x: number; y: number; above: boolean }

/** Under its button on desktop, or above or beside it when there is only room there, and a card at the bottom on phones. */
function placeBy(button: HTMLElement): Place {
  const box = button.getBoundingClientRect()
  const start = isRtl(document.documentElement) ? window.innerWidth - box.right : box.left
  const x = Math.max(8, Math.min(start, window.innerWidth - WIDTH - 16))
  if (window.innerHeight - box.bottom >= HEIGHT + 16) return { x, y: box.bottom + 8, above: false }
  if (box.top >= HEIGHT + 16) return { x, y: window.innerHeight - box.top + 8, above: true }
  const beside = [start + box.width + 8, start - WIDTH - 8].find((side) => side >= 8 && side + WIDTH + 8 <= window.innerWidth)
  return { x: beside ?? x, y: Math.max(8, Math.min(box.top, window.innerHeight - HEIGHT - 8)), above: false }
}

export function SizePicker({ value, onChange, onCopy, compact = false, disabled }: Props) {
  const { t } = useI18n()
  const id = useId()
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  // Where the open panel goes, or null while it is closed.
  const [place, setPlace] = useState<Place | null>(null)
  return (
    // While the panel is open its keys stay here: the editor listens on the window, where Backspace deletes the slide.
    <div className={compact ? 'inline-block' : ''} onKeyDown={(e) => place && e.stopPropagation()}>
      <span id={`${id}-label`} className={compact ? 'sr-only' : 'mb-1.5 block text-sm font-medium text-zinc-700'}>
        {t('editor.aspectLabel')}
      </span>
      <button
        ref={button}
        id={id}
        type="button"
        aria-labelledby={`${id}-label ${id}`}
        aria-haspopup="dialog"
        popoverTarget={`${id}-panel`}
        disabled={disabled}
        className={`flex w-full cursor-pointer items-center gap-3 rounded-full border border-zinc-200 bg-white ps-4 pe-3 text-start text-sm font-medium text-zinc-900 transition-shadow focus:border-brand-500 focus:ring-4 focus:ring-brand-100 focus:outline-none disabled:cursor-not-allowed disabled:opacity-60 ${compact ? 'h-11 sm:h-9' : 'h-12'}`}
      >
        <bdi className="min-w-0 flex-1 truncate">{isPreset(value) ? `${value} ${t(ASPECT_NAMES[value])}` : aspectLabel(value)}</bdi>
        <svg aria-hidden viewBox="0 0 16 16" className={`size-4 flex-none text-zinc-500 motion-safe:transition-transform ${LINE} ${place ? 'rotate-180' : ''}`}>
          <path d="m4 6 4 4 4-4" />
        </svg>
      </button>
      {/* A popover, so that a dialog around the picker can't cut it off. */}
      <div
        ref={panel}
        id={`${id}-panel`}
        popover="auto"
        role="dialog"
        aria-labelledby={`${id}-label`}
        onBeforeToggle={(e) => e.newState === 'open' && button.current && setPlace(placeBy(button.current))}
        onToggle={(e) => e.newState === 'closed' && setPlace(null)}
        style={place ? ({ '--x': `${place.x}px`, '--y': `${place.y}px`, '--w': `${WIDTH}px` } as CSSProperties) : undefined}
        className={`inset-auto m-0 max-h-[calc(100dvh-1rem)] overflow-y-auto p-5 text-start max-md:inset-x-2 max-md:bottom-2 max-md:w-auto max-md:backdrop:bg-zinc-900/35 md:start-(--x) md:max-h-[calc(100dvh-var(--y)-0.5rem)] md:w-(--w) ${place?.above ? 'md:bottom-(--y)' : 'md:top-(--y)'} ${CARD}`}
      >
        {place && (onCopy ? <ResizePanel value={value} onResize={onChange} onCopy={onCopy} onDone={() => panel.current?.hidePopover()} /> : <SizePanel value={value} onChange={onChange} />)}
      </div>
    </div>
  )
}

/** For a carousel that exists: the size picked here changes nothing until the creator says whether to resize the carousel or copy it. */
function ResizePanel({ value, onResize, onCopy, onDone }: { value: Aspect; onResize: (aspect: Aspect) => void; onCopy: (aspect: Aspect) => Promise<boolean>; onDone: () => void }) {
  const { t } = useI18n()
  const [picked, setPicked] = useState(value)
  const [copying, setCopying] = useState(false)
  const [failed, setFailed] = useState(false)

  async function copy() {
    setCopying(true)
    setFailed(false)
    if (await onCopy(picked)) onDone()
    else setFailed(true)
    setCopying(false)
  }

  return (
    <SizePanel
      value={picked}
      onChange={setPicked}
      footer={(invalid) => (
        <div className="sticky -bottom-5 -mx-5 mt-4 -mb-5 border-t border-zinc-100 bg-white px-5 py-3">
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={invalid || copying} onClick={() => (onResize(picked), onDone())} className={`${buttonClass('primary', 'sm')} ${PAIRED}`}>
              {t('editor.aspectResize')}
            </button>
            <button type="button" disabled={invalid || copying} onClick={() => void copy()} className={`${buttonClass('secondary', 'sm')} ${PAIRED}`}>
              {t(copying ? 'editor.aspectCopying' : 'editor.aspectCopy')}
            </button>
          </div>
          <FormError message={failed ? t('editor.errorCopy') : null} />
        </div>
      )}
    />
  )
}

type Side = 'ratioWidth' | 'ratioHeight' | 'width' | 'height'

/** Tiles and platform sizes apply at once. What is typed applies on Enter or on leaving its pair of fields, so the editor saves one change, not one per key. */
function SizePanel({ value, onChange, footer }: { value: Aspect; onChange: (aspect: Aspect) => void; footer?: (invalid: boolean) => ReactNode }) {
  const { t, list } = useI18n()
  const id = useId()
  const [typed, setTyped] = useState<Partial<Record<Side, string>>>({})
  const [invalid, setInvalid] = useState<'ratio' | 'size' | null>(null)
  const [locked, setLocked] = useState(false)
  const [platform, setPlatform] = useState<PlatformSizes | null>(null)
  // The platform just left, whose button takes the focus back.
  const [left, setLeft] = useState<PlatformSizes | null>(null)

  const [width, height] = exportSize(value)
  const [ratioWidth, ratioHeight] = ratioOf(value)
  const shown = { ratioWidth, ratioHeight, width: String(width), height: String(height), ...typed }

  function apply(aspect: Aspect) {
    setTyped({})
    setInvalid(null)
    if (aspect !== value) onChange(aspect)
  }
  function applyTyped(pair: 'ratio' | 'size') {
    if (Object.keys(typed).length === 0) return
    const aspect = pair === 'ratio' ? ratioAspect(Number(shown.ratioWidth), Number(shown.ratioHeight)) : sizeAspect(Number(shown.width), Number(shown.height))
    if (aspect) apply(aspect)
    else setInvalid(pair)
  }
  const pair = (kind: 'ratio' | 'size') => ({
    role: 'group',
    'aria-label': t(kind === 'ratio' ? 'editor.aspectCustomRatio' : 'editor.aspectSize'),
    onBlur: (e: FocusEvent<HTMLElement>) => !e.currentTarget.contains(e.relatedTarget) && applyTyped(kind),
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => e.key === 'Enter' && e.target instanceof HTMLInputElement && applyTyped(kind),
  })
  const field = (side: Side) => {
    const isSize = side === 'width' || side === 'height'
    const error = isSize ? 'size' : 'ratio'
    return {
      type: 'text',
      inputMode: isSize ? ('numeric' as const) : ('decimal' as const),
      autoComplete: 'off',
      value: shown[side],
      'aria-invalid': invalid === error || undefined,
      'aria-describedby': invalid === error ? `${id}-error` : undefined,
      className: `${INPUT} min-w-0 text-sm text-zinc-900 tabular-nums`,
      onChange: (e: { currentTarget: HTMLInputElement }) => {
        const text = e.currentTarget.value.trim()
        const other = side === 'width' ? { height: String(Math.round((Number(text) * height) / width)) } : { width: String(Math.round((Number(text) * width) / height)) }
        // One pair at a time: the other goes back to the size in use.
        const kept = isSize ? { width: shown.width, height: shown.height } : { ratioWidth: shown.ratioWidth, ratioHeight: shown.ratioHeight }
        setTyped({ ...kept, ...(isSize && locked && Number(text) > 0 ? other : {}), [side]: text })
        setInvalid(null)
      },
    }
  }

  const slides = [{ kind: 'image' as const, sizeBytes: 0, durationMs: null, width, height }, { kind: 'image' as const, sizeBytes: 0, durationMs: null, width, height }]
  const accounts = (['instagram', 'tiktok', 'facebook'] as const).map((p) => ({ name: PLATFORM_LABEL[p], ok: whatAccountGets(p, slides).ok }))
  const names = (ok: boolean) => list(accounts.filter((a) => a.ok === ok).map((a) => a.name))
  const status = (
    <div role="status" className="text-[13px]/[1.4]">
      <p className="text-zinc-700">{t('editor.aspectTakes', { platforms: names(true) })}</p>
      {accounts.some((a) => !a.ok) && <p className="text-amber-800">{t('editor.aspectRefused', { platforms: names(false) })}</p>}
    </div>
  )

  if (platform) {
    const { name, sizes } = platform
    const posts = sizes.some((s) => s.posts)
    return (
      <>
        <div className="-ms-2.5 -mt-2 mb-1 flex items-center gap-1">
          <button
            autoFocus
            type="button"
            aria-label={t('editor.aspectBack')}
            onClick={() => {
              setLeft(platform)
              setPlatform(null)
            }}
            className={`flex size-11 cursor-pointer items-center justify-center rounded-full text-zinc-700 transition-colors hover:bg-zinc-100 ${FOCUS}`}
          >
            <svg aria-hidden viewBox="0 0 16 16" className={`size-4 rtl:-scale-x-100 ${LINE}`}><path d="M10 3 5 8l5 5" /></svg>
          </button>
          <h3 className="flex-1 text-base font-semibold"><bdi>{name}</bdi></h3>
          {!posts && <span className="text-xs text-zinc-600">{t('editor.aspectDownloadOnly')}</span>}
        </div>
        <ul className="-mx-2">
          {sizes.map(({ use, spec, aspect, times, posts: posted }) => {
            const detail = [
              times > 1 && t('editor.aspectEnlarged', { size: spec.replace('x', ' × '), times }),
              spec.includes(':') && spec,
              posts && !posted && t('editor.aspectDownloadOnly'),
            ].filter(Boolean)
            return (
              <li key={use}>
                <button
                  type="button"
                  aria-pressed={aspect === value}
                  onClick={() => apply(aspect)}
                  className={`flex min-h-12 w-full cursor-pointer items-center gap-2.5 rounded-2xl py-1.5 ps-2 pe-3 text-start text-sm transition-colors ${aspect === value ? 'bg-brand-50' : 'hover:bg-zinc-100'} ${FOCUS}`}
                >
                  <Outline aspect={aspect} />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{t(use)}</span>
                    {detail.length > 0 && <span className="block text-xs text-zinc-600">{detail.join(' · ')}</span>}
                  </span>
                  <bdi className="flex-none text-zinc-600 tabular-nums">{exportSize(aspect).join(' × ')}</bdi>
                </button>
              </li>
            )
          })}
        </ul>
        <div className="mt-3 border-t border-zinc-100 pt-3">{status}</div>
        {footer?.(false)}
      </>
    )
  }

  return (
    <div className="space-y-4">
      <section>
        <h3 className={HEADING}>{t('editor.aspectRatios')}</h3>
        <div className="mt-2 grid grid-cols-4 gap-2">
          {ASPECTS.map((a) => (
            <button
              key={a}
              type="button"
              aria-pressed={a === value}
              onClick={() => apply(a)}
              className={`flex cursor-pointer flex-col items-center gap-1 rounded-2xl border px-0.5 pt-2.5 pb-2 transition-colors ${a === value ? 'border-brand-500 bg-brand-50' : 'border-zinc-200 hover:border-brand-500'} ${FOCUS}`}
            >
              <Outline aspect={a} />
              <span className="text-sm/[1.3] font-semibold">{a}</span>
              <span className="text-center text-xs text-zinc-600">{t(ASPECT_NAMES[a])}</span>
            </button>
          ))}
        </div>
        <div {...pair('ratio')} className="mt-2.5 flex items-center gap-2">
          <span className="flex-none pe-1 text-sm text-zinc-700">{t('editor.aspectCustomRatio')}</span>
          {/* A ratio reads width first in every language, as on the tiles above. */}
          <div dir="ltr" className="flex min-w-0 flex-1 items-center gap-2">
            <input aria-label={t('editor.aspectRatioWidth')} {...field('ratioWidth')} />
            <span aria-hidden className="font-semibold">{':'}</span>
            <input aria-label={t('editor.aspectRatioHeight')} {...field('ratioHeight')} />
          </div>
        </div>
      </section>
      <section>
        <h3 className={HEADING}>{t('editor.aspectSize')}</h3>
        <div {...pair('size')} className="mt-1.5 flex items-end gap-2">
          <label className="min-w-0 flex-1 text-xs text-zinc-600">
            <span className="mb-1 block">{t('editor.aspectWidth')}</span>
            <input {...field('width')} />
          </label>
          <button
            type="button"
            aria-label={t('editor.aspectLock')}
            title={t('editor.aspectLock')}
            aria-pressed={locked}
            onClick={() => setLocked(!locked)}
            className={`flex size-11 flex-none cursor-pointer items-center justify-center rounded-full border transition-colors ${locked ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-zinc-200 text-zinc-600 hover:border-brand-500'} ${FOCUS}`}
          >
            <svg aria-hidden viewBox="0 0 16 16" className={`size-4 ${LINE}`}>
              <path d={locked ? 'M5 7V5a3 3 0 0 1 6 0v2' : 'M5 7V4.5a3 3 0 0 1 5.8-1'} />
              <rect x="3.5" y="7" width="9" height="6.5" rx="1.5" />
            </svg>
          </button>
          <label className="min-w-0 flex-1 text-xs text-zinc-600">
            <span className="mb-1 block">{t('editor.aspectHeight')}</span>
            <input {...field('height')} />
          </label>
        </div>
      </section>
      {invalid ? (
        <p id={`${id}-error`} role="alert" className="text-[13px]/[1.4] text-red-700">
          {invalid === 'ratio' ? t('editor.aspectRatioInvalid', { times: MAX_STRETCH }) : t('editor.aspectInvalid', { min: MIN_SIDE, max: MAX_SIDE, times: MAX_STRETCH })}
        </p>
      ) : (
        status
      )}
      <section>
        <h3 className={HEADING}>{t('editor.aspectPlatforms')}</h3>
        <div className="mt-2 grid grid-cols-2 gap-2">
          {PLATFORM_SIZES.map((p) => (
            <button
              key={p.name}
              autoFocus={p === left}
              type="button"
              onClick={() => setPlatform(p)}
              className={`flex min-h-11 cursor-pointer items-center justify-between rounded-full bg-zinc-100 ps-4 pe-3 text-sm font-medium transition-colors hover:bg-zinc-200 ${FOCUS}`}
            >
              <bdi>{p.name}</bdi>
              <svg aria-hidden viewBox="0 0 16 16" className={`size-3.5 text-zinc-500 rtl:-scale-x-100 ${LINE}`}><path d="m6 3 5 5-5 5" /></svg>
            </button>
          ))}
        </div>
      </section>
      {footer?.(invalid !== null)}
    </div>
  )
}

/** A slide's outline in the shape of `aspect`. */
function Outline({ aspect }: { aspect: Aspect }) {
  const ratio = aspectRatio(aspect)
  return (
    <span aria-hidden className="flex size-8 flex-none items-center justify-center">
      <span className="rounded-[3px] border-[1.5px] border-zinc-500" style={{ width: 26 * Math.min(1, ratio), height: 26 * Math.min(1, 1 / ratio) }} />
    </span>
  )
}
