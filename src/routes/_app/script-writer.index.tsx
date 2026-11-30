import { createFileRoute } from '@tanstack/react-router'
import { WorkspaceList } from '#/components/script-writer'
import { fetchWorkspaces } from '#/server/script-writer/functions'

export const Route = createFileRoute('/_app/script-writer/')({
  head: () => ({ meta: [{ title: 'Script Writer' }] }),
  loader: async () => {
    const result = await fetchWorkspaces({ data: {} })
    if (!result.ok) throw new Error('No brand')
    return result
  },
  gcTime: 0,
  component: ScriptWriterPage,
})

function ScriptWriterPage() {
  const { workspaces } = Route.useLoaderData()
  return <WorkspaceList workspaces={workspaces} />
}
