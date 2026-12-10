// Save as style (docs/design/carousel-editor.md, "Export and download"): the picked slides go into any number of carousel
// styles at once. One checklist: + New style first, then the styles that already hold this carousel (checked), then the
// rest, full ones last. One click saves the edits and makes one server call; the style shows the carousel's export,
// which draws in the background, so the sheet does not wait for it.
import { Link } from '@tanstack/react-router'
import { useEffect, useState, type ReactNode } from 'react'
import { GlendyMark } from '#/components/glendy-mark'
import { StyleCover } from '#/components/styles'
import { buttonClass, INPUT } from '#/components/ui'
import type { CarouselSync } from '#/lib/carousel-sync'
import { plural } from '#/lib/format'
import { siteConfig } from '#/lib/site'
import { MAX_CAROUSELS, MAX_TITLE, STYLE_ERROR_COPY, UNTITLED, type StyleError } from '#/lib/styles'
import { fetchCarouselStyleLinks, fetchStyles, saveToStyle } from '#/server/styles/functions'
import type { CarouselStyleLink, StyleOutcome } from '#/server/styles/made-carousels'
import type { StyleListItem } from '#/server/styles/styles'

/**
 * What the creator ticked. `overrides` holds the styles whose check differs from the default, which is checked for a
 * style that holds the carousel and unchecked for the rest; so reloading the list after a save needs no reset.
 */
export type StyleChoice = { newStyle: { on: boolean; name: string }; overrides: Record<string, boolean> }

export type StyleStep =
  | { at: 'form' }
  | { at: 'saving' }
  | { at: 'result'; results: StyleOutcome[]; adds: number }
  | { at: 'failed'; error: StyleError | 'unreachable' }

export type Styles = { at: 'loading' } | { at: 'failed' } | { at: 'ready'; styles: StyleListItem[]; links: CarouselStyleLink[] }

type Target = { kind: 'new'; styleId: string; title: string } | { kind: 'existing'; styleId: string }
type Plan = { add: Target[]; remove: string[] }

/** The brand's styles and where this carousel is saved, fetched when the sheet opens. */
export function useBrandStyles(brandId: string, carouselId: string) {
  const [styles, setStyles] = useState<Styles>({ at: 'loading' })
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let ignore = false
    Promise.all([fetchStyles({ data: { brandId } }), fetchCarouselStyleLinks({ data: { carouselId } })])
      .then(([list, links]) => !ignore && setStyles(list.ok && links.ok ? { at: 'ready', styles: list.styles, links: links.links } : { at: 'failed' }))
      .catch(() => !ignore && setStyles({ at: 'failed' }))
    return () => {
      ignore = true
    }
  }, [brandId, carouselId, attempt])
  return [styles, () => setAttempt((n) => n + 1)] as const
}

const COPY: Record<StyleError | 'unreachable', string> = {
  ...STYLE_ERROR_COPY,
  not_found: 'This carousel is gone. It may have been deleted.',
  unreachable: `${siteConfig.name} couldn't reach the server.`,
}

const isFull = (style: StyleListItem, held: boolean) => style.madeCarouselIds.length >= MAX_CAROUSELS && !held

/** The saved slides as the sheet's pick: null is every slide, and a slide the carousel no longer has is dropped. */
const savedPick = (link: CarouselStyleLink, total: number) => (link.slideOrdinals ?? Array.from({ length: total }, (_, i) => i)).filter((n) => n < total)
const samePick = (a: number[], b: number[]) => a.length === b.length && a.every((n, i) => n === b[i])

type Row = { style: StyleListItem; link: CarouselStyleLink | undefined; full: boolean; checked: boolean }

/** The list in the order it shows: styles that hold the carousel (oldest save first), then the rest, full ones last. */
export function rowsOf(styles: Extract<Styles, { at: 'ready' }>, choice: StyleChoice): Row[] {
  const rows = styles.styles.map((style) => {
    const link = styles.links.find((l) => l.styleId === style.id)
    const full = isFull(style, link !== undefined)
    return { style, link, full, checked: !full && (choice.overrides[style.id] ?? link !== undefined) }
  })
  const rank = (r: Row) => (r.link ? 0 : r.full ? 2 : 1)
  const saved = (r: Row) => styles.links.findIndex((l) => l.styleId === r.style.id)
  return [...rows].sort((a, b) => rank(a) - rank(b) || saved(a) - saved(b))
}

