// The Convert button for the picked videos, with the Carousel Styles its drafts follow picked right above it: one
// carousel per style, drafted at once, or one with no style. The pick only words the creator's message to Glendy, who
// starts a carousel per style named, each finding its style by name. Every Convert makes a new board with the videos as
// its sources; a video converted before is not processed again. With no video it starts from scratch, from the
// creator's words. "New style…" opens the full style editor in a dialog, and the new style is picked once it's used.
import { useNavigate } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useEffect, useRef, useState } from 'react'
import { ERROR_COPY, START_ERROR_COPY } from '#/components/carousel'
import { SheetHeader, useBackdropClose } from '#/components/sheet'
import { StylePreview, type PreviewStep } from '#/components/style-preview'
import { StyleCover, StyleEditor } from '#/components/styles'
import { Button, FormError, Picker } from '#/components/ui'
import { carouselRequest, scratchRequest } from '#/lib/carousel'
import { plural } from '#/lib/format'
import { siteConfig } from '#/lib/site'
import { startBoard } from '#/server/carousel/functions'
import { fetchStyles } from '#/server/styles/functions'
import type { StyleListItem } from '#/server/styles/styles'

const name = siteConfig.name
const NONE = 'none'
const usable = (list: StyleListItem[]) => list.find((s) => !s.isEmpty)?.id ?? ''


function detail(style: StyleListItem) {
  if (style.isEmpty) return 'Empty. Add a slide or instructions first.'
  const counts = [style.imageCount && plural(style.imageCount, 'slide'), style.carouselCount && plural(style.carouselCount, 'carousel')].filter(Boolean)
  return [...counts, style.instructions].filter(Boolean).join(' · ')
}

/** A blank slide, for None and for a style with nothing to show yet. */
const Tile = () => <span className="block aspect-[4/5] w-6 rounded-md border-2 border-dashed border-zinc-200" />

/** The brand's styles, or null when they couldn't be read. */
const readStyles = (brandId: string) =>
  fetchStyles({ data: { brandId } }).then(
    (r) => (r.ok ? r.styles : null),
    () => null,
  )

