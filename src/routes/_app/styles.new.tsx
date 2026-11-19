import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { StyleEditor } from '#/components/styles'

// Creates nothing until the first change. The editor then creates the style and this page becomes /styles/$styleId.
export const Route = createFileRoute('/_app/styles/new')({
  head: () => ({ meta: [{ title: 'New style' }] }),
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
