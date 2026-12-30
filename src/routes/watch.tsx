// The page behind a video's link, for people outside the team (docs/design/video-sharing.md). Outside _guest and _app,
// because it takes signed-in and signed-out visitors. src/server.ts keeps its address, which holds the secret, private.
import { Link, createFileRoute, useRouter } from '@tanstack/react-router'
import { useRef, useState, type FormEvent, type ReactNode } from 'react'
import { z } from 'zod'
import { CodeForm, GoogleButton, SendCodeForm, SwitchAccount } from '#/components/auth-forms'
import { GuestComments, useGuestPost } from '#/components/guest-comments'
import { GlendyMark } from '#/components/glendy-mark'
import { AuthCard, Button, buttonClass, Field, FormError, GlendyLogo, Picker, TEXTAREA } from '#/components/ui'
import { useShowMoment } from '#/components/video-comments'
import { VideoPlayer } from '#/components/video-player'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
import { authClient, authErrorMessage } from '#/lib/auth-client'
import { FEATURE_FLAGS } from '#/lib/feature-flags'
import { throughLink, watchPath } from '#/lib/video-share'
import { videoFilePath, videoPosterPath } from '#/lib/videos'
import { askForVideoAccessFn, fetchSharedVideo, updateVideoSharingFn } from '#/server/videos/functions'
import type { Outsider, SharedVideo } from '#/server/videos/share'

export const Route = createFileRoute('/watch')({
  validateSearch: z.object({ link: z.string().max(100).catch(''), v: z.number().int().positive().optional().catch(undefined), t: z.number().int().nonnegative().optional().catch(undefined) }),
  loaderDeps: ({ search: { link } }) => ({ link }),
  loader: async ({ deps }) => ({ ...(await fetchSharedVideo({ data: deps })), now: Date.now() }),
  gcTime: 0,
  // Another version is in the data already.
  staleTime: Infinity,
  head: ({ loaderData, match: { context: { i18n: { t } } } }) => ({
    meta: [{ title: loaderData?.opened.ok ? loaderData.opened.video.title : t('videos.sharedHead') }, { name: 'robots', content: 'noindex, nofollow' }],
  }),
  component: WatchPage,
})

function WatchPage() {
  const { opened, email, now } = Route.useLoaderData()
  if (opened.ok) return <Watch video={opened.video} email={email} now={now} />
  return <main className="wrap-anywhere">{opened.error === 'no_access' ? <NoAccess email={email} you={opened.you} /> : opened.error === 'link_off' ? <LinkOff email={email} /> : <Closed title="videos.linkGoneTitle" />}</main>
}

const GUEST_PAGE = { team: 'videos.guestPageTeamOnly', invited: 'videos.guestPage', link: 'videos.guestPage' } as const
// Who it would open for, because the bar turns it back on.
const GUEST_PAGE_OFF = { team: 'videos.guestPageTeamOnly', invited: 'videos.guestPageOffInvited', link: 'videos.guestPageOffAnyone' } as const

