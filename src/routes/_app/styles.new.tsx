import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { StyleEditor } from '#/components/styles'

export const Route = createFileRoute('/_app/styles/new')({
  head: ({ match: { context: { i18n: { t } } } }) => ({ meta: [{ title: t('styles.newStyle') }] }),
  component: NewStylePage,
})

function NewStylePage() {
  const navigate = useNavigate()
  const [id] = useState(() => crypto.randomUUID())
  return (
    <StyleEditor
      id={id}
      initial={null}
      onCreated={(styleId) => void navigate({ to: '/styles/$styleId', params: { styleId }, replace: true })}
    />
  )
}