/** What saving would change: styles to save into (new, newly ticked, or with other slides than saved) and to take it out of. */
export function planStyle(styles: Styles, choice: StyleChoice, newId: string, picked: number[], total: number): Plan {
  if (styles.at !== 'ready') return { add: [], remove: [] }
  const add: Target[] = choice.newStyle.on ? [{ kind: 'new', styleId: newId, title: choice.newStyle.name.trim() || UNTITLED }] : []
  const remove: string[] = []
  for (const { style, link, checked } of rowsOf(styles, choice)) {
    if (checked && (!link || !samePick(savedPick(link, total), picked))) add.push({ kind: 'existing', styleId: style.id })
    if (!checked && link) remove.push(style.id)
  }
  return { add, remove }
}

/** Whether Save would do something: a check changed or the slides differ from what is saved, with a slide picked. */
export const styleReady = (styles: Styles, choice: StyleChoice, newId: string, picked: number[], total: number) => {
  const plan = planStyle(styles, choice, newId, picked, total)
  return picked.length > 0 && plan.add.length + plan.remove.length > 0
}

const selectedCount = (styles: Styles, choice: StyleChoice) => (styles.at === 'ready' ? rowsOf(styles, choice).filter((r) => r.checked).length : 0) + (choice.newStyle.on ? 1 : 0)

/**
 * One Save click: saves the last edit, then one call. `newId` is made once per sheet, so a retry after a failure is the
 * same new style, not a second one.
 */
export async function sendStyle(p: { carouselId: string; sync: CarouselSync; picked: number[]; total: number; plan: Plan }): Promise<StyleStep> {
  try {
    await p.sync.whenSaved()
    const result = await saveToStyle({ data: { carouselId: p.carouselId, slides: p.picked.length === p.total ? undefined : p.picked, ...p.plan } })
    return result.ok ? { at: 'result', results: result.results, adds: p.plan.add.length } : { at: 'failed', error: result.error }
  } catch {
    return { at: 'failed', error: 'unreachable' }
  }
}

/** After a partial save: a new style that was made is a saved row now, so its row goes back to + New style. */
export const afterResults = (choice: StyleChoice, results: StyleOutcome[], newId: string): StyleChoice =>
  results.some((r) => r.styleId === newId && 'outcome' in r) ? { ...choice, newStyle: { ...choice.newStyle, on: false } } : choice

const counts = (style: StyleListItem) =>
  [style.imageCount > 0 && plural(style.imageCount, 'slide'), style.carouselCount > 0 && plural(style.carouselCount, 'carousel')].filter(Boolean).join(' · ') || 'Empty'

const TICK = (
  <svg aria-hidden viewBox="0 0 16 16" className="size-3.5 fill-none stroke-current stroke-[2.5] [stroke-linecap:round] [stroke-linejoin:round]">
    <path d="m3.5 8.5 3 3 6-7" />
  </svg>
)

const ROW = 'flex w-full items-center gap-3 rounded-2xl p-2 pr-3 text-left'
const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500'

function Check({ checked, dashed = false }: { checked: boolean; dashed?: boolean }) {
  return (
    <span aria-hidden className={`flex size-[22px] shrink-0 items-center justify-center rounded-full ${checked ? 'bg-brand-600 text-white' : `border-2 ${dashed ? 'border-dashed' : ''} border-zinc-300`}`}>
      {checked && TICK}
    </span>
  )
}

export function StyleForm({
  styles,
  choice,
  total,
  cover,
  failure,
  onChoice,
  onReload,
}: {
  styles: Styles
  choice: StyleChoice
  /** The carousel's slide count, for a saved style's "N slides". */
  total: number
  /** The carousel's first slide at the given width, for the cover that overlaps a saved style's. */
  cover: (width: number) => ReactNode
  failure: StyleError | 'unreachable' | null
  onChoice: (choice: StyleChoice) => void
  onReload: () => void
}) {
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
  const toggle = (id: string, checked: boolean) => onChoice({ ...choice, overrides: { ...choice.overrides, [id]: checked } })
  return (
    <div>
      <div className="flex items-baseline justify-between">
        <h3 id="share-styles" className="text-sm font-semibold">
          Styles
        </h3>
        <span aria-live="polite" className="text-sm text-zinc-600 tabular-nums">
          {selectedCount(styles, choice)} selected
        </span>
      </div>
      <div role="group" aria-labelledby="share-styles" className="mt-2 flex max-h-[40dvh] flex-col gap-1.5 overflow-y-auto p-1 sm:max-h-[min(18rem,max(10rem,calc(100dvh-29rem)))]">
        <NewStyleRow choice={choice} onChoice={onChoice} />
        {rowsOf(styles, choice).map((row) => (
          <StyleRow key={row.style.id} row={row} total={total} cover={cover} onToggle={() => toggle(row.style.id, !row.checked)} />
        ))}
      </div>
      {failure && (
        <p role="alert" className="mt-4 rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-800">
          {COPY[failure]}
        </p>
      )}
    </div>
  )
}

