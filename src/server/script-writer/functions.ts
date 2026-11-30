import { createServerFn } from '@tanstack/react-start'
import { getCookie } from '@tanstack/react-start/server'
import { POSTS_WIDTH_COOKIE, parsePostsWidth } from '#/lib/script-writer'
import { requireVerifiedUser } from '#/server/session'
import { createChat, createChatInput, deleteChat, deleteChatInput, renameChat, renameChatInput } from './chats'
import {
  createWorkspace,
  createWorkspaceInput,
  deleteWorkspace,
  deleteWorkspaceInput,
  getWorkspaceView,
  getWorkspaceViewInput,
  listWorkspaces,
  listWorkspacesInput,
  renameWorkspace,
  renameWorkspaceInput,
} from './workspaces'

const actor = async () => ({ userId: (await requireVerifiedUser()).id })

export const fetchWorkspaces = createServerFn({ method: 'GET' })
  .validator(listWorkspacesInput)
  .handler(async ({ data }) => listWorkspaces(await actor(), data))

/** The view, and the Posts panel width this browser saved, so the server draws the page at that width. */
export const fetchWorkspaceView = createServerFn({ method: 'GET' })
  .validator(getWorkspaceViewInput)
  .handler(async ({ data }) => ({ ...(await getWorkspaceView(await actor(), data)), postsWidth: parsePostsWidth(getCookie(POSTS_WIDTH_COOKIE)) }))

export const startWorkspace = createServerFn({ method: 'POST' })
  .validator(createWorkspaceInput)
  .handler(async ({ data }) => createWorkspace(await actor(), data))

export const saveWorkspaceName = createServerFn({ method: 'POST' })
  .validator(renameWorkspaceInput)
  .handler(async ({ data }) => renameWorkspace(await actor(), data))

export const removeWorkspace = createServerFn({ method: 'POST' })
  .validator(deleteWorkspaceInput)
  .handler(async ({ data }) => deleteWorkspace(await actor(), data))

export const startChat = createServerFn({ method: 'POST' })
  .validator(createChatInput)
  .handler(async ({ data }) => createChat(await actor(), data))

export const saveChatTitle = createServerFn({ method: 'POST' })
  .validator(renameChatInput)
  .handler(async ({ data }) => renameChat(await actor(), data))

export const removeChat = createServerFn({ method: 'POST' })
  .validator(deleteChatInput)
  .handler(async ({ data }) => deleteChat(await actor(), data))
