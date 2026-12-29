// Remote MCP OAuth 2.1 browser consent screen. Outside _app so signed-out users redirect to /login?next=...
// and return here to approve or cancel. Protected against clickjacking in src/server.ts.
import { createFileRoute, redirect } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState } from 'react'
import { z } from 'zod'
import { GlendyMark } from '#/components/glendy-mark'
import { AuthCard, Button, FormError } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
import type { Viewer } from '#/lib/access'
import { getAppNav } from '#/server/replies/functions'
import { approveOAuthAuthorize, denyOAuthAuthorize, inspectOAuthAuthorize } from '#/server/mcp/functions'
import type { AuthorizeError, CheckedAuthorizeRequest } from '#/server/mcp/oauth'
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

const ERROR_KEY = {
  invalid_client: 'mcp.consentUnknownClient',
  invalid_redirect_uri: 'mcp.consentBadRedirect',
  invalid_request: 'mcp.consentBadRequest',
  unsupported_response_type: 'mcp.consentBadRequest',
  invalid_scope: 'mcp.consentBadScope',
  invalid_target: 'mcp.consentBadTarget',
  unverified_email: 'mcp.consentUnverified',
} as const satisfies Record<AuthorizeError, PlainKey>

type LoaderState =
  | { kind: 'invalid'; error: AuthorizeError }
  | { kind: 'consent'; viewer: Exclude<Viewer, { status: 'anonymous' }>; request: CheckedAuthorizeRequest; permissions: PlainKey[] }

export const Route = createFileRoute('/oauth/authorize')({
  validateSearch: searchSchema,
  beforeLoad: async ({ search, location }): Promise<LoaderState> => {
    const checked = await inspectOAuthAuthorize({ data: search })
    // Anyone can register a client, so a bad request never sends the user to its address: only Allow or Cancel does.
    if (!checked.ok) return { kind: 'invalid', error: checked.error }
    const viewer = await getViewer()
    if (viewer.status === 'anonymous') {
      throw redirect({ to: '/login', search: { next: `${location.pathname}${location.searchStr}` } })
    }
    // Connecting an agent is the last step of onboarding.
    if (viewer.status === 'needs-onboarding' && viewer.step !== 'agent') {
      throw redirect({ to: '/onboarding' })
    }
    const { autoReplies } = await getAppNav()
    return {
      kind: 'consent',
      viewer,
      request: checked.request,
      // Everything the one `mcp` scope allows (src/server/mcp/tools.ts).
      permissions: [
        'mcp.consentRead',
        'mcp.consentEdit',
        'mcp.consentUploads',
        'mcp.consentPublish',
        'mcp.consentTeam',
        ...(autoReplies ? (['mcp.consentReplies'] as const) : []),
      ],
    }
  },
  head: ({ match: { context: { i18n: { t } } } }) => ({ meta: [{ title: t('mcp.consentHead') }] }),
  component: AuthorizePage,
})

function AuthorizePage() {
  const state = Route.useRouteContext()
  const search = Route.useSearch()
  const approve = useServerFn(approveOAuthAuthorize)
  const deny = useServerFn(denyOAuthAuthorize)
  const [pending, setPending] = useState<'allow' | 'cancel' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const { t, rich } = useI18n()

  if (state.kind === 'invalid') {
    return (
      <AuthCard title={t('mcp.consentInvalid')}>
        <div className="flex items-start gap-3 rounded-2xl bg-red-50 p-4 text-sm text-red-800">
          <GlendyMark size={36} mood="error" />
          <p>{t(ERROR_KEY[state.error])}</p>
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
      setError(t(ERROR_KEY[result.error]))
      setPending(null)
    } catch {
      setError(t('mcp.consentAllowFailed'))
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
      setError(t(ERROR_KEY[result.error]))
      setPending(null)
    } catch {
      setError(t('mcp.consentCancelFailed'))
      setPending(null)
    }
  }

  return (
    <AuthCard title={t('mcp.consentTitle', { client: request.clientName })}>
      <p className="text-sm text-zinc-600">
        {rich('mcp.consentWants', { client: <span className="font-semibold text-zinc-900">{request.clientName}</span> })}
      </p>

      <div className="rounded-2xl bg-zinc-50 px-4 py-3 text-xs text-zinc-600">
        <p>
          {rich('mcp.consentSignedInAs', { email: <span className="font-medium text-zinc-900">{viewer.email}</span> })}
        </p>
        <p className="mt-1">
          {rich('mcp.consentReturnsTo', { host: <span className="font-mono text-zinc-800">{request.redirectHost}</span> })}
        </p>
      </div>

      <ul className="space-y-1.5 text-sm text-zinc-700">
        {permissions.map((permission) => (
          <li key={permission} className="flex items-center gap-2">
            <span className="size-1.5 shrink-0 rounded-full bg-brand-600" aria-hidden />
            {t(permission)}
          </li>
        ))}
      </ul>

      <FormError message={error} />

      <div className="flex flex-col gap-2.5 pt-1">
        <Button type="button" onClick={onAllow} disabled={pending !== null}>
          {t(pending === 'allow' ? 'mcp.consentConnecting' : 'mcp.consentAllow')}
        </Button>
        <Button type="button" variant="secondary" onClick={onCancel} disabled={pending !== null}>
          {t('common.cancel')}
        </Button>
      </div>
    </AuthCard>
  )
}
