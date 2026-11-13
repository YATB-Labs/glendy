import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState, type FormEvent, type ReactNode } from 'react'
import { Button, Field, FormError, GlendyLogo } from '#/components/ui'
import { authClient } from '#/lib/auth-client'
import { guard } from '#/lib/guard'
import { completeOnboarding } from '#/server/viewer'
import type { UseCase } from '#/server/db/schema'

export const Route = createFileRoute('/onboarding')({
  beforeLoad: guard('onboarding'),
  head: () => ({ meta: [{ title: 'Welcome' }] }),
  component: OnboardingPage,
})

type Answers = { displayName: string; useCase: UseCase | null; productUpdates: boolean }

const STEPS = ['name', 'use-case', 'preferences'] as const
type StepId = (typeof STEPS)[number]

const USE_CASE_OPTIONS: Array<{ value: UseCase; label: string; hint: string }> = [
  { value: 'personal', label: 'For myself', hint: 'Personal projects and everyday use.' },
  { value: 'work', label: 'For work', hint: 'With a team or for clients.' },
  { value: 'exploring', label: 'Just exploring', hint: 'Seeing what this can do.' },
]

const STEP_COPY: Record<StepId, { title: string; canContinue: (a: Answers) => boolean }> = {
  name: { title: 'What should we call you?', canContinue: (a) => a.displayName.trim().length > 0 },
  'use-case': { title: 'What brings you here?', canContinue: (a) => a.useCase !== null },
  preferences: { title: 'A couple of preferences', canContinue: () => true },
}

function OnboardingPage() {
  const { viewer } = Route.useRouteContext()
  const navigate = useNavigate()
  const save = useServerFn(completeOnboarding)
  const [index, setIndex] = useState(0)
  const [answers, setAnswers] = useState<Answers>({
    displayName: viewer.status === 'needs-onboarding' ? viewer.name : '',
    useCase: null,
    productUpdates: false,
  })
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const step = STEPS[index]
  const isLast = index === STEPS.length - 1
  const update = (patch: Partial<Answers>) => setAnswers((a) => ({ ...a, ...patch }))

  async function onSubmit(e: FormEvent) {
    e.preventDefault()
    if (!isLast) return setIndex(index + 1)
    if (!answers.useCase) return
    setPending(true)
    setError(null)
    try {
      await save({ data: { ...answers, useCase: answers.useCase } })
      await navigate({ to: '/app' })
    } catch {
      setError('Could not save your answers. Try again.')
      setPending(false)
    }
  }

  return (
    <div className="flex min-h-dvh flex-col items-center px-4 py-10 sm:justify-center">
      <div className="mb-8">
        <GlendyLogo />
      </div>
      <form onSubmit={onSubmit} className="w-full max-w-md rounded-2xl border border-zinc-200 p-6 shadow-sm sm:p-8">
        <ProgressBar current={index} total={STEPS.length} />
        <h1 className="mt-6 text-xl font-semibold tracking-tight">{STEP_COPY[step].title}</h1>
        <div className="mt-6 space-y-4">
          {step === 'name' && (
            <Field
              label="Your name"
              name="displayName"
              autoComplete="name"
              maxLength={80}
              autoFocus
              value={answers.displayName}
              onChange={(e) => update({ displayName: e.target.value })}
            />
          )}
          {step === 'use-case' && (
            <fieldset className="space-y-2">
              <legend className="sr-only">What brings you here?</legend>
              {USE_CASE_OPTIONS.map((option) => (
                <Choice
                  key={option.value}
                  checked={answers.useCase === option.value}
                  onChange={() => update({ useCase: option.value })}
                  label={option.label}
                  hint={option.hint}
                />
              ))}
            </fieldset>
          )}
          {step === 'preferences' && (
            <label className="flex items-start gap-3 rounded-lg border border-zinc-200 p-4 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 size-4 accent-brand-600"
                checked={answers.productUpdates}
                onChange={(e) => update({ productUpdates: e.target.checked })}
              />
              <span>
                <span className="block font-medium">Send me product updates</span>
                <span className="text-zinc-600">Occasional emails about new features. Change this anytime.</span>
              </span>
            </label>
          )}
          <FormError message={error} />
        </div>
        <div className="mt-8 flex gap-3">
          {index > 0 && (
            <Button type="button" variant="secondary" onClick={() => setIndex(index - 1)} disabled={pending}>
              Back
            </Button>
          )}
          <Button type="submit" disabled={pending || !STEP_COPY[step].canContinue(answers)}>
            {isLast ? 'Finish' : 'Continue'}
          </Button>
        </div>
      </form>
      <button
        type="button"
        onClick={async () => {
          await authClient.signOut()
          await navigate({ to: '/' })
        }}
        className="mt-6 text-sm text-zinc-500 hover:text-zinc-900"
      >
        Not you? Log out
      </button>
    </div>
  )
}

function ProgressBar({ current, total }: { current: number; total: number }) {
  return (
    <div>
      <p className="text-xs font-medium text-zinc-500">
        Step {current + 1} of {total}
      </p>
      <div className="mt-2 flex gap-1.5">
        {Array.from({ length: total }, (_, i) => (
          <span key={i} className={`h-1.5 flex-1 rounded-full ${i <= current ? 'bg-brand-600' : 'bg-zinc-200'}`} />
        ))}
      </div>
    </div>
  )
}

function Choice({
  checked,
  onChange,
  label,
  hint,
}: {
  checked: boolean
  onChange: () => void
  label: string
  hint: ReactNode
}) {
  return (
    <label
      className={`flex cursor-pointer items-start gap-3 rounded-lg border p-4 text-sm ${checked ? 'border-brand-500 bg-brand-50' : 'border-zinc-200 hover:bg-zinc-50'}`}
    >
      <input type="radio" name="useCase" className="mt-0.5 size-4 accent-brand-600" checked={checked} onChange={onChange} />
      <span>
        <span className="block font-medium">{label}</span>
        <span className="text-zinc-600">{hint}</span>
      </span>
    </label>
  )
}
