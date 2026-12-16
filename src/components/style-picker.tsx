// Shared Carousel Style picker and the Convert button for one video. Picking a style words the creator's message to
// Glendy, which finds the style by name. "New style…" opens the full style editor in a dialog, and the new style is
// picked once it's used.
import { useNavigate } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useEffect, useEffectEvent, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { CAROUSEL_ERROR_COPY, ERROR_COPY, START_ERROR_COPY, StartError, WALLET_EMPTY } from '#/components/carousel'
import { SheetHeader, useBackdropClose } from '#/components/sheet'
import { StylePreview, type PreviewStep } from '#/components/style-preview'
import { StyleCover, StyleEditor } from '#/components/styles'
import { Button, Picker } from '#/components/ui'
import { carouselRequest } from '#/lib/carousel'
import { plural } from '#/lib/format'
import { siteConfig } from '#/lib/site'
import { startCarousel, startConversion } from '#/server/carousel/functions'
import { fetchStyles } from '#/server/styles/functions'
import type { StyleListItem } from '#/server/styles/styles'

const name = siteConfig.name
export const STYLE_NONE = 'none'
const usable = (list: StyleListItem[]) => list.find((s) => !s.isEmpty)?.id ?? ''

function detail(style: StyleListItem) {
  if (style.isEmpty) return 'Empty. Add a slide or instructions first.'
  const counts = [style.imageCount && plural(style.imageCount, 'slide'), style.carouselCount && plural(style.carouselCount, 'carousel')].filter(Boolean)
  return [...counts, style.instructions].filter(Boolean).join(' · ')
}

/** A blank slide, for None and for a style with nothing to show yet. */
const Tile = () => <span className="block aspect-[4/5] w-6 rounded-md border-2 border-dashed border-zinc-200" />

/** The brand's styles, or null when they couldn't be read. */
const readStyles = (brandId?: string) =>
  fetchStyles({ data: brandId ? { brandId } : {} }).then(
    (r) => (r.ok ? r.styles : null),
    () => null,
  )

export function StylePicker({
  brandId,
  value,
  onChange,
  onStylesChange,
  onError,
  noneOption,
  defaultToNone = false,
  disabled = false,
}: {
  brandId?: string
  value: string
  onChange: Dispatch<SetStateAction<string>>
  onStylesChange?: (styles: StyleListItem[]) => void
  onError?: (message: string | null) => void
  noneOption: { label: string; detail: string }
  defaultToNone?: boolean
  disabled?: boolean
}) {
  const [styles, setStyles] = useState<StyleListItem[]>([])
  const [loadFailed, setLoadFailed] = useState(false)
  const [newStyle, setNewStyle] = useState<string | null>(null)
  const [preview, setPreview] = useState<{ styleId: string; step: PreviewStep } | null>(null)

  const syncLoaded = useEffectEvent((list: StyleListItem[] | null, pickDefault: boolean) => {
    setLoadFailed(!list)
    if (!list) {
      if (pickDefault && defaultToNone) onChange((c) => c || STYLE_NONE)
      return
    }
    setStyles(list)
    onStylesChange?.(list)
    if (!pickDefault) return
    const fallback = usable(list) || (defaultToNone ? STYLE_NONE : '')
    if (fallback) onChange((c) => c || fallback)
  })

  const load = () =>
    readStyles(brandId).then((list) => {
      setLoadFailed(!list)
      if (list) {
        setStyles(list)
        onStylesChange?.(list)
      }
      return list
    })

  useEffect(() => {
    let live = true
    void readStyles(brandId).then((list) => {
      if (live) syncLoaded(list, true)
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
    if (made.isEmpty) return onError?.(`“${made.title}” is empty. Add a slide or instructions to use it.`)
    onError?.(null)
    onChange(made.id)
  }

  return (
    <>
      <Picker
        label="Style"
        value={value}
        onChange={onChange}
        placeholder="Pick a style"
        disabled={disabled}
        options={[
          { value: STYLE_NONE, label: noneOption.label, detail: noneOption.detail, icon: <Tile /> },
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
        picked={preview?.styleId === value}
        onStep={(step) => setPreview((p) => p && { ...p, step })}
        onPick={() => {
          if (preview) onChange(preview.styleId)
          setPreview(null)
        }}
        onClose={() => setPreview(null)}
      />
      {loadFailed && (
        <p className="text-xs text-zinc-600">
          {name} couldn't load your styles. Pick {noneOption.label}, or try again in a moment.
        </p>
      )}
      {newStyle && <NewStyleDialog key={newStyle} id={newStyle} onClose={(use) => void closeNewStyle(use)} />}
    </>
  )
}

export function ConvertWithStyle({ brandId, postId, conversionId }: { brandId: string; postId: string; conversionId: string | null }) {
  const navigate = useNavigate()
  const start = useServerFn(startConversion)
  const another = useServerFn(startCarousel)
  const [styles, setStyles] = useState<StyleListItem[]>([])
  // A style id, STYLE_NONE for no style, or '' until the creator picks one. Their first usable style is picked for them.
  const [chosen, setChosen] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function convert() {
    setPending(true)
    setError(null)
    const message = carouselRequest(styles.find((s) => s.id === chosen)?.title ?? null)
    if (conversionId) {
      // One id per click, so a submit the network repeats writes one carousel.
      const made = await another({ data: { conversionId, message, requestId: crypto.randomUUID() } }).catch(() => null)
      if (made?.ok) return navigate({ to: '/carousels/$conversionId/$carouselId', params: { conversionId, carouselId: made.carousel.id } })
      // Still getting the video ready: its page opens its first carousel, which shows how far along it is.
      if (made?.error === 'not_ready') return navigate({ to: '/carousels/$conversionId', params: { conversionId } })
      setPending(false)
      return setError(made?.error === 'insufficient_funds' ? WALLET_EMPTY : CAROUSEL_ERROR_COPY.unknown)
    }
    const result = await start({ data: { brandId, postId, message } }).catch(() => null)
    if (!result?.ok) {
      setPending(false)
      return setError(result ? START_ERROR_COPY[result.error] : ERROR_COPY.unknown)
    }
    const { id } = result.conversion
    // The first carousel's editor shows the video's prep, then Glendy writing it.
    if (result.carouselId) return navigate({ to: '/carousels/$conversionId/$carouselId', params: { conversionId: id, carouselId: result.carouselId } })
    await navigate({ to: '/carousels/$conversionId', params: { conversionId: id } })
  }

  const picked = styles.find((s) => s.id === chosen)
  return (
    <div className="space-y-3">
      <StylePicker
        brandId={brandId}
        value={chosen}
        onChange={setChosen}
        onStylesChange={setStyles}
        onError={setError}
        noneOption={{ label: 'None', detail: `${name} picks a look that fits the video` }}
        disabled={pending}
      />
      {chosen && (
        <p className="hidden text-xs text-zinc-500 lg:block">
          {picked ? `${name} writes the draft in your “${picked.title}” style.` : `No style. ${name} picks a look that fits the video.`}
        </p>
      )}
      <StartError message={error} />
      <Button type="button" onClick={() => void convert()} disabled={pending || !chosen}>
        {pending ? 'Starting…' : 'Convert to carousel'}
      </Button>
    </div>
  )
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