function NewStyleRow({ choice, onChoice }: { choice: StyleChoice; onChoice: (choice: StyleChoice) => void }) {
  const { on, name } = choice.newStyle
  const set = (next: Partial<StyleChoice['newStyle']>) => onChoice({ ...choice, newStyle: { ...choice.newStyle, ...next } })
  if (!on) {
    return (
      <button type="button" role="checkbox" aria-checked="false" onClick={() => set({ on: true })} className={`${ROW} cursor-pointer transition-colors hover:bg-zinc-50 ${FOCUS}`}>
        <span aria-hidden className="flex h-10 w-8 shrink-0 items-center justify-center rounded-lg border-[1.5px] border-dashed border-zinc-400 text-lg text-zinc-600">
          +
        </span>
        <span className="flex-1 text-sm font-medium">New style</span>
      </button>
    )
  }
  return (
    <div className={`${ROW} bg-brand-50 ring-2 ring-brand-500 ring-inset`}>
      <span aria-hidden className="flex h-10 w-8 shrink-0 items-center justify-center rounded-lg bg-brand-500 text-lg text-white">
        +
      </span>
      <input
        aria-label="Style name"
        value={name}
        maxLength={MAX_TITLE}
        autoComplete="off"
        placeholder="Name this style"
        onChange={(e) => set({ name: e.target.value })}
        className={`${INPUT} min-w-0 flex-1 text-sm`}
      />
      <button type="button" role="checkbox" aria-checked="true" aria-label="New style" onClick={() => set({ on: false })} className={`cursor-pointer rounded-full ${FOCUS}`}>
        <Check checked />
      </button>
    </div>
  )
}

const shortDate = (date: Date) => new Date(date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })

function StyleRow({ row, total, cover, onToggle }: { row: Row; total: number; cover: (width: number) => ReactNode; onToggle: () => void }) {
  const { style, link, full, checked } = row
  const base = `${ROW} transition-colors ${FOCUS}`
  const state = full
    ? 'cursor-not-allowed opacity-50'
    : checked
      ? 'cursor-pointer bg-brand-50 ring-2 ring-brand-500 ring-inset'
      : link
        ? 'cursor-pointer ring-1 ring-red-300 ring-inset hover:bg-zinc-50'
        : 'cursor-pointer hover:bg-zinc-50'
  const sub = full ? `Full · ${plural(MAX_CAROUSELS, 'carousel')}` : link ? (checked ? `Saved ${shortDate(link.addedAt)} · ${plural(savedPick(link, total).length, 'slide')}` : 'Comes out when you save') : counts(style)
  return (
    <button type="button" role="checkbox" aria-checked={checked} disabled={full} onClick={onToggle} className={`${base} ${state}`}>
      <span className={`relative shrink-0 ${link && !checked ? 'opacity-60' : ''}`}>
        {style.fan[0] ? <StyleCover styleId={style.id} tile={style.fan[0]} className="w-8" /> : <span aria-hidden className="block h-10 w-8 rounded-lg bg-zinc-100" />}
        {link && (
          <span aria-hidden className={`absolute -right-1.5 -bottom-1 overflow-hidden rounded-[4px] ring-2 ${checked ? 'ring-brand-50' : 'ring-white'}`}>{cover(18)}</span>
        )}
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-sm font-medium">{style.title}</span>
        <span className={`truncate text-xs ${link && !checked ? 'text-red-700' : 'text-zinc-600'}`}>{sub}</span>
      </span>
      {link && (
        <span className={`flex h-6 shrink-0 items-center gap-1 rounded-full pr-2.5 pl-2 text-xs font-semibold ${checked ? 'bg-white text-brand-700 ring-1 ring-brand-100' : 'bg-zinc-100 text-zinc-600'}`}>
          <svg aria-hidden viewBox="0 0 16 16" className="size-3 fill-none stroke-current stroke-[2.5] [stroke-linecap:round] [stroke-linejoin:round]">
            <path d="m3.5 8.5 3 3 6-7" />
          </svg>
          Saved
        </span>
      )}
      <Check checked={checked} dashed={full} />
    </button>
  )
}

