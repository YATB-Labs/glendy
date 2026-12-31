import { createFileRoute } from '@tanstack/react-router'
import { StyleEditor, StyleGone } from '#/components/styles'
import { fetchStyle } from '#/server/styles/functions'

export const Route = createFileRoute('/_app/styles/$styleId')({
  loader: ({ params: { styleId } }) => fetchStyle({ data: { styleId } }),
  head: ({ loaderData, match: { context: { i18n: { t } } } }) => ({ meta: [{ title: loaderData?.ok ? loaderData.style.title : t('common.navSavedStyles') }] }),
  gcTime: 0,
  component: StylePage,
})

function StylePage() {
  const result = Route.useLoaderData()
  if (!result.ok) {
    return (
      <main className="mx-auto max-w-5xl px-4 pt-8 pb-20">
        <StyleGone />
      </main>
    )
  }
  const { style } = result
  return (
    <StyleEditor
      key={style.id}
      brandId={style.brandId}
      id={style.id}
      initial={style}
    />
  )
}