function Watch({ video, email, now }: { video: SharedVideo; email: string | null; now: number }) {
  const { t } = useI18n()
  const { link, v, t: seconds } = Route.useSearch()
  const navigate = Route.useNavigate()
  const { title, brandName, team, role, you, drafts, allowDownload, comments } = video
  const [signingIn, setSigningIn] = useState(false)
  const guest = useGuestPost(email, Boolean(you?.name))
  const player = useRef<HTMLVideoElement>(null)
  const shown = drafts.find((draft) => draft.versionNumber === v) ?? drafts.at(0)
  const file = shown && throughLink(videoFilePath({ type: 'draft', fileId: shown.id }), link)
  // An email's link opens the player at a moment, unless that version isn't shown anymore.
  const from = seconds !== undefined && shown?.versionNumber === v ? `#t=${seconds}` : ''
  const goTo = (number: number) => number !== shown?.versionNumber && void navigate({ search: { link, v: number === drafts[0]?.versionNumber ? undefined : number }, replace: true, resetScroll: false })
  const show = useShowMoment(player, shown?.versionNumber, goTo)
  const marks = comments.flatMap(({ id, versionNumber, timeMs, resolvedAt, body }) => (versionNumber === shown?.versionNumber && timeMs !== null && !resolvedAt ? [{ id, timeMs, label: body }] : []))
  const beside = shown !== undefined && (comments.length > 0 || (role === 'comment' && !team))

  if (email && signingIn) setSigningIn(false)
  if (!email && signingIn) return <main className="wrap-anywhere"><SignIn title="auth.loginTitle" onBack={() => setSigningIn(false)} /></main>
  return (
    <>
      {team && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 bg-brand-50 px-4 py-2 text-sm text-brand-700">
          <p className="wrap-anywhere">{t((team.linkOff ? GUEST_PAGE_OFF : GUEST_PAGE)[team.access], { team: brandName })}</p>
          {team.videoId && (
            <div className="flex flex-wrap gap-2">
              {team.linkOff && team.access !== 'team' && <TurnOn videoId={team.videoId} changedAt={team.changedAt} />}
              <Link to="/videos/$videoId" params={{ videoId: team.videoId }} search={{ v: shown?.versionNumber }} className={buttonClass('primary', 'sm')}>{t('videos.openInApp')}</Link>
            </div>
          )}
        </div>
      )}
      <main className={`mx-auto w-full px-4 pt-5 pb-20 ${beside ? 'max-w-7xl' : 'max-w-5xl'}`}>
        <div className="flex items-center justify-between gap-4">
          <GlendyLogo />
          {email ? (
            <div className="flex min-w-0 items-center gap-3 text-sm text-zinc-700">
              <bdi className="truncate">{you?.name ?? email}</bdi>
              <span className="flex-none"><SwitchAccount small /></span>
            </div>
          ) : guest.waiting ? null : (
            <button type="button" onClick={() => setSigningIn(true)} className={buttonClass('secondary', 'sm')}>{t('auth.loginTitle')}</button>
          )}
        </div>
        <h1 dir="auto" className="mt-6 text-2xl font-semibold tracking-tight break-words">{title}</h1>
        <p className="mt-1 flex flex-wrap gap-x-4 text-sm text-zinc-600">
          <span className="wrap-anywhere">{t('videos.sharedBy', { name: brandName })}</span>
          {drafts.length === 1 && <span>{t('videos.versionLabel', { number: drafts[0].versionNumber })}</span>}
          {role === 'view' && <span>{t('videos.youCanView')}</span>}
        </p>
        {shown && (drafts.length > 1 || allowDownload) && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {drafts.length > 1 && (
              <Picker
                label={t('videos.versions')}
                hideLabel
                compact
                value={String(shown.versionNumber)}
                options={drafts.map(({ versionNumber }) => ({ value: String(versionNumber), label: t('videos.versionLabel', { number: versionNumber }) }))}
                onChange={(value) => goTo(Number(value))}
                disabled={guest.versionLocked}
              />
            )}
            {allowDownload && <a href={`${file}&download=1`} download className={buttonClass('secondary', 'sm')}>{t('videos.download')}</a>}
          </div>
        )}
        <div className={`mt-4 ${beside ? 'grid gap-x-6 gap-y-6 lg:grid-cols-[minmax(0,1fr)_22rem]' : ''}`}>
          {shown && file ? (
            <VideoPlayer
              key={shown.id}
              player={player}
              marks={marks}
              onMark={({ timeMs }) => show({ versionNumber: shown.versionNumber, timeMs })}
              src={file + from}
              poster={shown.hasPoster ? throughLink(videoPosterPath(shown.id), link) : undefined}
              label={t('videos.player', { title, number: shown.versionNumber })}
              durationMs={shown.durationMs}
              className="aspect-video rounded-3xl"
            />
          ) : (
            <p className="flex aspect-video items-center justify-center rounded-3xl bg-zinc-100 px-6 text-center text-sm text-zinc-600">{t('videos.noSharedVersion')}</p>
          )}
          {beside && <GuestComments link={link} video={video} email={email} guest={guest} shown={shown} player={player} now={now} onShow={show} />}
        </div>
      </main>
    </>
  )
}

function TurnOn({ videoId, changedAt }: { videoId: string; changedAt: Date }) {
  const { t } = useI18n()
  const router = useRouter()
  const [state, setState] = useState<'saving' | 'failed' | 'changed' | null>(null)

  async function turnOn() {
    setState('saving')
    const result = await updateVideoSharingFn({ data: { videoId, offAt: null, unchangedSince: changedAt.toISOString() } }).catch(() => null)
    if (!result?.ok && result?.error !== 'changed') return setState('failed')
    await router.invalidate()
    setState(result.ok ? null : 'changed')
  }

  return (
    <>
      <FormError message={state === 'failed' ? t('videos.saveFailed') : state === 'changed' ? t('videos.shareChanged') : null} />
      <button type="button" disabled={state === 'saving'} onClick={() => void turnOn()} className={buttonClass('inverse', 'sm')}>{t('videos.shareTurnOn')}</button>
    </>
  )
}

function Closed({ title, children }: { title: PlainKey; children?: ReactNode }) {
  const { t } = useI18n()
  return (
    <AuthCard title={t(title)} subtitle={t('videos.askForNewLink')}>
      <GlendyMark size={96} mood="curious" className="mx-auto" />
      {children}
    </AuthCard>
  )
}