const failed = (results: StyleOutcome[]) => results.flatMap((r) => ('error' in r ? [r] : []))

/** The done screen: what was saved and taken out, with a way into each style, or what didn't save. */
export function StyleResult({ step, styles, cover, onBack }: { step: Extract<StyleStep, { at: 'result' }>; styles: Styles; cover: (width: number) => ReactNode; onBack: () => void }) {
  const saved = step.results.flatMap((r) => ('outcome' in r && r.outcome === 'saved' ? [r] : []))
  const removed = step.results.flatMap((r) => ('outcome' in r && r.outcome === 'removed' ? [r] : []))
  const errors = failed(step.results)
  const drawing = saved.some((r) => r.carousel.state !== 'ready')
  const heading =
    errors.length > 0
      ? step.adds > saved.length
        ? `Saved to ${saved.length} of ${plural(step.adds, 'style')}`
        : "Some changes didn't save"
      : saved.length > 1
        ? `Saved to ${saved.length} styles`
        : saved.length === 1
          ? `Saved to ${saved[0].title}`
          : removed.length === 1
            ? `Took it out of ${removed[0].title}`
            : `Took it out of ${removed.length} styles`
  const status =
    errors.length > 0
      ? null
      : saved.length > 0 && removed.length > 0
        ? `Took it out of ${removed.map((r) => r.title).join(', ')}.`
        : drawing
          ? 'Drawing the slides now.'
          : saved.length === 1
            ? `${plural(saved[0].carousel.slides.length, 'slide')} in the style.`
            : null
  const coverOf = (styleId: string) => {
    const tile = styles.at === 'ready' ? styles.styles.find((s) => s.id === styleId)?.fan[0] : undefined
    return tile ? <StyleCover styleId={styleId} tile={tile} className="w-7" /> : <span aria-hidden className="block overflow-hidden rounded-md">{cover(28)}</span>
  }
  return (
    <div className="flex flex-col items-center text-center">
      <GlendyMark size={72} mood={errors.length > 0 ? 'error' : 'happy'} />
      <h2 id="share-heading" className="mt-4 text-xl font-semibold tracking-tight">
        {heading}
      </h2>
      {(status || drawing) && (
        <p role="status" className="mt-1 text-sm text-zinc-600">
          {status}
        </p>
      )}
      {errors.length > 0 && (
        <div role="alert" className="mt-4 w-full space-y-1 rounded-2xl bg-red-50 px-4 py-3 text-left text-sm text-red-800">
          {errors.map((r) => (
            <p key={r.styleId}>
              {r.title ? `${r.title}: ` : ''}
              {STYLE_ERROR_COPY[r.error]}
            </p>
          ))}
        </div>
      )}
      {errors.length === 0 && saved.length > 1 && (
        <ul className="mt-5 flex w-full flex-col gap-1 text-left">
          {saved.map((r) => (
            <li key={r.styleId}>
              <Link to="/styles/$styleId" params={{ styleId: r.styleId }} className={`flex items-center gap-3 rounded-2xl bg-zinc-50 p-1.5 pr-3 transition-colors hover:bg-zinc-100 ${FOCUS}`}>
                <span className="shrink-0">{coverOf(r.styleId)}</span>
                <span className="min-w-0 flex-1 truncate text-sm font-medium">{r.title}</span>
                <span className="text-sm text-brand-700">Open ›</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {errors.length > 0 ? (
        <button type="button" onClick={onBack} className={`mt-5 w-full ${buttonClass('primary')}`}>
          Back to styles
        </button>
      ) : saved.length === 1 ? (
        <Link to="/styles/$styleId" params={{ styleId: saved[0].styleId }} className={`mt-6 w-full ${buttonClass('primary')}`}>
          Open {saved[0].title}
        </Link>
      ) : null}
    </div>
  )
}
