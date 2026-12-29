import { createFileRoute, useLoaderData, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { StyleEditor } from '#/components/styles'

export const Route = createFileRoute('/_app/styles/new')({
  head: ({ match: { context: { i18n: { t } } } }) => ({ meta: [{ title: t('styles.newStyle') }] }),
  component: NewStylePage,
})

function NewStylePage() {
  const navigate = useNavigate()
  // The team this tab shows. The active one can change in another tab.
  const brandId = useLoaderData({ from: '/_app' }).teams.find((team) => team.active)?.id
  const [id] = useState(() => crypto.randomUUID())
  return (
    <StyleEditor
      brandId={brandId}
      id={id}
      initial={null}
      onCreated={(styleId) => void navigate({ to: '/styles/$styleId', params: { styleId }, replace: true })}
    />
  )
}
