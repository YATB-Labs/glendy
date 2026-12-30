// The web app's adapter for notification settings.
import { createServerFn } from '@tanstack/react-start'
import { webActor } from '#/server/session'
import { getNotificationSettings, notificationSettingsInput, setNotificationEmail, setNotificationEmailInput } from './settings'

export const fetchNotificationSettings = createServerFn({ method: 'GET' })
  .validator(notificationSettingsInput)
  .handler(async ({ data }) => getNotificationSettings(await webActor(), data))

export const setNotificationEmailFn = createServerFn({ method: 'POST' })
  .validator(setNotificationEmailInput)
  .handler(async ({ data }) => setNotificationEmail(await webActor(), data))
