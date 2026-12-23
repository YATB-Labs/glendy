import { createFileRoute, notFound } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState, type FormEvent } from 'react'
import { Button, CARD, FormError, INPUT, Picker } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { BrandColor, MAX_BRAND_COLORS, MAX_BRAND_FONTS, type FontName } from '#/lib/brand-kit'
import { FONTS, slideFontLinks } from '#/lib/fonts'
import { fetchBrandKit, saveBrandKit } from '#/server/brand-functions'

export const Route = createFileRoute('/_app/brand')({
  loader: async () => {
    const result = await fetchBrandKit({ data: {} })
    if (!result.ok) throw notFound()
    return result
  },
  gcTime: 0,
  head: ({ match: { context: { i18n: { t } } } }) => ({ meta: [{ title: t('common.navBrand') }], links: slideFontLinks }),
  component: BrandKitPage,
})

const DEFAULT_NEW_COLOR = '#548cff'

function BrandKitPage() {
  const initial = Route.useLoaderData()
  const save = useServerFn(saveBrandKit)
  const { t } = useI18n()

  const [colors, setColors] = useState<string[]>(initial.colors)
  const [fonts, setFonts] = useState<FontName[]>(initial.fonts)
  const [hexInput, setHexInput] = useState(DEFAULT_NEW_COLOR)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const validHex = BrandColor.safeParse(hexInput)
  const colorFull = colors.length >= MAX_BRAND_COLORS
  const fontFull = fonts.length >= MAX_BRAND_FONTS

  async function persist(next: { colors?: string[]; fonts?: FontName[] }) {
    const prevColors = colors
    const prevFonts = fonts
    if (next.colors !== undefined) setColors(next.colors)
    if (next.fonts !== undefined) setFonts(next.fonts)
    setSaving(true)
    setError(null)
    try {
      const result = await save({ data: { brandId: initial.brandId, ...next } })
      if (!result.ok) throw new Error(result.error)
      setColors(result.colors)
      setFonts(result.fonts)
    } catch {
      setColors(prevColors)
      setFonts(prevFonts)
      setError(t('brand.errorSave'))
    } finally {
      setSaving(false)
    }
  }

  function addColor(e: FormEvent) {
    e.preventDefault()
    if (!validHex.success) {
      setError(t('brand.errorHex'))
      return
    }
    const normalized = validHex.data
    if (colors.includes(normalized)) {
      setError(null)
      return
    }
    if (colorFull) {
      setError(t('brand.errorTooMany', { max: MAX_BRAND_COLORS }))
      return
    }
    void persist({ colors: [...colors, normalized] })
  }

  function removeColor(color: string) {
    void persist({ colors: colors.filter((c) => c !== color) })
  }

  function toggleFont(value: string) {
    const font = value as FontName
    if (fonts.includes(font)) {
      void persist({ fonts: fonts.filter((f) => f !== font) })
      return
    }
    if (fontFull) return
    void persist({ fonts: [...fonts, font] })
  }

  const fontOptions = FONTS.map((font) => ({
    value: font,
    label: font,
    disabled: fontFull && !fonts.includes(font),
    icon: (
      <span className="text-base leading-none text-zinc-700" style={{ fontFamily: `'${font}', ui-sans-serif, system-ui` }}>
        {'Aa'}
      </span>
    ),
  }))

  return (
    <main className="mx-auto max-w-3xl px-4 pt-10 pb-20">
      <h1 className="text-2xl font-semibold tracking-tight">{t('common.navBrand')}</h1>

      {error && <FormError message={error} />}

      <section aria-labelledby="brand-colors-heading" className={`mt-6 space-y-4 p-5 sm:p-6 ${CARD}`}>
        <div className="flex items-baseline justify-between gap-2">
          <h2 id="brand-colors-heading" className="text-base font-semibold">
            {t('brand.colors')}
          </h2>
          <span className="text-xs text-zinc-500 tabular-nums">
            {colors.length}/{MAX_BRAND_COLORS}
          </span>
        </div>

        {colors.length === 0 ? (
          <p className="text-sm text-zinc-500">{t('brand.noColors')}</p>
        ) : (
          <ul className="flex flex-wrap gap-2" aria-label={t('brand.colorList')}>
            {colors.map((color) => (
              <li key={color} className="inline-flex items-center gap-2 rounded-full border border-zinc-200 bg-zinc-50 py-1.5 pe-2 ps-2">
                <span aria-hidden className="size-6 rounded-full border border-zinc-200" style={{ background: color }} />
                <span className="font-mono text-xs text-zinc-800">{color}</span>
                <button
                  type="button"
                  aria-label={t('brand.removeColor', { color })}
                  disabled={saving}
                  onClick={() => removeColor(color)}
                  className="flex size-6 cursor-pointer items-center justify-center rounded-full text-zinc-500 hover:bg-zinc-200 hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-brand-500 disabled:opacity-50"
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}

        <form onSubmit={addColor} className="flex flex-wrap items-center gap-2 pt-1">
          <label
            title={t('brand.pickColorTitle')}
            className="relative flex size-11 shrink-0 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-zinc-200 focus-within:ring-2 focus-within:ring-brand-500 focus-within:ring-offset-2"
            style={{ background: validHex.success ? validHex.data : DEFAULT_NEW_COLOR }}
          >
            <span className="sr-only">{t('brand.pickColor')}</span>
            <input
              type="color"
              value={validHex.success ? validHex.data : DEFAULT_NEW_COLOR}
              onChange={(e) => setHexInput(e.currentTarget.value.trim().toLowerCase())}
              className="absolute inset-0 size-full cursor-pointer opacity-0"
            />
          </label>
          <input
            aria-label={t('brand.colorHex')}
            value={hexInput}
            placeholder={DEFAULT_NEW_COLOR}
            onChange={(e) => setHexInput(e.currentTarget.value)}
            className={`${INPUT} w-32! font-mono text-sm`}
          />
          <Button type="submit" size="sm" className="w-auto!" disabled={saving || colorFull}>
            {t('brand.addColor')}
          </Button>
        </form>
      </section>

      <section aria-labelledby="brand-fonts-heading" className={`mt-6 space-y-4 p-5 sm:p-6 ${CARD}`}>
        <div className="flex items-baseline justify-between gap-2">
          <h2 id="brand-fonts-heading" className="text-base font-semibold">
            {t('brand.fonts')}
          </h2>
          <span className="text-xs text-zinc-500 tabular-nums">
            {fonts.length}/{MAX_BRAND_FONTS}
          </span>
        </div>

        {fonts.length === 0 ? (
          <p className="text-sm text-zinc-500">{t('brand.noFonts')}</p>
        ) : (
          <ul className="flex flex-wrap gap-2" aria-label={t('brand.fontList')}>
            {fonts.map((font) => (
              <li key={font} className="inline-flex items-center gap-2 rounded-full border border-zinc-200 bg-zinc-50 py-1.5 pe-2 ps-3">
                <span className="text-sm text-zinc-900" style={{ fontFamily: `'${font}', ui-sans-serif, system-ui` }}>
                  {font}
                </span>
                <button
                  type="button"
                  aria-label={t('brand.removeFont', { font })}
                  disabled={saving}
                  onClick={() => toggleFont(font)}
                  className="flex size-6 cursor-pointer items-center justify-center rounded-full text-zinc-500 hover:bg-zinc-200 hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-brand-500 disabled:opacity-50"
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}

        <Picker label={t('brand.chooseFonts')} value={fonts} options={fontOptions} onChange={toggleFont} placeholder={t('brand.pickFonts')} disabled={saving} />
      </section>
    </main>
  )
}
