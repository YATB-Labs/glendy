// The MCP tools for what the user and their team are notified about. They use no MCP calls, like the team's tools.
import { getNotificationSettings, notificationSettingsInput, setNotificationEmail, setNotificationEmailInput } from '#/server/notifications/settings'
import { createNotificationWebhook, createNotificationWebhookInput, deleteNotificationWebhook, deleteNotificationWebhookInput, setNotificationWebhook, setNotificationWebhookInput } from '#/server/notifications/webhooks'
import { makeTool, type McpTool } from './tool'

const REFUSALS: Record<string, string> = {
  not_found: 'No such brand or webhook for this user. list_brands shows their brands, and get_notification_settings the webhooks of one.',
  not_available: 'The user does not get that type in this brand, so there is nothing to turn on or off. get_notification_settings lists theirs.',
  forbidden: 'Only owners and admins of the brand manage its webhooks.',
  invalid_url: 'Not a public https address.',
  not_delivered: 'The address did not accept a first message, so nothing was saved. Ask the user to check that they copied all of it, and that the webhook still exists.',
  too_many: 'The brand has 10 webhooks, which is the most. Ask the user which one to remove.',
  rate_limited: 'Too many tries. Wait a minute.',
}

const explained = async <R extends { ok: boolean; error?: string }>(answer: Promise<R>) => {
  const result = await answer
  const message = result.error && REFUSALS[result.error]
  return message ? { ...result, message } : result
}

export const NOTIFICATION_TOOLS: readonly McpTool[] = [
  makeTool(
    'get_notification_settings',
    "Reads what a brand's team is notified about and whether the user gets each by email. video_guest_comment: a guest comments on a video project or replies there. video_access_request: someone outside the team asks to see a video, which only owners and admins hear about. A type missing here is not for the user. Owners and admins also get the brand's webhooks: where its notifications are posted, which types, and failedAt when the last message did not arrive. Their addresses are secret and never returned.",
    notificationSettingsInput,
    { annotations: { readOnlyHint: true, openWorldHint: false }, brand: 'none' },
    (actor, input) => explained(getNotificationSettings(actor, input)),
  ),
  makeTool(
    'set_notification_email',
    "Turns one type of notification email on or off, for the user and one brand only. Teammates choose for themselves. Returns the user's settings.",
    setNotificationEmailInput,
    { annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false }, brand: 'none' },
    (actor, input) => explained(setNotificationEmail(actor, input)),
  ),
  makeTool(
    'create_notification_webhook',
    "Posts a brand's notifications to a Slack channel, a Discord channel or any other address, for owners and admins. The user makes the webhook in that app and gives you its address. It posts a first message there right away, and saves nothing if that fails, so ask the user first. Slack and Discord get a formatted message. Any other address gets JSON: id (the same when a message is tried again), type, createdAt, team, title, text and url. The same address again changes nothing.",
    createNotificationWebhookInput,
    { annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: true }, brand: 'none' },
    (actor, input) => explained(createNotificationWebhook(actor, input)),
  ),
  makeTool(
    'set_notification_webhook',
    "Turns one type of notification on or off for a webhook, for owners and admins. Everyone in that channel reads what is posted: video_access_request has the names and messages of people who ask to see a video.",
    setNotificationWebhookInput,
    { annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false }, brand: 'none' },
    (actor, input) => explained(setNotificationWebhook(actor, input)),
  ),
  makeTool(
    'delete_notification_webhook',
    'Stops posting to a webhook and forgets its address, for owners and admins. To use it again, the user needs the address.',
    deleteNotificationWebhookInput,
    { annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false }, brand: 'none' },
    (actor, input) => explained(deleteNotificationWebhook(actor, input)),
  ),
]
