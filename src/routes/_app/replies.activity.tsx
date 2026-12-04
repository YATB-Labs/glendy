import { createFileRoute, notFound } from '@tanstack/react-router'
import { ActivityList, RepliesTabs } from '#/components/replies'
import { getActivity } from '#/server/replies/functions'

export const Route = createFileRoute('/_app/replies/activity')({
  head: () => ({ meta: [{ title: 'Auto replies activity' }] }),
  loader: async () => {
    const result = await getActivity({ data: {} })
    if (!result.ok) throw notFound()
    return result
  },
  gcTime: 0,
  component: ActivityPage,
})

function ActivityPage() {
  const { events } = Route.useLoaderData()
  return (
    <main className="mx-auto max-w-5xl px-4 pt-10 pb-20">
      <h1 className="text-2xl font-semibold tracking-tight">Auto replies</h1>
      <RepliesTabs current="activity" />
      <ActivityList events={events} />
    </main>
  )
}
