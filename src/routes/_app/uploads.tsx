import { createFileRoute } from '@tanstack/react-router'
import { UploadsLibrary } from '#/components/uploads-library'
import { fetchBrands } from '#/server/brand-functions'

export const Route = createFileRoute('/_app/uploads')({
  head: () => ({ meta: [{ title: 'Uploads' }] }),
  loader: async () => {
    const { brands } = await fetchBrands()
    if (brands.length === 0) throw new Error('No brand')
    return { brands: brands.map(({ id, name }) => ({ id, name })) }
  },
  gcTime: 0,
  component: UploadsPage,
})

function UploadsPage() {
  const { brands } = Route.useLoaderData()
  return <UploadsLibrary brands={brands} />
}
