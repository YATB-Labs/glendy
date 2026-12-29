// The MCP tools for who may open a video's link. Behind the video-editing flag, like the other video project tools.
import {
  addVideoPeople,
  addVideoPeopleInput,
  getVideoSharing,
  removeVideoPerson,
  removeVideoPersonInput,
  replaceVideoLink,
  updateVideoSharing,
  updateVideoSharingInput,
} from '#/server/videos/share'
import { videoIdInput } from '#/server/videos/videos'
import { byVideoProjectId } from './brand-of'
import { makeTool, type McpTool } from './tool'

const explained = async <R extends { ok: boolean; error?: string }>(answer: Promise<R>) => {
  const result = await answer
  return result.error === 'not_found' ? { ...result, message: 'Nothing in this account has that id. list_videos lists the videos.' } : result
}

export const VIDEO_SHARE_TOOLS: readonly McpTool[] = [
  makeTool(
    'get_video_sharing',
    "Reads who can open a video project's link: access (team: only the user's team, which is how every video starts. invited: also the people added by email. link: anyone who has the link), linkRole, offAt, the people added with their role, and url, the link to send. Everyone in the team can always open it. A guest sees only the newest finished cut, never the assets.",
    videoIdInput,
    { annotations: { readOnlyHint: true, openWorldHint: false }, brand: byVideoProjectId },
    (actor, input) => explained(getVideoSharing(actor, input)),
  ),
  makeTool(
    'update_video_sharing',
    "Changes who can open a video project's link, and what guests get. A setting you leave out stays as it is. This can show the video to people outside the team, so confirm with the user first, above all for access link, which needs no invite. offAt now turns the link off at once, and null turns it on again.",
    updateVideoSharingInput,
    { annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false }, brand: byVideoProjectId },
    (actor, input) => explained(updateVideoSharing(actor, input)),
  ),
  makeTool(
    'replace_video_link',
    'Gives a video project a new link, and the old one stops for everyone who has it. Who may open it stays the same. Use it when a link reached the wrong people. Confirm with the user first.',
    videoIdInput,
    { annotations: { destructiveHint: true, idempotentHint: false, openWorldHint: false }, brand: byVideoProjectId },
    (actor, input) => explained(replaceVideoLink(actor, input)),
  ),
  makeTool(
    'add_video_people',
    "Lets people outside the team open a video project's link by email, or changes the role of those who can already. They sign in with that address. A video that was for the team only becomes invited. Nobody is emailed: give the user the url to send. alreadyOnTeam lists the addresses left out because they are in the team. Confirm the addresses and the role with the user first.",
    addVideoPeopleInput,
    { annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: false }, brand: byVideoProjectId },
    (actor, input) => explained(addVideoPeople(actor, input)),
  ),
  makeTool(
    'remove_video_person',
    "Takes away the access that someone has to a video project by email, at once. While access is link, they can still open it like anyone who has the link. Confirm with the user first.",
    removeVideoPersonInput,
    { annotations: { destructiveHint: true, idempotentHint: true, openWorldHint: false }, brand: byVideoProjectId },
    (actor, input) => explained(removeVideoPerson(actor, input)),
  ),
]