export function ConvertWithStyle({ brandId, postIds, words = '' }: { brandId: string; postIds: string[]; words?: string }) {
  const navigate = useNavigate()
  const start = useServerFn(startBoard)
  const [styles, setStyles] = useState<StyleListItem[]>([])
  const [loadFailed, setLoadFailed] = useState(false)
  // Style ids, or NONE alone for no style; empty until the creator picks. Their first usable style is picked for them.
  const [chosen, setChosen] = useState<string[]>([])
  // The style the New style dialog is editing, while it's open.
  const [newStyle, setNewStyle] = useState<string | null>(null)
  // The style the preview sheet shows, and how far into it, while it's open.
  const [preview, setPreview] = useState<{ styleId: string; step: PreviewStep } | null>(null)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  /** The picks still usable in the brand's styles as just read: one deleted or emptied elsewhere drops out. */
  const prune = (list: StyleListItem[]) => setChosen((c) => c.filter((v) => v === NONE || list.some((s) => s.id === v && !s.isEmpty)))

  const load = () =>
    readStyles(brandId).then((list) => {
      setLoadFailed(!list)
      if (list) {
        setStyles(list)
        prune(list)
      }
      return list
    })

  useEffect(() => {
    let live = true
    void readStyles(brandId).then((list) => {
      if (!live) return
      setLoadFailed(!list)
      if (!list) return
      setStyles(list)
      prune(list)
      setChosen((c) => (c.length ? c : [usable(list)].filter(Boolean)))
    })
    return () => {
      live = false
    }
  }, [brandId])

  async function closeNewStyle(use: boolean) {
    const id = newStyle
    setNewStyle(null)
    const list = await load()
    const made = list?.find((s) => s.id === id)
    if (!use || !made) return
    if (made.isEmpty) return setError(`“${made.title}” is empty. Add a slide or instructions to use it.`)
    setError(null)
    setChosen((c) => [...c.filter((v) => v !== NONE && v !== made.id), made.id])
  }

  /** None stands alone; a style joins the others, or leaves them when picked again. */
  const toggle = (value: string) =>
    setChosen((c) => (value === NONE ? [NONE] : c.includes(value) ? c.filter((v) => v !== value) : [...c.filter((v) => v !== NONE), value]))

  async function convert() {
    setPending(true)
    setError(null)
    const titles = picked.map((s) => s.title)
    const message = postIds.length ? carouselRequest(titles, postIds.length) : scratchRequest(words, titles)
    // One id per click, so a submit the network repeats makes one board.
    const result = await start({ data: { boardId: crypto.randomUUID(), brandId, postIds, message } }).catch(() => null)
    if (!result?.ok) {
      setPending(false)
      return setError(result ? START_ERROR_COPY[result.error] : ERROR_COPY.unknown)
    }
    // The board shows Glendy processing the video in its chat, then the carousel it drafts.
    await navigate({ to: '/carousels/$boardId', params: { boardId: result.board.id } })
  }

  const picked = styles.filter((s) => chosen.includes(s.id) && !s.isEmpty)
  // None, or at least one style: what Convert asks for. With no video, the creator's words too.
  const ready = (chosen.includes(NONE) || picked.length > 0) && (postIds.length > 0 || words.trim().length > 0)
  const content = postIds.length > 1 ? 'the videos' : postIds.length ? 'the video' : 'what you wrote'
  return (
    <div className="space-y-3">
      <Picker
        label="Styles"
        value={chosen}
        onChange={toggle}
        placeholder="Pick styles"
        disabled={pending}
        options={[
          { value: NONE, label: 'None', detail: `${name} picks a look that fits ${content}`, icon: <Tile /> },
          ...styles.map((s) => ({
            value: s.id,
            label: s.title,
            detail: detail(s),
            disabled: s.isEmpty,
            preview: true,
            icon: s.fan[0] ? <StyleCover styleId={s.id} tile={s.fan[0]} /> : <Tile />,
          })),
        ]}
        action={{ label: 'New style…', icon: <span className="text-lg leading-none">+</span>, onSelect: () => setNewStyle(crypto.randomUUID()) }}
        onPreview={(styleId) => setPreview({ styleId, step: 'quick' })}
      />
      <StylePreview
        styleId={preview?.styleId ?? null}
        step={preview?.step ?? 'quick'}
        picked={preview ? chosen.includes(preview.styleId) : false}
        onStep={(step) => setPreview((p) => p && { ...p, step })}
        onPick={() => preview && toggle(preview.styleId)}
        onClose={() => setPreview(null)}
      />
      {loadFailed && <p className="text-xs text-zinc-600">{name} couldn't load your styles. Pick None, or try again in a moment.</p>}
      {(chosen.includes(NONE) || picked.length > 0) && (
        <p className="hidden text-xs text-zinc-500 lg:block">
          {picked.length > 1
            ? `${name} drafts ${picked.length} carousels at once, one in each style.`
            : picked.length
              ? `${name} writes the draft in your “${picked[0].title}” style.`
              : `No style. ${name} picks a look that fits ${content}.`}
        </p>
      )}
      <FormError message={error} />
      <Button type="button" onClick={() => void convert()} disabled={pending || !ready}>
        {pending ? 'Starting…' : convertLabel(postIds.length, picked.length)}
      </Button>
      {newStyle && <NewStyleDialog key={newStyle} id={newStyle} onClose={(use) => void closeNewStyle(use)} />}
    </div>
  )
}

/** What the button says: how many videos it converts, or else how many carousels it starts, or that it starts from scratch. */
function convertLabel(videos: number, styles: number) {
  if (videos === 0) return 'Start from scratch'
  if (videos > 1) return `Convert ${videos} videos`
  return styles > 1 ? `Convert to ${styles} carousels` : 'Convert to carousel'
}

/** The full style editor in a modal: a near-full-screen panel on desktop, the whole screen on phones. */
function NewStyleDialog({ id, onClose }: { id: string; onClose: (use: boolean) => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const backdropClose = useBackdropClose()
  useEffect(() => dialog.current?.showModal(), [])
  return (
    <dialog
      ref={dialog}
      aria-labelledby="new-style-title"
      onClose={() => onClose(false)}
      {...backdropClose}
      className="m-auto h-dvh max-h-none w-full max-w-none bg-white p-0 shadow-xl outline-none backdrop:bg-zinc-900/35 sm:h-[calc(100dvh-4rem)] sm:max-w-4xl sm:rounded-3xl"
    >
      <div className="flex h-full flex-col overflow-y-auto outline-none">
        <SheetHeader id="new-style-title" eyebrow="Carousel Styles" title="New style" onClose={() => onClose(false)} />
        <StyleEditor id={id} initial={null} onUse={() => onClose(true)} />
      </div>
    </dialog>
  )
}
