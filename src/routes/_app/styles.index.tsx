import { createFileRoute } from '@tanstack/react-router'
import { StyleLibrary } from '#/components/styles'
import { fetchStyles } from '#/server/styles/functions'

export const Route = createFileRoute('/_app/styles/')({
  head: ({ match: { context: { i18n: { t } } } }) => ({ meta: [{ title: t('common.navSavedStyles') }] }),
  loader: async () => {
    const result = await fetchStyles({ data: {} })
    if (!result.ok) throw new Error('No brand')
    return result
  },
  gcTime: 0,
  component: StylesPage,
})

function StylesPage() {
  const { brandId, styles, starters } = Route.useLoaderData()
  return <StyleLibrary brandId={brandId} styles={styles} starters={starters} />
}
