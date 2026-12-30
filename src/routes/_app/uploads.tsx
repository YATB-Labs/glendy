import { createFileRoute } from '@tanstack/react-router'
import { UploadsLibrary } from '#/components/uploads-library'
import { fetchActiveBrandId } from '#/server/brand-functions'

export const Route = createFileRoute('/_app/uploads')({
  head: ({ match: { context: { i18n: { t } } } }) => ({ meta: [{ title: t('common.navUploads') }] }),
  loader: async () => {
    const brandId = await fetchActiveBrandId()
    if (!brandId) throw new Error('No brand')
    return { brandId }
  },
  gcTime: 0,
  component: UploadsPage,
})

function UploadsPage() {
  const { brandId } = Route.useLoaderData()
  return <UploadsLibrary brandId={brandId} />
}
