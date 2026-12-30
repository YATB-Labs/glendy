import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState, type FormEvent } from 'react'
import { OnboardingCard, STEP_PATH, stepGuard } from '#/components/onboarding'
import { Button, Field, FormError } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { BRAND_NAME_MAX } from '#/lib/team'
import { getOnboardingAnswers, saveBrandName } from '#/server/onboarding'

export const Route = createFileRoute('/onboarding/brand')({
  beforeLoad: ({ context }) => stepGuard('brand', context.viewer),
  loader: () => getOnboardingAnswers(),
  gcTime: 0,
  component: YourBrand,
})

function YourBrand() {
  const { t } = useI18n()
  const saved = Route.useLoaderData()
  const navigate = useNavigate()
  const save = useServerFn(saveBrandName)
  const manager = saved.useCase === 'manager'
  const [name, setName] = useState(saved.brandName ?? (manager ? '' : saved.displayName))
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    setPending(true)
    setError(null)
    try {
      const result = await save({ data: { name } })
      if (!result.ok) {
        setError(result.error === 'name_taken' ? t('onboarding.brandTaken', { name: name.trim() }) : t('onboarding.saveFailed'))
        setPending(false)
        return
      }
      await navigate({ to: STEP_PATH.connect })
    } catch {
      setError(t('onboarding.saveFailed'))
      setPending(false)
    }
  }

  return (
    <OnboardingCard
      step="brand"
      title={t('onboarding.brandTitle')}
      subtitle={t(manager ? 'onboarding.brandManagerSubtitle' : 'onboarding.brandSubtitle')}
    >
      <form onSubmit={onSubmit} className="space-y-5">
        <Field
          label={t('onboarding.brandName')}
          name="brandName"
          maxLength={BRAND_NAME_MAX}
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <p className="text-sm text-zinc-500">{t('onboarding.brandMoreLater')}</p>
        <FormError message={error} />
        <div className="flex gap-3">
          <Button type="button" variant="secondary" onClick={() => navigate({ to: STEP_PATH.you })} disabled={pending}>
            {t('common.back')}
          </Button>
          <Button type="submit" disabled={pending || name.trim().length === 0}>
            {t('common.continue')}
          </Button>
        </div>
      </form>
    </OnboardingCard>
  )
}
