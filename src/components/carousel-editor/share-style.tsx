// Save as style (docs/design/carousel-editor.md, "Export and download"): the picked slides go into a carousel style, new or
// one the brand has. One click saves the edits and makes one server call; the style links the carousel's export, which
// draws in the background, so the sheet does not wait for it.
import { Link } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { GlendyMark } from '#/components/glendy-mark'
import { StyleCover } from '#/components/styles'
import { Field, buttonClass } from '#/components/ui'
import type { CarouselSync } from '#/lib/carousel-sync'
import { plural } from '#/lib/format'
import { siteConfig } from '#/lib/site'
import { MAX_CAROUSELS, MAX_TITLE, STYLE_ERROR_COPY, UNTITLED, type StyleError } from '#/lib/styles'
import { fetchStyles, saveToStyle } from '#/server/styles/functions'
import type { MadeCarouselView } from '#/server/styles/made-carousel-view'
import type { StyleListItem } from '#/server/styles/styles'

/** What the creator chose: a new style by name, or one of the brand's by id. */
export type StyleChoice = { mode: 'new' | 'existing'; name: string; styleId: string | null }

export type StyleStep =
  | { at: 'form' }
  | { at: 'saving' }
  | { at: 'saved'; styleId: string; title: string; carousel: MadeCarouselView }
  | { at: 'failed'; error: StyleError | 'unreachable' }

type Styles = { at: 'loading' } | { at: 'failed' } | { at: 'ready'; styles: StyleListItem[] }

/** The brand's styles, fetched when the sheet opens. */
export function useBrandStyles(brandId: string) {
  const [styles, setStyles] = useState<Styles>({ at: 'loading' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let ignore = false
    fetchStyles({ data: { brandId } })
      .then((result) => !ignore && setStyles(result.ok ? { at: 'ready', styles: result.styles } : { at: 'failed' }))
      .catch(() => !ignore && setStyles({ at: 'failed' }))
    return () => {
      ignore = true
    }
  }, [brandId, attempt])
  return [styles, () => setAttempt((n) => n + 1)] as const
}

const COPY: Record<StyleError | 'unreachable', string> = {
  ...STYLE_ERROR_COPY,
  not_found: 'This carousel or style is gone. It may have been deleted.',
  unreachable: `${siteConfig.name} couldn't reach the server.`,
}

const holds = (style: StyleListItem, carouselId: string) => style.madeCarouselIds.includes(carouselId)
const isFull = (style: StyleListItem, carouselId: string) => style.madeCarouselIds.length >= MAX_CAROUSELS && !holds(style, carouselId)

const chosenStyle = (styles: Styles, choice: StyleChoice) => (styles.at === 'ready' ? styles.styles.find((s) => s.id === choice.styleId) : undefined)

/** Whether the choice can be saved: a name or a style that still has room. */
export const styleReady = (styles: Styles, choice: StyleChoice, carouselId: string) => {
  if (choice.mode === 'new') return true
  const style = chosenStyle(styles, choice)
  return style !== undefined && !isFull(style, carouselId)
}

export const styleLabel = (styles: Styles, choice: StyleChoice, count: number) => {
  if (count === 0) return 'Pick a slide'
  if (choice.mode === 'new') return 'Save as a new style'
  const style = chosenStyle(styles, choice)
  return style ? `Save to ${style.title}` : 'Pick a style'
}

/**
 * One Save click: saves the last edit, then one call. `newId` is made once per sheet, so a retry after a failure is the
 * same new style, not a second one.
 */
export async function sendStyle(p: {
  carouselId: string
  sync: CarouselSync
  picked: number[]
  total: number
  choice: StyleChoice
  newId: string
  styles: Styles
}): Promise<StyleStep> {
  try {
    await p.sync.whenSaved()
    const target = p.choice.mode === 'new' ? ({ kind: 'new', styleId: p.newId, title: p.choice.name } as const) : ({ kind: 'existing', styleId: p.choice.styleId ?? '' } as const)
    const result = await saveToStyle({
      data: { carouselId: p.carouselId, revision: p.sync.getState().revision, slides: p.picked.length === p.total ? undefined : p.picked, target },
    })
    if (!result.ok) return { at: 'failed', error: result.error }
    const title = p.choice.mode === 'new' ? p.choice.name.trim() || UNTITLED : (chosenStyle(p.styles, p.choice)?.title ?? UNTITLED)
    return { at: 'saved', styleId: result.styleId, title, carousel: result.carousel }
  } catch {
    return { at: 'failed', error: 'unreachable' }
  }
}

const MODES = [
  ['new', '+ New style'],
  ['existing', 'Add to a style'],
] as const

