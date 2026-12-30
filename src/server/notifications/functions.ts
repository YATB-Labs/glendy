// The web app's adapter for notification settings.
import { createServerFn } from '@tanstack/react-start'
import { webActor } from '#/server/session'
import { getNotificationSettings, notificationSettingsInput, setNotificationEmail, setNotificationEmailInput } from './settings'
import { createNotificationWebhook, createNotificationWebhookInput, deleteNotificationWebhook, deleteNotificationWebhookInput, setNotificationWebhook, setNotificationWebhookInput } from './webhooks'

export const fetchNotificationSettings = createServerFn({ method: 'GET' })
  .validator(notificationSettingsInput)
  .handler(async ({ data }) => getNotificationSettings(await webActor(), data))

export const setNotificationEmailFn = createServerFn({ method: 'POST' })
  .validator(setNotificationEmailInput)
  .handler(async ({ data }) => setNotificationEmail(await webActor(), data))

export const createNotificationWebhookFn = createServerFn({ method: 'POST' })
  .validator(createNotificationWebhookInput)
  .handler(async ({ data }) => createNotificationWebhook(await webActor(), data))

export const setNotificationWebhookFn = createServerFn({ method: 'POST' })
  .validator(setNotificationWebhookInput)
  .handler(async ({ data }) => setNotificationWebhook(await webActor(), data))

export const deleteNotificationWebhookFn = createServerFn({ method: 'POST' })
  .validator(deleteNotificationWebhookInput)
  .handler(async ({ data }) => deleteNotificationWebhook(await webActor(), data))
