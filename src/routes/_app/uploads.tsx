import { createFileRoute } from '@tanstack/react-router'
import { UploadsLibrary } from '#/components/uploads-library'
import { fetchBrandKit } from '#/server/brand-functions'

export const Route = createFileRoute('/_app/uploads')({
  head: ({ match: { context: { i18n: { t } } } }) => ({ meta: [{ title: t('common.navUploads') }] }),
  loader: async () => {
    const brand = await fetchBrandKit({ data: {} })
    if (!brand.ok) throw new Error('No brand')
    return { brandId: brand.brandId }
  },
  gcTime: 0,
  component: UploadsPage,
})

function UploadsPage() {
  const { brandId } = Route.useLoaderData()
  return <UploadsLibrary brandId={brandId} />
}