const counts = (style: StyleListItem) =>
  [style.imageCount > 0 && plural(style.imageCount, 'slide'), style.carouselCount > 0 && plural(style.carouselCount, 'carousel')].filter(Boolean).join(' · ') || 'Empty'

export function StyleForm({
  carouselId,
  styles,
  choice,
  failure,
  onChoice,
  onReload,
}: {
  carouselId: string
  styles: Styles
  choice: StyleChoice
  failure: StyleError | 'unreachable' | null
  onChoice: (choice: StyleChoice) => void
  onReload: () => void
}) {
  return (
    <div className="space-y-4">
      <div role="radiogroup" aria-label="Where to save" className="grid grid-cols-2 gap-1 rounded-full bg-zinc-100 p-1">
        {MODES.map(([mode, label]) => (
          <button
            key={mode}
            type="button"
            role="radio"
            aria-checked={choice.mode === mode}
            onClick={() => onChoice({ ...choice, mode })}
            className="h-9 rounded-full text-sm font-medium text-zinc-600 transition-colors focus-visible:outline-2 focus-visible:outline-brand-500 aria-checked:bg-white aria-checked:text-zinc-900 aria-checked:shadow-sm"
          >
            {label}
          </button>
        ))}
      </div>
      {choice.mode === 'new' ? (
        <Field label="Style name" value={choice.name} maxLength={MAX_TITLE} placeholder="Name this style" autoComplete="off" onChange={(e) => onChoice({ ...choice, name: e.target.value })} />
      ) : (
        <StyleList carouselId={carouselId} styles={styles} selected={choice.styleId} onSelect={(styleId) => onChoice({ ...choice, styleId })} onReload={onReload} />
      )}
      {failure && (
        <p role="alert" className="rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
          {COPY[failure]}
        </p>
      )}
    </div>
  )
}

function StyleList({ carouselId, styles, selected, onSelect, onReload }: { carouselId: string; styles: Styles; selected: string | null; onSelect: (id: string) => void; onReload: () => void }) {
  if (styles.at === 'loading') {
    return (
      <p role="status" className="text-sm text-zinc-600">
        Loading your styles…
      </p>
    )
  }
  if (styles.at === 'failed') {
    return (
      <div role="alert" className="flex items-center justify-between gap-3 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
        {siteConfig.name} couldn't load your styles.
        <button type="button" onClick={onReload} className={buttonClass('secondary', 'sm')}>
          Try again
        </button>
      </div>
    )
  }
  if (styles.styles.length === 0) return <p className="text-sm text-zinc-600">No styles yet. Start one with + New style.</p>
  return (
    <div role="radiogroup" aria-label="Styles" className="flex max-h-56 flex-col gap-1 overflow-y-auto">
      {styles.styles.map((style) => {
        const saved = holds(style, carouselId)
        const full = isFull(style, carouselId)
        return (
          <button
            key={style.id}
            type="button"
            role="radio"
            aria-checked={selected === style.id}
            disabled={full}
            onClick={() => onSelect(style.id)}
            className="flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-2xl border border-transparent p-2 text-left transition-colors not-disabled:hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500 disabled:cursor-not-allowed disabled:opacity-50 aria-checked:border-brand-500 aria-checked:bg-brand-50"
          >
            {style.fan[0] ? <StyleCover styleId={style.id} tile={style.fan[0]} /> : <span aria-hidden className="aspect-[4/5] w-6 shrink-0 rounded-md bg-zinc-100" />}
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{style.title}</span>
            <span className="shrink-0 text-xs text-zinc-500">{full ? 'Full' : saved ? 'Saved' : counts(style)}</span>
          </button>
        )
      })}
    </div>
  )
}

/** The done screen: the carousel is in the style, and its slides are drawing or already drawn. */
export function StyleSaved({ step }: { step: Extract<StyleStep, { at: 'saved' }> }) {
  const { carousel } = step
  return (
    <div className="flex flex-col items-center text-center">
      <GlendyMark size={72} mood="happy" />
      <h2 id="share-heading" className="mt-4 text-xl font-semibold tracking-tight">
        Saved to {step.title}
      </h2>
      <p role="status" className="mt-1 text-sm text-zinc-600">
        {carousel.state === 'ready' ? `${plural(carousel.slides.length, 'slide')} in the style.` : "Drawing the slides now. They'll show in the style in a moment."}
      </p>
      <Link to="/styles/$styleId" params={{ styleId: step.styleId }} className={`mt-6 w-full ${buttonClass('primary')}`}>
        Open the style
      </Link>
    </div>
  )
}
