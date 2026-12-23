// The takes of a focus room (docs/design/slide-takes.md): the cards, the Rounds view (newest round first, its takes
// grouped under the take they came from) and the Tree view (the same takes as a family tree, top down, with the path
// to the take in the carousel in blue). Both draw from one flat list with one parent pointer.
import type { MouseEvent } from 'react'
import { CarouselSlide, photoUrl } from '#/components/carousel-slide'
import { useI18n } from '#/i18n/react'
import type { I18n } from '#/i18n/translate'
import type { Aspect } from '#/lib/carousel-doc'
import { childrenOf, pathTo, type RoundView, type SlideTakes, type TakeView } from '#/lib/takes'
import { SlideSlot } from '../live-slots'

/** What a card needs from the room, and what a click on one does. ⌘- or Ctrl-click adds to the selection. */
export type TakesProps = {
  room: SlideTakes
  selected: string[]
  onPick: (takeId: string, add: boolean) => void
  onRetry: (takeId: string) => void
}

export const roundOf = (room: SlideTakes, take: TakeView) => room.rounds.find((r) => r.requestId === take.requestId)?.number ?? null

const ago = (date: Date, { t, locale }: I18n) => {
  const minutes = Math.round((Date.now() - new Date(date).getTime()) / 60_000)
  if (minutes < 1) return t('editorPanels.takesJustNow')
  if (minutes < 60) return t('editorPanels.takesMinutesAgo', { count: minutes })
  return new Date(date).toLocaleString(locale, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
}

const RING = { selected: 'ring-2 ring-brand-600 ring-offset-2', inUse: 'ring-2 ring-brand-500', none: 'shadow-soft' }

/** A take while Glendy works on it, filling its container's width. */
export function LiveTake({ take, aspect, conversionId }: { take: TakeView; aspect: Aspect; conversionId: string }) {
  const writing = take.doing === 'writing'
  return (
    <SlideSlot
      key={take.id}
      slide={take.slide ?? take.preview ?? { id: take.id, layers: [] }}
      under={null}
      preview={take.status === 'writing'}
      work={writing ? 'build' : 'check'}
      label={take.name}
      aspect={aspect}
      photoSrc={(id) => photoUrl(conversionId, id)}
    />
  )
}

/** One take as a card: the slide once it is written, drawn live while it is, and Try again if it failed. */
export function TakeCard({ room, take, width, selected, onPick, onRetry }: Omit<TakesProps, 'selected'> & { take: TakeView; width: number; selected: boolean }) {
  const { t } = useI18n()
  const { aspect, conversionId } = room.carousel
  const inUse = take.id === room.inUseTakeId
  const ring = selected ? RING.selected : inUse ? RING.inUse : RING.none
  const box = `relative block overflow-hidden rounded-lg ${ring}`
  const pick = (e: MouseEvent) => onPick(take.id, e.metaKey || e.ctrlKey)
  if (take.doing)
    return (
      <div className={box} style={{ width }}>
        <LiveTake take={take} aspect={aspect} conversionId={conversionId} />
      </div>
    )
  if (take.status === 'ready' && take.slide)
    return (
      <button type="button" aria-label={take.name} aria-pressed={selected} onClick={pick} className={`${box} focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500`}>
        <CarouselSlide slide={take.slide} aspect={aspect} width={width} photoSrc={(id) => photoUrl(conversionId, id)} />
      </button>
    )
  return (
    <div className={`${box} flex items-center justify-center bg-zinc-100`} style={{ width, aspectRatio: aspectCss(aspect) }}>
      <button type="button" onClick={() => onRetry(take.id)} className="h-7 rounded-full bg-white px-3 text-xs font-semibold text-zinc-900 shadow-soft hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500">
        {t('common.retry')}
      </button>
    </div>
  )
}

const aspectCss = (aspect: Aspect) => aspect.replace(':', ' / ')

function CardLabel({ room, take }: { room: SlideTakes; take: TakeView }) {
  const { t } = useI18n()
  if (take.status === 'writing') return <span className="truncate text-xs text-zinc-500">{t('editorPanels.writing')}</span>
  if (take.status === 'failed') return <span className="truncate text-xs font-medium text-red-700">{t('editorPanels.takesFailed')}</span>
  const inUse = take.id === room.inUseTakeId
  return <span className={`truncate text-xs font-medium ${inUse ? 'text-brand-700' : 'text-zinc-800'}`}>{inUse ? t('editorPanels.takesInUse', { name: take.name }) : take.name}</span>
}

function Round({ round, byId, ...props }: TakesProps & { round: RoundView; byId: Map<string, TakeView> }) {
  const i18n = useI18n()
  const { t } = i18n
  const { room } = props
  const writing = round.groups.some((g) => g.takeIds.some((id) => byId.get(id)?.status === 'writing'))
  return (
    <section aria-label={t('editorPanels.chatRound', { number: round.number })} className="space-y-3">
      <h3 className="text-sm font-semibold">
        {t('editorPanels.takesRoundTitle', { number: round.number, text: round.text })} <span className="font-normal text-zinc-500">· {writing ? t('editorPanels.takesWriting') : ago(round.createdAt, i18n)}</span>
      </h3>
      {round.groups.map((group) => {
        const parent = byId.get(group.parentId)
        return (
          <div key={group.parentId} className="flex items-start gap-3">
            <div className="flex w-32 shrink-0 items-center gap-2 pt-8">
              {parent?.slide && (
                <span className="shrink-0 overflow-hidden rounded shadow-soft">
                  <CarouselSlide slide={parent.slide} aspect={room.carousel.aspect} width={32} photoSrc={(id) => photoUrl(room.carousel.conversionId, id)} />
                </span>
              )}
              <span className="min-w-0 text-xs">
                <span className="block text-zinc-500">{t('editorPanels.takesFrom')}</span>
                <span className="block truncate font-semibold">{parent?.name ?? t('editorPanels.takesAVersion')}</span>
              </span>
            </div>
            <span aria-hidden className="pt-11 text-zinc-400 rtl:-scale-x-100">
              →
            </span>
            <ul className="flex flex-wrap gap-3">
              {group.takeIds.flatMap((id) => {
                const take = byId.get(id)
                return take ? (
                  <li key={id} className="flex w-[88px] flex-col gap-1.5">
                    <TakeCard {...props} take={take} width={88} selected={props.selected.includes(id)} />
                    <CardLabel room={room} take={take} />
                  </li>
                ) : []
              })}
            </ul>
          </div>
        )
      })}
    </section>
  )
}

export function RoundsView(props: TakesProps) {
  const byId = new Map(props.room.takes.map((t) => [t.id, t]))
  return (
    <div className="space-y-6">
      {props.room.rounds.map((round) => (
        <Round key={round.requestId} round={round} byId={byId} {...props} />
      ))}
    </div>
  )
}

const LINE = { blue: 'border-brand-500', gray: 'border-zinc-300', none: 'border-transparent' }

function TreeNode({ take, kidsOf, path, ...props }: TakesProps & { take: TakeView; kidsOf: Map<string | null, TakeView[]>; path: string[] }) {
  const { t } = useI18n()
  const { room } = props
  const kids = kidsOf.get(take.id) ?? []
  const round = roundOf(room, take)
  const inUse = take.id === room.inUseTakeId
  const sub =
    take.status === 'failed'
      ? t('editorPanels.takesFailed')
      : take.status === 'writing'
        ? t('editorPanels.writing')
        : round
          ? t(inUse ? 'editorPanels.takesRoundInUse' : 'editorPanels.chatRound', { number: round })
          : inUse
            ? t('editorPanels.roomInCarousel')
            : null
  return (
    <div className="flex flex-col items-center">
      <TakeCard {...props} take={take} width={64} selected={props.selected.includes(take.id)} />
      <span className="mt-1.5 max-w-28 truncate text-xs font-semibold">{take.name}</span>
      {sub && <span className={`text-[11px] ${inUse ? 'font-semibold text-brand-700' : take.status === 'failed' ? 'text-red-700' : 'text-zinc-500'}`}>{sub}</span>}
      {kids.length > 0 && (
        <>
          <span aria-hidden className={`mt-1.5 h-4 border-s-2 ${kids.some((k) => path.includes(k.id)) ? LINE.blue : LINE.gray}`} />
          <ul className="flex">
            {kids.map((kid, i) => (
              <li key={kid.id} className="flex flex-col items-center px-3">
                <span aria-hidden className="flex h-5 w-[calc(100%+1.5rem)]">
                  <span className={`flex-1 border-t-2 ${i === 0 ? LINE.none : LINE.gray}`} />
                  <span className={`flex-1 border-t-2 border-s-2 ${i === kids.length - 1 ? 'border-t-transparent' : 'border-t-zinc-300'} ${path.includes(kid.id) ? 'border-s-brand-500' : 'border-s-zinc-300'}`} />
                </span>
                <TreeNode {...props} take={kid} kidsOf={kidsOf} path={path} />
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}

export function TreeView(props: TakesProps) {
  const kidsOf = childrenOf(props.room.takes)
  const path = pathTo(props.room.takes, props.room.inUseTakeId)
  return (
    <div className="flex justify-center gap-10 overflow-x-auto pb-6">
      {(kidsOf.get(null) ?? []).map((root) => (
        <TreeNode key={root.id} {...props} take={root} kidsOf={kidsOf} path={path} />
      ))}
    </div>
  )
}
