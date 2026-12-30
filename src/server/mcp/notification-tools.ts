// The MCP tools for what the user is notified about. They use no MCP calls, like the team's tools.
import { getNotificationSettings, notificationSettingsInput, setNotificationEmail, setNotificationEmailInput } from '#/server/notifications/settings'
import { makeTool, type McpTool } from './tool'

const REFUSALS: Record<string, string> = {
  not_found: 'No such brand for this user. list_brands shows their brands.',
  not_available: 'The user does not get that type in this brand, so there is nothing to turn on or off. get_notification_settings lists theirs.',
}

const explained = async <R extends { ok: boolean; error?: string }>(answer: Promise<R>) => {
  const result = await answer
  const message = result.error && REFUSALS[result.error]
  return message ? { ...result, message } : result
}

export const NOTIFICATION_TOOLS: readonly McpTool[] = [
  makeTool(
    'get_notification_settings',
    "Reads what a brand's team is notified about and whether the user gets each by email. video_guest_comment: a guest comments on a video project or replies there. video_access_request: someone outside the team asks to see a video, which only owners and admins hear about. A type missing here is not for the user.",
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
]
