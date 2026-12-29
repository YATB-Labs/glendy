// The page an invite's email links to: sign in or make an account with the invited email, then join. Outside _guest and
// _app, because it takes signed-in and signed-out visitors. src/server.ts keeps its address, which holds the secret, private.
import { Link, createFileRoute, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useState, type FormEvent } from 'react'
import { z } from 'zod'
import { CodeForm, GoogleButton, SendCodeForm } from '#/components/auth-forms'
import { GlendyMark } from '#/components/glendy-mark'
import { ROLE, TeamMark } from '#/components/team/parts'
import { AuthCard, Button, buttonClass, Field, FormError } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
import { authClient, authErrorMessage } from '#/lib/auth-client'
import { resetPostHogIdentity } from '#/lib/posthog'
import { invitePath } from '#/lib/team'
import { fetchInvitePage, joinTeam } from '#/server/team/functions'
import type { InvitePreview, InviteState } from '#/server/team/invites'

export const Route = createFileRoute('/invite')({
  validateSearch: z.object({ token: z.string().max(200).catch('') }),
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => fetchInvitePage({ data: deps }),
  gcTime: 0,
  head: ({ match: { context: { i18n: { t } } } }) => ({ meta: [{ title: t('team.joinHead') }, { name: 'robots', content: 'noindex, nofollow' }] }),
  component: InvitePage,
})

const ENDED = {
  expired: { title: 'team.expiredTitle', body: 'team.expiredBody' },
  revoked: { title: 'team.revokedTitle', body: 'team.revokedBody' },
  declined: { title: 'team.revokedTitle', body: 'team.declinedBody' },
  accepted: { title: 'team.usedTitle', body: 'team.usedBody' },
  unknown: { title: 'team.revokedTitle', body: 'team.unknownBody' },
} as const satisfies Record<Exclude<InviteState, 'pending'> | 'unknown', { title: PlainKey; body: PlainKey }>

function InvitePage() {
  return <main><Step /></main>
}

function Step() {
  const { invite, viewer } = Route.useLoaderData()
  if (!invite) return <Ended state="unknown" />
  if (invite.state !== 'pending') return <Ended state={invite.state} />
  if (!viewer) return <SignIn invite={invite} />
  return viewer.invited ? <Join invite={invite} viewer={viewer} /> : <WrongAccount invite={invite} email={viewer.email} />
}

function Ended({ state }: { state: keyof typeof ENDED }) {
  const { t } = useI18n()
  return (
    <AuthCard title={t(ENDED[state].title)} subtitle={t(ENDED[state].body)}>
      <GlendyMark size={96} mood={state === 'accepted' ? 'happy' : 'curious'} className="mx-auto" />
      <Link to="/posts" className={`w-full ${buttonClass()}`}>{t('team.openApp')}</Link>
    </AuthCard>
  )
}

function Invited({ invite }: { invite: InvitePreview }) {
  const { t } = useI18n()
  const role = t(ROLE[invite.role])
  return (
    <span className="mt-3 flex items-center gap-3 rounded-2xl bg-zinc-50 p-3">
      <TeamMark name={invite.brandName} className="size-10 rounded-xl" />
      <span className="min-w-0">
        <span className="block font-medium wrap-anywhere text-zinc-900"><bdi>{invite.brandName}</bdi></span>
        <span className="block text-xs text-zinc-500">{invite.invitedBy ? t('team.invitedYou', { name: invite.invitedBy, role }) : t('team.yourRoleWillBe', { role })}</span>
      </span>
    </span>
  )
}

/** The same steps with and without an account: a code sent to the invited email signs in, and makes the account if there is none. */
function SignIn({ invite }: { invite: InvitePreview }) {
  const { t } = useI18n()
  const router = useRouter()
  const { token } = Route.useSearch()
  const [sent, setSent] = useState(false)
  if (sent) {
    return (
      <AuthCard title={t('auth.checkEmailTitle')} subtitle={<Invited invite={invite} />}>
        <CodeForm
          email={invite.email}
          submitLabel={t('common.continue')}
          onSubmit={async (otp) => {
            const { error } = await authClient.signIn.emailOtp({ email: invite.email, otp })
            if (error) return authErrorMessage(t, error)
            await router.invalidate()
            return null
          }}
        />
      </AuthCard>
    )
  }
  return (
    <AuthCard title={t('team.joinTitle', { team: invite.brandName })} subtitle={<Invited invite={invite} />}>
      <GoogleButton next={invitePath(token)} />
      <SendCodeForm submitLabel={t('auth.emailCode')} email={invite.email} onSent={() => setSent(true)} />
    </AuthCard>
  )
}

const JOIN_ERROR = { expired: 'team.expiredTitle', revoked: 'team.revokedTitle', declined: 'team.revokedTitle', used: 'team.usedTitle', not_found: 'team.revokedTitle' } as const satisfies Record<Extract<Awaited<ReturnType<typeof joinTeam>>, { ok: false }>['error'], PlainKey>

function Join({ invite, viewer }: { invite: InvitePreview; viewer: { email: string; hasName: boolean } }) {
  const { t } = useI18n()
  const accept = useServerFn(joinTeam)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function join(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const displayName = String(new FormData(e.currentTarget).get('name') ?? '').trim() || undefined
    setPending(true)
    setError(null)
    const result = await accept({ data: { inviteId: invite.inviteId, displayName } }).catch(() => null)
    if (result?.ok) return window.location.assign('/posts')
    setPending(false)
    setError(t(result ? JOIN_ERROR[result.error] : 'team.errorTryAgain'))
  }

  return (
    <AuthCard title={t('team.joinTitle', { team: invite.brandName })} subtitle={<Invited invite={invite} />}>
      <form onSubmit={(e) => void join(e)} className="space-y-4">
        {!viewer.hasName && <Field label={t('team.yourName')} name="name" autoComplete="name" maxLength={80} autoFocus required />}
        <FormError message={error} />
        <Button type="submit" disabled={pending}>{t('team.accept')}</Button>
      </form>
      <p className="text-center text-sm text-zinc-500">{t('team.signedInAs', { email: viewer.email })}</p>
    </AuthCard>
  )
}

function WrongAccount({ invite, email }: { invite: InvitePreview; email: string }) {
  const { t } = useI18n()
  const router = useRouter()
  const [pending, setPending] = useState(false)

  async function signOut() {
    setPending(true)
    await authClient.signOut({ fetchOptions: { onSuccess: resetPostHogIdentity } })
    await router.invalidate()
  }

  return (
    <AuthCard title={t('team.wrongTitle')} subtitle={t('team.wrongBody', { invited: invite.email, email })}>
      <GlendyMark size={96} mood="curious" className="mx-auto" />
      <Button type="button" disabled={pending} onClick={() => void signOut()}>{t('team.switchAccount')}</Button>
    </AuthCard>
  )
}
