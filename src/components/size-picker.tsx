// The size of a carousel's slides: a preset, or a custom width and height in px.
import { useId, useState } from 'react'
import { PLATFORM_LABEL } from '#/components/publish'
import { Dialog } from '#/components/sheet'
import { Field, FormError, Picker, buttonClass } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
import { ASPECTS, MAX_SIDE, MAX_STRETCH, MIN_SIDE, aspectLabel, customAspect, exportSize, isPreset, type Aspect, type AspectPreset } from '#/lib/carousel-doc'
import { whatAccountGets } from '#/lib/publish-rules'

export const ASPECT_NAMES = { '4:5': 'editor.aspectPortrait', '1:1': 'editor.aspectSquare', '9:16': 'editor.aspectTall', '16:9': 'editor.aspectLandscape' } as const satisfies Record<AspectPreset, PlainKey>

type Props = { value: Aspect; onChange: (aspect: Aspect) => void; compact?: boolean; disabled?: boolean }

export function SizePicker({ value, onChange, compact = false, disabled }: Props) {
  const { t } = useI18n()
  const [customizing, setCustomizing] = useState(false)
  return (
    <>
      <Picker
        label={t('editor.aspectLabel')}
        hideLabel={compact}
        compact={compact}
        disabled={disabled}
        value={value}
        options={[
          ...ASPECTS.map((a) => ({ value: a, label: `${a} ${t(ASPECT_NAMES[a])}` })),
          ...(isPreset(value) ? [] : [{ value, label: aspectLabel(value) }]),
        ]}
        onChange={(picked) => onChange(picked as Aspect)}
        action={{ label: t('editor.aspectCustom'), onSelect: () => setCustomizing(true) }}
      />
      {customizing && (
        <CustomSize
          from={value}
          onUse={(aspect) => {
            onChange(aspect)
            setCustomizing(false)
          }}
          onClose={() => setCustomizing(false)}
        />
      )}
    </>
  )
}

function CustomSize({ from, onUse, onClose }: { from: Aspect; onUse: (aspect: Aspect) => void; onClose: () => void }) {
  const { t, locale } = useI18n()
  const titleId = useId()
  const [size, setSize] = useState(() => exportSize(from).map(String))
  const [invalid, setInvalid] = useState(false)
  const [width, height] = size.map(Number)
  const aspect = customAspect(width, height)
  const refusing = aspect
    ? (['instagram', 'tiktok'] as const).filter((p) => !whatAccountGets(p, [{ kind: 'image', sizeBytes: 0, durationMs: null, width, height }]).ok)
    : []
  const side = (i: 0 | 1) => ({
    type: 'number',
    inputMode: 'numeric' as const,
    min: MIN_SIDE,
    max: MAX_SIDE,
    value: size[i],
    onChange: (e: { currentTarget: HTMLInputElement }) => {
      const { value } = e.currentTarget
      setSize((now) => now.map((n, at) => (at === i ? value : n)))
      setInvalid(false)
    },
  })

  return (
    <Dialog labelledBy={titleId} onClose={onClose}>
      <h2 id={titleId} className="pe-10 text-lg font-semibold tracking-tight">
        {t('editor.aspectCustomTitle')}
      </h2>
      <form
        noValidate
        className="mt-5 space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          if (aspect) onUse(aspect)
          else setInvalid(true)
        }}
      >
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('editor.aspectWidth')} {...side(0)} />
          <Field label={t('editor.aspectHeight')} {...side(1)} />
        </div>
        <FormError message={invalid ? t('editor.aspectInvalid', { min: MIN_SIDE, max: MAX_SIDE, times: MAX_STRETCH }) : null} />
        {refusing.length > 0 && (
          <p role="status" className="text-sm text-amber-800">
            {t('editor.aspectRefused', { platforms: new Intl.ListFormat(locale).format(refusing.map((p) => PLATFORM_LABEL[p])) })}
          </p>
        )}
        <button type="submit" className={buttonClass('primary')}>
          {t('editor.aspectUse')}
        </button>
      </form>
    </Dialog>
  )
}
