import { createServerFn } from '@tanstack/react-start'
import { requireVerifiedUser } from './session'
import { connectStep } from './social/connect'
import { saveBrand, saveBrandInput } from './brands'
import { log } from './log'
import { completeWelcome, passConnectStep, saveWelcomeScreen, saveWelcomeScreenInput } from './onboarding-progress'
import { finishOnboarding, onboardingAnswers, saveProfile, saveProfileInput } from './profile'

export const getOnboardingAnswers = createServerFn({ method: 'GET' }).handler(async () => onboardingAnswers({ userId: (await requireVerifiedUser()).id }))

export const saveStoryScreen = createServerFn({ method: 'POST' })
  .validator(saveWelcomeScreenInput)
  .handler(async ({ data }) => saveWelcomeScreen({ userId: (await requireVerifiedUser()).id }, data))

export const finishStory = createServerFn({ method: 'POST' }).handler(async () => completeWelcome({ userId: (await requireVerifiedUser()).id }))

export const saveAboutYou = createServerFn({ method: 'POST' })
  .validator(saveProfileInput)
  .handler(async ({ data }) => saveProfile({ userId: (await requireVerifiedUser()).id }, data))

export const saveBrandName = createServerFn({ method: 'POST' })
  .validator(saveBrandInput)
  .handler(async ({ data }) => saveBrand({ userId: (await requireVerifiedUser()).id }, data))

export const getConnectStep = createServerFn({ method: 'GET' }).handler(async () => {
  const step = await connectStep({ userId: (await requireVerifiedUser()).id })
  if (!step.ok) throw new Error('Onboarding is missing a brand')
  return step
})

export const leaveConnectStep = createServerFn({ method: 'POST' }).handler(async () => passConnectStep({ userId: (await requireVerifiedUser()).id }))

export const completeOnboarding = createServerFn({ method: 'POST' }).handler(async () => {
  const userId = (await requireVerifiedUser()).id
  const result = await finishOnboarding({ userId })
  if (!result.ok) log('warn', 'Onboarding cannot finish', { reason: result.error, user_id: userId })
  return result
})
