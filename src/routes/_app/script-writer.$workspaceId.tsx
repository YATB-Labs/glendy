import { createFileRoute } from '@tanstack/react-router'
import { z } from 'zod'
import { Workspace, WorkspaceGone } from '#/components/script-writer'
import { workspaceName } from '#/lib/script-writer'
import { fetchWorkspaceView } from '#/server/script-writer/functions'

export const Route = createFileRoute('/_app/script-writer/$workspaceId')({
  // The open chat, so a reload or a shared link keeps it.
  validateSearch: z.object({ chat: z.string().min(1).max(100).optional().catch(undefined) }),
  loaderDeps: ({ search }) => ({ chat: search.chat }),
  loader: ({ params: { workspaceId }, deps: { chat } }) => fetchWorkspaceView({ data: { workspaceId, chatId: chat } }),
  head: ({ loaderData }) => ({ meta: [{ title: loaderData?.ok ? workspaceName(loaderData.view.workspace.name) : 'Script Writer' }] }),
  gcTime: 0,
  component: WorkspacePage,
})

function WorkspacePage() {
  const result = Route.useLoaderData()
  return result.ok ? <Workspace view={result.view} postsWidth={result.postsWidth} /> : <WorkspaceGone />
}
