// Shared Carousel Style picker and the Convert button for one video. Picking a style words the creator's message to
// Glendy, which finds the style by name. "New style…" opens the full style editor in a dialog, and the new style is
// picked once it's used.
import { useNavigate } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useEffect, useEffectEvent, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { CAROUSEL_ERROR_KEY, ERROR_KEY, START_ERROR_KEY } from '#/components/carousel'
import { SheetHeader, useBackdropClose } from '#/components/sheet'
import { StylePreview, type PreviewStep } from '#/components/style-preview'
import { StyleCover, StyleEditor } from '#/components/styles'
import { Button, FormError, Picker } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { I18n } from '#/i18n/translate'
import type { Day } from '#/lib/calendar'
import { carouselRequest } from '#/lib/carousel'
import { styleName } from '#/lib/styles'
import { startCarousel, startConversion } from '#/server/carousel/functions'
import { fetchStyles } from '#/server/styles/functions'
import type { StyleListItem } from '#/server/styles/styles'

export const STYLE_NONE = 'none'
const usable = (list: StyleListItem[]) => list.find((s) => !s.isEmpty)?.id ?? ''

function detail(t: I18n['t'], style: StyleListItem) {
  if (style.isEmpty) return t('styles.pickerEmptyDetail')
  const counts = [
    style.imageCount && t('carousels.slideCount', { count: style.imageCount }),
    style.carouselCount && t('carousels.carouselCount', { count: style.carouselCount }),
  ].filter(Boolean)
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
  const { t } = useI18n()
  const [styles, setStyles] = useState<StyleListItem[]>([])
  const [loadFailed, setLoadFailed] = useState(false)
  const [newStyle, setNewStyle] = useState<string | null>(null)
  const [preview, setPreview] = useState<{ styleId: string; step: PreviewStep } | null>(null)

  // First load: keep the creator's pick, else the first usable style, else Blank/None when the caller defaults to it.
  const syncLoaded = useEffectEvent((list: StyleListItem[] | null) => {
    setLoadFailed(!list)
    if (list) {
      setStyles(list)
      onStylesChange?.(list)
    }
    const fallback = (list && usable(list)) || (defaultToNone ? STYLE_NONE : '')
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
      if (live) syncLoaded(list)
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
    if (made.isEmpty) return onError?.(t('styles.pickerEmptyUse', { title: styleName(made.title, t) }))
    onError?.(null)
    onChange(made.id)
  }

  return (
    <>
      <Picker
        label={t('styles.pickerLabel')}
        value={value}
        onChange={onChange}
        placeholder={t('styles.pickerPlaceholder')}
        disabled={disabled}
        options={[
          { value: STYLE_NONE, label: noneOption.label, detail: noneOption.detail, icon: <Tile /> },
          ...styles.map((s) => ({
            value: s.id,
            label: styleName(s.title, t),
            detail: detail(t, s),
            disabled: s.isEmpty,
            preview: true,
            icon: s.fan[0] ? <StyleCover styleId={s.id} tile={s.fan[0]} /> : <Tile />,
          })),
        ]}
        action={{ label: t('styles.pickerNew'), icon: <span className="text-lg leading-none">+</span>, onSelect: () => setNewStyle(crypto.randomUUID()) }}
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
          {t('styles.pickerLoadFailed', { option: noneOption.label })}
        </p>
      )}
      {newStyle && <NewStyleDialog key={newStyle} id={newStyle} onClose={(use) => void closeNewStyle(use)} />}
    </>
  )
}

export function ConvertWithStyle({ brandId, postId, conversionId, day }: { brandId: string; postId: string; conversionId: string | null; day?: Day }) {
  const { t } = useI18n()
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
      const made = await another({ data: { conversionId, message, requestId: crypto.randomUUID(), plannedDay: day } }).catch(() => null)
      if (made?.ok) return navigate({ to: '/carousels/$conversionId/$carouselId', params: { conversionId, carouselId: made.carousel.id } })
      // Still getting the video ready: its page opens its first carousel, which shows how far along it is.
      if (made?.error === 'not_ready') return navigate({ to: '/carousels/$conversionId', params: { conversionId } })
      setPending(false)
      return setError(t(CAROUSEL_ERROR_KEY.unknown))
    }
    const result = await start({ data: { brandId, postId, message, plannedDay: day } }).catch(() => null)
    if (!result?.ok) {
      setPending(false)
      return setError(t(result ? START_ERROR_KEY[result.error] : ERROR_KEY.unknown))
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
        noneOption={{ label: t('styles.pickerNone'), detail: t('styles.pickerNoneDetail') }}
        disabled={pending}
      />
      {chosen && (
        <p className="hidden text-xs text-zinc-500 lg:block">
          {picked ? t('styles.pickerWrites', { title: styleName(picked.title, t) }) : t('styles.pickerNoStyle')}
        </p>
      )}
      <FormError message={error} />
      <Button type="button" onClick={() => void convert()} disabled={pending || !chosen}>
        {t(pending ? 'styles.pickerStarting' : 'styles.pickerConvert')}
      </Button>
    </div>
  )
}

/** The full style editor in a modal: a near-full-screen panel on desktop, the whole screen on phones. */
function NewStyleDialog({ id, onClose }: { id: string; onClose: (use: boolean) => void }) {
  const { t } = useI18n()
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
        <SheetHeader id="new-style-title" eyebrow={t('common.navStyles')} title={t('styles.newStyle')} onClose={() => onClose(false)} />
        <StyleEditor id={id} initial={null} onUse={() => onClose(true)} />
      </div>
    </dialog>
  )
}
