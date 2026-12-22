// Remote MCP OAuth 2.1 browser consent screen. Outside _app so signed-out users redirect to /login?next=...
// and return here to approve or cancel. Protected against clickjacking in src/server.ts.
import { createFileRoute, redirect } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState } from 'react'
import { z } from 'zod'
import { GlendyMark } from '#/components/glendy-mark'
import { AuthCard, Button, FormError } from '#/components/ui'
import type { Viewer } from '#/lib/access'
import { siteConfig } from '#/lib/site'
import { getAppNav } from '#/server/replies/functions'
import { approveOAuthAuthorize, denyOAuthAuthorize, inspectOAuthAuthorize } from '#/server/mcp/functions'
import type { CheckedAuthorizeRequest } from '#/server/mcp/oauth'
import { getViewer } from '#/server/viewer'

const searchSchema = z.object({
  response_type: z.string().optional().catch(undefined),
  client_id: z.string().optional().catch(undefined),
  redirect_uri: z.string().optional().catch(undefined),
  code_challenge: z.string().optional().catch(undefined),
  code_challenge_method: z.string().optional().catch(undefined),
  scope: z.string().optional().catch(undefined),
  state: z.string().optional().catch(undefined),
  resource: z.string().optional().catch(undefined),
})

type LoaderState =
  | { kind: 'invalid'; message: string }
  | { kind: 'consent'; viewer: Extract<Viewer, { status: 'ready' }>; request: CheckedAuthorizeRequest; permissions: string[] }

export const Route = createFileRoute('/oauth/authorize')({
  head: () => ({ meta: [{ title: `Connect to ${siteConfig.name}` }] }),
  validateSearch: searchSchema,
  beforeLoad: async ({ search, location }): Promise<LoaderState> => {
    const checked = await inspectOAuthAuthorize({ data: search })
    // Anyone can register a client, so a bad request never sends the user to its address: only Allow or Cancel does.
    if (!checked.ok) return { kind: 'invalid', message: checked.message }
    const viewer = await getViewer()
    if (viewer.status === 'anonymous') {
      throw redirect({ to: '/login', search: { next: `${location.pathname}${location.searchStr}` } })
    }
    if (viewer.status === 'needs-onboarding') {
      throw redirect({ to: '/onboarding' })
    }
    const { autoReplies } = await getAppNav()
    return {
      kind: 'consent',
      viewer,
      request: checked.request,
      // Everything the one `mcp` scope allows (src/server/mcp/tools.ts).
      permissions: [
        'Read your brands, styles, uploads, and posts',
        'Create, edit, export, and delete carousels and styles',
        'Add and delete uploads',
        'Publish and schedule posts to your connected accounts',
        ...(autoReplies ? ['Create, change, and delete your auto replies'] : []),
      ],
    }
  },
  component: AuthorizePage,
})

function AuthorizePage() {
  const state = Route.useRouteContext()
  const search = Route.useSearch()
  const approve = useServerFn(approveOAuthAuthorize)
  const deny = useServerFn(denyOAuthAuthorize)
  const [pending, setPending] = useState<'allow' | 'cancel' | null>(null)
  const [error, setError] = useState<string | null>(null)

  if (state.kind === 'invalid') {
    return (
      <AuthCard title="Can't connect this app">
        <div className="flex items-start gap-3 rounded-2xl bg-red-50 p-4 text-sm text-red-800">
          <GlendyMark size={36} mood="error" />
          <p>{state.message}</p>
        </div>
      </AuthCard>
    )
  }

  const { request, viewer, permissions } = state

  async function onAllow() {
    setPending('allow')
    setError(null)
    try {
      const result = await approve({ data: search })
      if (result.ok) {
        window.location.assign(result.redirectTo)
        return
      }
      if (result.redirectTo) {
        window.location.assign(result.redirectTo)
        return
      }
      setError(result.message)
      setPending(null)
    } catch {
      setError("Couldn't complete authorization. Try again.")
      setPending(null)
    }
  }

  async function onCancel() {
    setPending('cancel')
    setError(null)
    try {
      const result = await deny({ data: search })
      if (result.ok) {
        window.location.assign(result.redirectTo)
        return
      }
      setError(result.message)
      setPending(null)
    } catch {
      setError("Couldn't cancel authorization. Close this tab to abort.")
      setPending(null)
    }
  }

  return (
    <AuthCard title={`Connect ${request.clientName}`}>
      <p className="text-sm text-zinc-600">
        <span className="font-semibold text-zinc-900">{request.clientName}</span> wants access to your {siteConfig.name} account.
      </p>

      <div className="rounded-2xl bg-zinc-50 px-4 py-3 text-xs text-zinc-600">
        <p>
          Signed in as <span className="font-medium text-zinc-900">{viewer.email}</span>
        </p>
        <p className="mt-1">
          Returns to <span className="font-mono text-zinc-800">{request.redirectHost}</span>
        </p>
      </div>

      <ul className="space-y-1.5 text-sm text-zinc-700">
        {permissions.map((permission) => (
          <li key={permission} className="flex items-center gap-2">
            <span className="size-1.5 shrink-0 rounded-full bg-brand-600" aria-hidden />
            {permission}
          </li>
        ))}
      </ul>

      <FormError message={error} />

      <div className="flex flex-col gap-2.5 pt-1">
        <Button type="button" onClick={onAllow} disabled={pending !== null}>
          {pending === 'allow' ? 'Connecting…' : 'Allow'}
        </Button>
        <Button type="button" variant="secondary" onClick={onCancel} disabled={pending !== null}>
          Cancel
        </Button>
      </div>
    </AuthCard>
  )
}
