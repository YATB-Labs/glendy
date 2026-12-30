// The MCP tools for what the user is notified about. They use no MCP calls, like the team's tools.
import { getNotificationSettings, setNotificationEmail, setNotificationEmailInput } from '#/server/notifications/settings'
import { videoIdInput } from '#/server/videos/videos'
import { makeTool, type McpTool } from './tool'

const REFUSALS: Record<string, string> = {
  not_found: 'No such video for this user. list_videos shows their videos.',
  not_available: 'The user does not get that type, so there is nothing to turn on or off. get_notification_settings lists theirs.',
}

const explained = async <R extends { ok: boolean; error?: string }>(answer: Promise<R>) => {
  const result = await answer
  const message = result.error && REFUSALS[result.error]
  return message ? { ...result, message } : result
}

export const NOTIFICATION_TOOLS: readonly McpTool[] = [
  makeTool(
    'get_notification_settings',
    "Reads what a team is notified about one video project, and whether the user gets each by email. video_guest_comment: a guest comments on it or replies there. video_access_request: someone outside the team asks to see it, which only owners and admins hear about. A type missing here is not for the user.",
    videoIdInput,
    { annotations: { readOnlyHint: true, openWorldHint: false }, brand: 'none' },
    (actor, input) => explained(getNotificationSettings(actor, input)),
  ),
  makeTool(
    'set_notification_email',
    "Turns one type of notification email about one video project on or off, for the user only. Other videos keep theirs, and teammates choose for themselves. Returns the user's settings.",
    setNotificationEmailInput,
    { annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false }, brand: 'none' },
    (actor, input) => explained(setNotificationEmail(actor, input)),
  ),
]
