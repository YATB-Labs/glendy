import { redirect } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { useI18n } from '#/i18n/react'
import { CARD } from '#/components/ui'
import { ONBOARDING_STEPS, onboardingStepRedirect, type OnboardingPage, type OnboardingStep, type Viewer } from '#/lib/access'

export const STEP_PATH = {
  you: '/onboarding/you',
  brand: '/onboarding/brand',
  connect: '/onboarding/connect',
  agent: '/onboarding/agent',
} as const satisfies Record<OnboardingStep, string>

export const PAGE_PATH = { welcome: '/onboarding/welcome', ...STEP_PATH, start: '/onboarding/start' } as const satisfies Record<OnboardingPage, string>

/** `beforeLoad` for a step route: sends the viewer to the welcome story until they finish it, and to their current step if `step` is ahead of it. */
export function stepGuard(step: OnboardingStep, viewer: Viewer) {
  if (viewer.status !== 'needs-onboarding') return
  if (viewer.resume === 'welcome') throw redirect({ to: PAGE_PATH.welcome })
  const to = onboardingStepRedirect(step, viewer.step)
  if (to) throw redirect({ to: STEP_PATH[to] })
}

export function OnboardingCard({
  step,
  title,
  subtitle,
  children,
}: {
  /** Leave out on a page after the last step, which has a larger card. */
  step?: OnboardingStep
  title: string
  subtitle?: ReactNode
  children: ReactNode
}) {
  const { t } = useI18n()
  const index = step ? ONBOARDING_STEPS.indexOf(step) : -1
  return (
    <div className={`w-full p-6 ${step ? 'max-w-md sm:p-8' : 'max-w-xl sm:p-10'} ${CARD}`}>
      {step && (
        <div className="mb-6">
          <p className="text-xs font-medium text-zinc-500">
            {t('onboarding.stepOf', { step: index + 1, total: ONBOARDING_STEPS.length })}
          </p>
          <div className="mt-2 flex gap-1.5">
            {ONBOARDING_STEPS.map((s, i) => (
              <span key={s} className={`h-1.5 flex-1 rounded-full ${i <= index ? 'bg-brand-600' : 'bg-zinc-200'}`} />
            ))}
          </div>
        </div>
      )}
      <h1 className={`font-semibold tracking-tight ${step ? 'text-xl' : 'text-2xl'}`}>{title}</h1>
      {subtitle ? <p className="mt-1 text-sm text-zinc-600">{subtitle}</p> : null}
      <div className="mt-6">{children}</div>
    </div>
  )
}

export function Choice({
  name,
  checked,
  onChange,
  label,
  hint,
}: {
  name: string
  checked: boolean
  onChange: () => void
  label: string
  hint?: ReactNode
}) {
  return (
    <label
      className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-4 text-sm transition-colors ${checked ? 'border-brand-500 bg-brand-50' : 'border-zinc-200 hover:bg-zinc-50'}`}
    >
      <input type="radio" name={name} className="mt-0.5 size-4 accent-brand-600" checked={checked} onChange={onChange} />
      <span>
        <span className="block font-medium">{label}</span>
        {hint ? <span className="text-zinc-600">{hint}</span> : null}
      </span>
    </label>
  )
}
