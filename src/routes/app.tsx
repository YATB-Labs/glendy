import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useState } from 'react'
import { Button, GlendyLogo, GlendyMark } from '#/components/ui'
import { authClient } from '#/lib/auth-client'
import { guard } from '#/lib/guard'

export const Route = createFileRoute('/app')({
  beforeLoad: guard('app'),
  head: () => ({ meta: [{ title: 'Home' }] }),
  component: AppHome,
})

function AppHome() {
  const { viewer } = Route.useRouteContext()
  const navigate = useNavigate()
  const [pending, setPending] = useState(false)
  const displayName = viewer.status === 'ready' ? viewer.displayName : ''

  async function signOut() {
    setPending(true)
    await authClient.signOut()
    await navigate({ to: '/' })
  }

  return (
    <div className="min-h-dvh">
      <header className="border-b border-zinc-200">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-4">
          <GlendyLogo />
          <div>
            <Button variant="secondary" className="h-9" onClick={signOut} disabled={pending}>
              Log out
            </Button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-5xl px-4 py-10">
        <h1 className="text-2xl font-semibold tracking-tight">Welcome, {displayName}</h1>
        <p className="mt-2 text-zinc-600">You're all set. The product lives here.</p>
        <div className="mt-8 rounded-2xl border border-dashed border-zinc-300 p-10 text-center text-sm text-zinc-500">
          <GlendyMark size={56} alt="Glendy" className="mx-auto mb-4" />
          Placeholder for the first real feature.
        </div>
      </main>
    </div>
  )
}
