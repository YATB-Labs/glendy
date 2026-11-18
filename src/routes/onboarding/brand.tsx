import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState, type FormEvent } from 'react'
import { OnboardingCard, STEP_PATH, stepGuard } from '#/components/onboarding'
import { Button, Field, FormError } from '#/components/ui'
import { getOnboardingAnswers, saveBrandName } from '#/server/onboarding'
import { siteConfig } from '#/lib/site'

export const Route = createFileRoute('/onboarding/brand')({
  beforeLoad: ({ context }) => stepGuard('brand', context.viewer),
  loader: () => getOnboardingAnswers(),
  gcTime: 0,
  component: YourBrand,
})

function YourBrand() {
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
        setError(`You already have a brand called ${name.trim()}.`)
        setPending(false)
        return
      }
      await navigate({ to: STEP_PATH.connect })
    } catch {
      setError('Could not save. Try again.')
      setPending(false)
    }
  }

  return (
    <OnboardingCard
      step="brand"
      title="Name your brand"
      subtitle={manager ? 'Name the first creator or brand you manage.' : `This is what ${siteConfig.name} makes content for.`}
    >
      <form onSubmit={onSubmit} className="space-y-5">
        <Field
          label="Brand name"
          name="brandName"
          maxLength={80}
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <p className="text-sm text-zinc-500">You can add more brands later.</p>
        <FormError message={error} />
        <div className="flex gap-3">
          <Button type="button" variant="secondary" onClick={() => navigate({ to: STEP_PATH.you })} disabled={pending}>
            Back
          </Button>
          <Button type="submit" disabled={pending || name.trim().length === 0}>
            Continue
          </Button>
        </div>
      </form>
    </OnboardingCard>
  )
}
