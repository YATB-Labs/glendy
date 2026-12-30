import { createServerFn } from '@tanstack/react-start'
import { getRequestHeader } from '@tanstack/react-start/server'
import {
  changePassword,
  changePasswordInput,
  passwordStatus,
  requestPasswordReset,
  requestPasswordResetInput,
  resetLinkInput,
  resetLinkWorks,
  resetPassword,
  resetPasswordInput,
  setPassword,
  setPasswordInput,
} from './password'
import { sessionActor } from './session'
import { getPublicConfig } from './viewer'

export const sendResetLink = createServerFn({ method: 'POST' })
  .validator(requestPasswordResetInput)
  .handler(({ data }) => requestPasswordReset({ ip: getRequestHeader('cf-connecting-ip') ?? null }, data))

// POST, because a GET would put the link's secret in the address, which is logged.
export const checkResetLink = createServerFn({ method: 'POST' })
  .validator(resetLinkInput)
  .handler(({ data }) => resetLinkWorks(data))

export const saveResetPassword = createServerFn({ method: 'POST' })
  .validator(resetPasswordInput)
  .handler(({ data }) => resetPassword(data))

export const fetchAccountPage = createServerFn({ method: 'GET' }).handler(async () => ({ ...(await passwordStatus(await sessionActor())), ...(await getPublicConfig()) }))

export const saveChangedPassword = createServerFn({ method: 'POST' })
  .validator(changePasswordInput)
  .handler(async ({ data }) => changePassword(await sessionActor(), data))

export const saveFirstPassword = createServerFn({ method: 'POST' })
  .validator(setPasswordInput)
  .handler(async ({ data }) => setPassword(await sessionActor(), data))