/** The team still gets in, so someone who is in it can say so. */
function LinkOff({ email }: { email: string | null }) {
  const { t } = useI18n()
  const [signingIn, setSigningIn] = useState(false)
  if (!email && signingIn) return <SignIn title="auth.loginTitle" />
  return (
    <Closed title="videos.linkOffTitle">
      {email ? (
        <>
          <SwitchAccount />
          <p className="text-center text-sm text-zinc-500">{t('team.signedInAs', { email })}</p>
        </>
      ) : (
        <Button type="button" variant="secondary" onClick={() => setSigningIn(true)}>{t('auth.loginTitle')}</Button>
      )}
    </Closed>
  )
}

function NoAccess({ email, you }: { email: string | null; you: Outsider | null }) {
  const { t } = useI18n()
  if (!email || !you) return <SignIn title="videos.needAccessTitle" subtitle={t('videos.openOrAskBody')} />
  return (
    <>
      <p role="status" className="sr-only">{you.asked ? t('videos.askedTitle') : null}</p>
      {you.asked ? (
        <AuthCard title={t('videos.askedTitle')} subtitle={t('videos.askedBody', { email })}>
          <GlendyMark size={96} mood="happy" className="mx-auto" />
          <SwitchAccount variant="secondary" />
        </AuthCard>
      ) : (
        <Ask key={email} email={email} named={you.named} />
      )}
    </>
  )
}

function Ask({ email, named }: { email: string; named: boolean }) {
  const { t } = useI18n()
  const router = useRouter()
  const { link } = Route.useSearch()
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function ask(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const typed = new FormData(e.currentTarget)
    const words = (field: string) => String(typed.get(field) ?? '').trim() || undefined
    setSending(true)
    setError(null)
    const result = await askForVideoAccessFn({ data: { link, email, name: words('name'), message: words('message') } }).catch(() => null)
    // Sent, or the link or the account changed since this page opened: the page shows how it is now.
    if (result && (result.ok || (result.error !== 'too_many' && result.error !== 'name_needed'))) await router.invalidate()
    else setError(t(result?.error === 'too_many' ? 'videos.askTooMany' : 'videos.saveFailed'))
    setSending(false)
  }

  return (
    <AuthCard title={t('videos.askTitle')} subtitle={t('videos.notSharedWith', { email })}>
      <GlendyMark size={96} mood="curious" className="mx-auto" />
      <form onSubmit={(e) => void ask(e)} className="space-y-4">
        {!named && <Field label={t('team.yourName')} name="name" autoComplete="name" maxLength={80} pattern=".*\S.*" required />}
        <label className="block text-sm">
          <span className="mb-1.5 block font-medium text-zinc-700">{t('videos.shareMessage')}</span>
          <textarea name="message" dir="auto" rows={3} maxLength={500} className={TEXTAREA} />
        </label>
        <FormError message={error} />
        <Button type="submit" disabled={sending}>{t(sending ? 'videos.shareSending' : 'videos.askSend')}</Button>
      </form>
      <SwitchAccount variant="secondary" />
    </AuthCard>
  )
}

/** The code signs in, and makes the account if there is none. The page then asks again what the link shows. */
function SignIn({ title, subtitle, onBack }: { title: PlainKey; subtitle?: string; onBack?: () => void }) {
  const { t } = useI18n()
  const router = useRouter()
  const { link, v, t: seconds } = Route.useSearch()
  const [sentTo, setSentTo] = useState<string | null>(null)
  if (sentTo) {
    return (
      <AuthCard title={t('auth.checkEmailTitle')}>
        <CodeForm
          email={sentTo}
          submitLabel={t('common.continue')}
          onBack={() => setSentTo(null)}
          onSubmit={async (otp) => {
            const { error } = await authClient.signIn.emailOtp({ email: sentTo, otp })
            if (error) return authErrorMessage(t, error)
            await router.invalidate()
            return null
          }}
        />
      </AuthCard>
    )
  }
  return (
    <AuthCard title={t(title)} subtitle={subtitle}>
      <GoogleButton next={[watchPath(link), v && `v=${v}`, seconds && `t=${seconds}`].filter(Boolean).join('&')} />
      <SendCodeForm submitLabel={t('auth.emailCode')} onSent={setSentTo} />
      {!FEATURE_FLAGS.signUp && <p className="text-center text-sm text-zinc-500">{t('auth.signupsClosed')}</p>}
      {onBack && <Button type="button" variant="secondary" onClick={onBack}>{t('common.back')}</Button>}
    </AuthCard>
  )
}
