// The Share window of a video: who can open its link, by email or with the link alone, and what the link gives them.
import { Link } from '@tanstack/react-router'
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { Dialog } from '#/components/sheet'
import { readEmails } from '#/components/team/invites'
import { useDay } from '#/components/team/members'
import { Icon, TeamMark } from '#/components/team/parts'
import { Button, buttonClass, Field, FormError, Picker, SwitchField, TEXTAREA } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
import type { NotificationType } from '#/lib/notifications'
import { linkOff, SHARE_ROLES, type ShareAccess, type ShareRole } from '#/lib/video-share'
import { fetchNotificationSettings, setNotificationEmailFn } from '#/server/notifications/functions'
import { addVideoPeopleFn, declineVideoAccessFn, removeVideoPersonFn, replaceVideoLinkFn, setVideoPersonRoleFn, updateVideoSharingFn, videoSharingFn } from '#/server/videos/functions'
import type { VideoSharing } from '#/server/videos/share'

type Video = { id: string; title: string }
type Settings = Omit<Parameters<typeof updateVideoSharingFn>[0]['data'], 'videoId'>
type Added = Awaited<ReturnType<typeof addVideoPeopleFn>>
/** Which emails about the video the person at the screen gets. */
type Emails = { type: NotificationType; enabled: boolean; saving?: boolean }[]

/** What the window shows, as it is now. Null: it didn't load. */
export async function loadSharing(videoId: string) {
  const [shared, settings] = await Promise.all([videoSharingFn({ data: { videoId } }).catch(() => null), fetchNotificationSettings({ data: { videoId } }).catch(() => null)])
  return shared?.ok && settings?.ok ? { sharing: shared.sharing, emails: settings.emails as Emails } : null
}

/** What the page around the window shows of the sharing. */
const pageOf = ({ access, requests }: VideoSharing) => ({ shared: access !== 'team', requestCount: requests.length })

/**
 * `shared` and `requestCount`, how many ask for access, are what the page around the window shows, and `onRefresh` reads them again. Without a version to share (`ready`), the button
 * is there only for them. `opened` starts with the window open.
 */
export function ShareVideo({ video, ready, shared, requestCount, opened, onRefresh, onClose }: { video: Video; ready: boolean; shared: boolean; requestCount: number; opened?: Awaited<ReturnType<typeof loadSharing>>; onRefresh: () => Promise<void>; onClose: () => void }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(opened !== undefined)
  const [sharing, setSharing] = useState<VideoSharing | null>(opened?.sharing ?? null)
  const [emails, setEmails] = useState<Emails>(opened?.emails ?? [])
  const [emailFailed, setEmailFailed] = useState(false)
  /** The email changes on their way, and which load is the latest: a window opened again must not show what was there before them. */
  const saves = useRef<Promise<unknown>>(Promise.resolve())
  const latest = useRef(0)
  const [failed, setFailed] = useState(opened === null)
  const count = open && sharing ? sharing.requests.length : requestCount

  /** The page reads them again when the window knows better, or changes them: another answer may still be on its way to it. */
  function show(now: VideoSharing) {
    setSharing(now)
    const is = pageOf(now)
    const was = [{ shared, requestCount }, ...(sharing ? [pageOf(sharing)] : [])]
    if (was.some((seen) => seen.shared !== is.shared || seen.requestCount !== is.requestCount)) void onRefresh()
  }

  /** What it is now: someone else in the team may have changed it since it was last open. */
  async function load() {
    setOpen(true)
    setSharing(null)
    setFailed(false)
    setEmailFailed(false)
    const mine = ++latest.current
    await saves.current
    const now = await loadSharing(video.id)
    if (mine !== latest.current) return
    if (!now) return setFailed(true)
    setEmails(now.emails)
    show(now.sharing)
  }

  /** Here, because the window may show its link settings, or be closed, before it is saved. */
  async function changeEmail(type: NotificationType, enabled: boolean) {
    // It isn't disabled meanwhile, because that takes the keyboard's focus from it.
    if (emails.some((one) => one.type === type && one.saving)) return
    const put = (enabled: boolean, saving: boolean) => setEmails((now) => now.map((one) => (one.type === type ? { type, enabled, saving } : one)))
    put(enabled, true)
    setEmailFailed(false)
    const save = setNotificationEmailFn({ data: { videoId: video.id, type, enabled } }).catch(() => null)
    saves.current = Promise.all([saves.current, save])
    const result = await save
    put(result?.ok ? enabled : !enabled, false)
    if (!result?.ok) setEmailFailed(true)
  }

  if (!ready && !open && requestCount === 0) return null

  return (
    <>
      <button type="button" aria-label={count > 0 ? t('videos.shareWaiting', { count }) : undefined} onClick={() => void load()} className={buttonClass('primary', 'sm')}>
        {t('videos.share')}
        {count > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-white px-1.5 text-xs font-semibold text-brand-700">{count}</span>}
      </button>
      {open && (
        <ShareDialog
          title={video.title}
          sharing={sharing}
          emailMe={<EmailMe emails={emails} failed={emailFailed} onChange={(type, enabled) => void changeEmail(type, enabled)} />}
          failed={failed}
          onLoad={load}
          onChange={show}
          onClose={() => {
            setOpen(false)
            onClose()
          }}
        />
      )}
    </>
  )
}

function ShareDialog({ title, sharing, emailMe, failed, onLoad, onChange, onClose }: { title: string; sharing: VideoSharing | null; emailMe: ReactNode; failed: boolean; onLoad: () => Promise<void>; onChange: (sharing: VideoSharing) => void; onClose: () => void }) {
  const { t } = useI18n()
  const heading = useId()
  const [settings, setSettings] = useState<'open' | 'closed' | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  return (
    <Dialog labelledBy={heading} onClose={onClose}>
      <h2 id={heading} className="pe-10 text-lg font-semibold tracking-tight wrap-anywhere">
        {settings === 'open' ? t('videos.shareSettings') : t('videos.shareTitle', { title })}
      </h2>
      <p role="status" className={notice ? 'mt-3 text-sm wrap-anywhere text-zinc-700' : 'sr-only'}>{notice}</p>
      <div className="mt-5 min-h-72">
        {failed && (
          <div className="space-y-4">
            <FormError message={t('videos.shareLoadFailed')} />
            <button type="button" onClick={() => void onLoad()} className={buttonClass('secondary')}>{t('videos.shareTryAgain')}</button>
          </div>
        )}
        {sharing && settings === 'open' && (
          <LinkSettings
            sharing={sharing}
            onChange={onChange}
            onBack={(words) => {
              setNotice(words)
              setSettings('closed')
            }}
          />
        )}
        {sharing && settings !== 'open' && (
          <Access
            sharing={sharing}
            emailMe={emailMe}
            onChange={onChange}
            onNotice={setNotice}
            fromSettings={settings === 'closed'}
            onSettings={() => {
              setNotice(null)
              setSettings('open')
            }}
          />
        )}
      </div>
    </Dialog>
  )
}

/** Saves settings, and shows what they are now. `onConflict` is told, in words, that someone else had changed them. */
function useSettings({ videoId, changedAt }: VideoSharing, onChange: (sharing: VideoSharing) => void, onConflict?: (words: string) => void) {
  const { t } = useI18n()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // The date field saves again before the last answer is on screen.
  const seen = useRef(changedAt)
  async function run(change: () => Promise<{ ok: true; sharing: VideoSharing } | { ok: false }>) {
    setSaving(true)
    setError(null)
    const result = await change().catch(() => null)
    setSaving(false)
    if (result?.ok) {
      seen.current = result.sharing.changedAt
      onChange(result.sharing)
    } else setError(t('videos.saveFailed'))
    return result?.ok ?? false
  }
  /** For the sharing on screen. When someone else changed it, this saves nothing and shows how it is now. */
  async function save(settings: Settings) {
    let changed = false
    const done = await run(async () => {
      const result = await updateVideoSharingFn({ data: { videoId, unchangedSince: seen.current.toISOString(), ...settings } })
      changed = !result.ok && result.error === 'changed'
      return changed ? videoSharingFn({ data: { videoId } }) : result
    })
    if (done && changed) (onConflict ?? setError)(t('videos.shareChanged'))
    return done && !changed
  }
  return { run, save, saving, error, setError }
}

const ACCESS_ICON = {
  team: <Icon className="size-4"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8" /><circle cx="9" cy="7" r="4" /></Icon>,
  invited: <Icon className="size-4"><rect x="4" y="11" width="16" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></Icon>,
  link: <Icon className="size-4"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3a14 14 0 0 1 0 18 14 14 0 0 1 0-18" /></Icon>,
}
const ACCESS = {
  team: ['videos.shareTeamOnly', 'videos.shareTeamOnlyDetail'],
  invited: ['videos.shareInvitedOnly', 'videos.shareInvitedOnlyDetail'],
  link: ['videos.shareAnyone', 'videos.shareAnyoneDetail'],
} as const satisfies Record<ShareAccess, readonly [PlainKey, PlainKey]>

const ROLE = { view: 'videos.shareCanView', comment: 'videos.shareCanComment' } as const satisfies Record<ShareRole, PlainKey>

function RolePicker({ label, role, disabled, onChange }: { label: string; role: ShareRole; disabled: boolean; onChange: (role: ShareRole) => void }) {
  const { t } = useI18n()
  return <Picker label={label} hideLabel compact value={role} options={SHARE_ROLES.map((value) => ({ value, label: t(ROLE[value]) }))} onChange={(value) => onChange(value as ShareRole)} disabled={disabled} />
}

function Access({
  sharing,
  emailMe,
  onChange,
  onNotice,
  fromSettings,
  onSettings,
}: {
  sharing: VideoSharing
  emailMe: ReactNode
  onChange: (sharing: VideoSharing) => void
  onNotice: (words: string | null) => void
  fromSettings: boolean
  onSettings: () => void
}) {
  const { t, rich, locale } = useI18n()
  const day = useDay()
  const { videoId, access, linkRole, team, people, requests, url } = sharing
  const { run, save, saving, error, setError } = useSettings(sharing, onChange)
  const [text, setText] = useState('')
  const [message, setMessage] = useState('')
  const [role, setRole] = useState<ShareRole>('comment')
  // Who else would get back in, while the creator decides.
  const [others, setOthers] = useState<string[] | null>(null)
  const [allowing, setAllowing] = useState<{ email: string; others: string[] } | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const note = useRef<HTMLTextAreaElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const off = linkOff(sharing)
  const inviting = !off && text.trim() !== ''
  const names = (emails: string[]) => new Intl.ListFormat(locale).format(emails)

  const change = (settings: Settings) => {
    onNotice(null)
    return save(settings)
  }

  /** Says what became of each address. */
  function tell(emails: string[], { sharing: now, alreadyOnTeam, notEmailed }: Extract<Added, { ok: true }>) {
    const before = new Map(people.map((person) => [person.email, person.emailedAt?.getTime()]))
    const sent = now.people.filter((person) => emails.includes(person.email) && person.emailedAt && person.emailedAt.getTime() !== before.get(person.email)).map((person) => person.email)
    const failed = notEmailed.flatMap((one) => (one.error === 'send_failed' ? [one.email] : []))
    const limited = notEmailed.flatMap((one) => (one.error === 'rate_limited' ? [one.email] : []))
    const rest = emails.filter((email) => ![...sent, ...failed, ...limited, ...alreadyOnTeam].includes(email))
    // Someone else may have closed the video or removed them while the emails went out.
    const known = rest.filter((email) => now.access !== 'team' && !linkOff(now) && now.people.some((person) => person.email === email) && !notEmailed.some((one) => one.email === email))
    const interrupted = rest.filter((email) => !known.includes(email))
    onNotice(
      [
        sent.length > 0 && t('videos.shareSent', { names: names(sent) }),
        alreadyOnTeam.length > 0 && t('videos.shareOnTeam', { count: alreadyOnTeam.length, names: names(alreadyOnTeam) }),
        known.length > 0 && t('videos.shareHasAccess', { count: known.length, names: names(known) }),
      ]
        .filter(Boolean)
        .join(' ') || null,
    )
    setError(
      [
        failed.length > 0 && t('videos.shareSendFailed', { names: names(failed) }),
        interrupted.length > 0 && t('videos.shareInterrupted', { names: names(interrupted) }),
        limited.length > 0 && t('videos.shareLimit', { names: names(limited) }),
      ]
        .filter(Boolean)
        .join(' ') || null,
    )
  }

  /** Adds or emails them, and says what came of it. Null when it didn't work and the window says why. */
  async function add(emails: string[], how: { role?: ShareRole; message?: string; alsoLetIn?: string[]; onlyEmail?: boolean }) {
    onNotice(null)
    let added: Added | undefined
    await run(async () => (added = await addVideoPeopleFn({ data: { videoId, emails, ...how } })))
    if (added?.ok) tell(emails, added)
    // Closed or turned off since this window opened: show that too. What was typed waits until it is on again.
    else if (added && added.error !== 'not_found' && !(await run(() => videoSharingFn({ data: { videoId } })))) return null
    return added ?? null
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    const { emails, problem } = readEmails(t, text)
    if (problem) return setError(problem)
    const added = await add(emails, { role, message, alsoLetIn: others ?? undefined })
    if (added?.ok === false && added.error === 'team_only') setOthers(added.people.map((person) => person.email))
    if (!added?.ok) return
    // Who still needs the email stays in the form, with the message.
    const left = added.notEmailed.filter((one) => one.error !== 'rate_limited').map((one) => one.email)
    setText(left.join(', '))
    if (left.length === 0) {
      setMessage('')
      setRole('comment')
    }
    setOthers(null)
  }

  async function allow(email: string) {
    const added = await add([email], { role: 'comment', alsoLetIn: allowing?.email === email ? allowing.others : undefined })
    setAllowing(added?.ok === false && added.error === 'team_only' ? { email, others: added.people.map((person) => person.email) } : null)
    if (added?.ok) list.current?.focus()
  }

  async function decline(email: string) {
    onNotice(null)
    let words = t('videos.shareDeclined', { email })
    const done = await run(async () => {
      const result = await declineVideoAccessFn({ data: { videoId, email } })
      // Someone else let them in, or opened the video again for the people invited before.
      if (!result.ok && result.error === 'not_waiting') words = t('videos.shareChanged')
      else if (result.ok && result.sharing.access !== 'team' && !linkOff(result.sharing) && result.sharing.people.some((person) => person.email === email)) words = t('videos.shareHasAccess', { count: 1, names: email })
      return result.ok || result.error === 'not_found' ? result : videoSharingFn({ data: { videoId } })
    })
    if (!done) return
    onNotice(words)
    list.current?.focus()
  }

  async function changeRole(email: string, role: ShareRole) {
    onNotice(null)
    await run(async () => {
      const result = await setVideoPersonRoleFn({ data: { videoId, email, role } })
      // Someone else removed them: show that.
      return result.ok || result.error === 'not_found' ? result : videoSharingFn({ data: { videoId } })
    })
  }

  async function copy() {
    const done = await navigator.clipboard.writeText(url).then(() => true, () => false)
    setCopied(done ? url : null)
    setError(done ? null : t('videos.shareCopyFailed', { url }))
  }

  return (
    <div className="space-y-6">
      {off ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl bg-zinc-100 px-4 py-3">
          <p className="text-sm text-zinc-700">{t('videos.shareIsOff')}</p>
          <button type="button" disabled={saving} onClick={() => void change({ offAt: null })} className={buttonClass('primary', 'sm')}>{t('videos.shareTurnOn')}</button>
        </div>
      ) : (
        <form onSubmit={(e) => void submit(e)} noValidate className="space-y-4">
          <Field
            label={t('videos.shareEmails')}
            type="text"
            inputMode="email"
            autoComplete="off"
            placeholder={t('team.emailsHint')}
            value={text}
            readOnly={saving}
            onChange={(e) => {
              setText(e.target.value)
              setOthers(null)
              setError(null)
            }}
            // An email can't be taken back, so Enter goes on to the message instead of sending.
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return
              e.preventDefault()
              note.current?.focus()
            }}
          />
          {inviting && (
            <>
              <RolePicker label={t('videos.shareRoleOfInvited')} role={role} disabled={saving} onChange={setRole} />
              <label className="block text-sm">
                <span className="mb-1.5 block font-medium text-zinc-700">{t('videos.shareMessage')}</span>
                <textarea ref={note} dir="auto" rows={3} maxLength={500} value={message} readOnly={saving} onChange={(e) => setMessage(e.target.value)} className={TEXTAREA} />
              </label>
              <p className="text-xs text-zinc-500">
                {rich('videos.shareOnlyThis', { team: (words) => <Link to="/team" className="font-medium text-brand-700 underline">{words}</Link> })}
              </p>
              {others && <p role="alert" className="rounded-2xl bg-brand-50 px-4 py-3 text-sm wrap-anywhere text-zinc-900">{t('videos.shareLetsIn', { names: names(others) })}</p>}
              <FormError message={error} />
              <div className="flex flex-wrap gap-2">
                <button type="submit" disabled={saving} className={buttonClass()}>{t(saving ? 'videos.shareSending' : others ? 'videos.shareLetAllIn' : 'videos.shareSend')}</button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    setText('')
                    setMessage('')
                    setRole('comment')
                    setOthers(null)
                    setError(null)
                  }}
                  className={buttonClass('secondary')}
                >
                  {t('common.cancel')}
                </button>
              </div>
            </>
          )}
        </form>
      )}
      {!inviting && (
        <>
          {requests.length > 0 && (
            <ul className="space-y-3">
              {requests.map(({ email, name, message: note }) => {
                const back = access === 'team' && !off && allowing?.email === email ? allowing.others : null
                return (
                  <li key={email} className="space-y-3 rounded-3xl bg-brand-50 p-4 text-sm">
                    <div className="flex gap-3">
                      <span aria-hidden className="grid size-9 flex-none place-items-center rounded-full bg-white font-semibold text-brand-700">{[...name][0]?.toUpperCase()}</span>
                      <div className="min-w-0 flex-1 wrap-anywhere">
                        <p className="font-medium">{t('videos.shareAsks', { name })}</p>
                        <p className="text-zinc-600"><bdi>{email}</bdi></p>
                        {note && <p dir="auto" className="mt-1 max-h-32 overflow-y-auto whitespace-pre-wrap text-zinc-700">{note}</p>}
                      </div>
                    </div>
                    {back && <p role="alert" className="wrap-anywhere text-zinc-700">{t('videos.shareLetsIn', { names: names(back) })}</p>}
                    {!back && access === 'team' && !off && <p className="wrap-anywhere text-zinc-700">{t('videos.shareAsksOpens', { name })}</p>}
                    <div className="flex flex-wrap gap-2">
                      {/* Not while the link would lead nowhere. */}
                      <button type="button" disabled={saving || off} aria-label={back ? undefined : t('videos.shareAllowPerson', { email })} onClick={() => void allow(email)} className={buttonClass('primary', 'sm')}>{t(back ? 'videos.shareLetAllIn' : 'videos.shareAllow')}</button>
                      <button type="button" disabled={saving} aria-label={t('videos.shareDeclinePerson', { email })} onClick={() => void decline(email)} className={buttonClass('secondary', 'sm')}>{t('videos.shareDecline')}</button>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
          <section>
            <h3 className="text-sm font-semibold">{t('videos.sharePeople')}</h3>
            <ul ref={list} tabIndex={-1} className="mt-2 outline-none">
              <li className="flex min-h-14 items-center gap-3 text-sm">
                <TeamMark name={team.name} className="size-9 rounded-xl text-sm" />
                <span className="min-w-0 flex-1">
                  <bdi className="block font-medium wrap-anywhere">{team.name}</bdi>
                  <span className="block text-zinc-500">{t('videos.shareTeamSize', { count: team.memberCount })}</span>
                </span>
                <span className="text-zinc-500">{t('videos.shareFullAccess')}</span>
              </li>
              {people.map(({ email, role, emailedAt }) => (
                <li key={email} className="flex min-h-14 flex-wrap items-center gap-x-3 py-1 text-sm">
                  <span className="grid size-9 flex-none place-items-center rounded-full bg-zinc-100 text-zinc-600">
                    <Icon className="size-4"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></Icon>
                  </span>
                  <span className="min-w-32 flex-1">
                    <bdi className="block font-medium wrap-anywhere">{email}</bdi>
                    <span className="block text-zinc-500">{access === 'team' ? t('videos.shareClosedToThem') : emailedAt ? t('videos.shareInvited', { day: day(emailedAt) }) : t('videos.shareNotEmailed')}</span>
                  </span>
                  <span className="flex max-w-full flex-none flex-wrap items-center">
                    <RolePicker label={t('videos.shareRoleOf', { email })} role={role} disabled={saving} onChange={(value) => void changeRole(email, value)} />
                    {/* Not while they couldn't open it. */}
                    {!emailedAt && !off && access !== 'team' && (
                      <button type="button" disabled={saving} aria-label={t('videos.shareEmailLinkTo', { email })} onClick={() => void add([email], { onlyEmail: true })} className={buttonClass('quiet', 'sm')}>{t('videos.shareEmailLink')}</button>
                    )}
                    <button
                      type="button"
                      disabled={saving}
                      aria-label={t('videos.shareRemovePerson', { email })}
                      onClick={async () => {
                        onNotice(null)
                        if (!(await run(() => removeVideoPersonFn({ data: { videoId, email } })))) return
                        onNotice(t('videos.shareRemoved', { email }))
                        list.current?.focus()
                      }}
                      className={buttonClass('quietDanger', 'sm')}
                    >
                      {t('videos.shareRemove')}
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          </section>
          <div className="space-y-2">
            <Picker
              label={t('videos.shareLink')}
              value={access}
              options={(['team', 'invited', 'link'] as const).map((value) => ({ value, label: t(ACCESS[value][0]), detail: t(ACCESS[value][1]), icon: ACCESS_ICON[value] }))}
              onChange={(value) => void change({ access: value as ShareAccess })}
              disabled={saving}
            />
            {access === 'link' && <RolePicker label={t('videos.shareRoleOfLink')} role={linkRole} disabled={saving} onChange={(value) => void change({ linkRole: value })} />}
          </div>
          <FormError message={error} />
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={saving} onClick={() => void copy()} className={buttonClass()}>{t(copied === url ? 'common.copied' : 'videos.shareCopy')}</button>
            <button type="button" autoFocus={fromSettings} disabled={saving} onClick={onSettings} className={buttonClass('secondary')}>{t('videos.shareSettings')}</button>
          </div>
          {emailMe}
        </>
      )}
    </div>
  )
}

const EMAIL_ABOUT = { video_guest_comment: 'videos.shareEmailComments', video_access_request: 'videos.shareEmailRequests' } as const satisfies Record<NotificationType, PlainKey>

/** Everyone chooses their own emails, video by video. */
function EmailMe({ emails, failed, onChange }: { emails: Emails; failed: boolean; onChange: (type: NotificationType, enabled: boolean) => void }) {
  const { t } = useI18n()
  const heading = useId()
  return (
    <section aria-labelledby={heading} className="space-y-4 border-t border-zinc-100 pt-5">
      <h3 id={heading} className="text-sm font-semibold">{t('videos.shareEmailMe')}</h3>
      {emails.map(({ type, enabled }) => (
        <SwitchField key={type} label={t(EMAIL_ABOUT[type])} checked={enabled} onChange={(on) => onChange(type, on)} />
      ))}
      <FormError message={failed ? t('videos.saveFailed') : null} />
    </section>
  )
}

const DAY_MS = 86_400_000
/** The reader's own day, as a date field writes it. Swedish dates are ISO dates. */
const dayOf = (date: Date) => date.toLocaleDateString('sv-SE')

function LinkSettings({ sharing, onChange, onBack }: { sharing: VideoSharing; onChange: (sharing: VideoSharing) => void; onBack: (words: string | null) => void }) {
  const { t } = useI18n()
  const { videoId, offAt, allowDownload, showEarlierVersions } = sharing
  // Back to who can open the link, which these settings don't show.
  const { run, save, saving, error } = useSettings(sharing, onChange, onBack)
  const [replacing, setReplacing] = useState(false)
  // A date still being typed.
  const [typed, setTyped] = useState<string | null>(null)
  const next = useRef<string | null>(null)
  const [picking, setPicking] = useState(false)
  const off = linkOff(sharing)
  const lastDay = offAt && !off ? dayOf(offAt) : null
  /** On until the end of that day, where the creator is. */
  const until = (day: string) => save({ offAt: new Date(`${day}T23:59:59`).toISOString() })
  /** A day typed on a keyboard is valid after its first digit too, so one save follows the other, and the last one counts. */
  async function pick(day: string) {
    const busy = next.current !== null
    next.current = day
    if (busy) return
    setPicking(true)
    let saved
    do saved = next.current
    while ((await until(saved)) && next.current !== saved)
    next.current = null
    setPicking(false)
    setTyped((now) => (now === saved ? null : now))
  }

  if (replacing) {
    return (
      <div className="space-y-4">
        <h3 className="font-semibold">{t('videos.shareReplaceTitle')}</h3>
        <p className="text-sm text-zinc-700">{t('videos.shareReplaceBody')}</p>
        <FormError message={error} />
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="danger" className="w-auto!" disabled={saving} onClick={async () => (await run(() => replaceVideoLinkFn({ data: { videoId } }))) && onBack(t('videos.shareReplaced'))}>{t('videos.shareReplace')}</Button>
          <button type="button" autoFocus disabled={saving} onClick={() => setReplacing(false)} className={buttonClass('secondary')}>{t('common.cancel')}</button>
        </div>
      </div>
    )
  }
  return (
    <div className="space-y-5">
      {!off && <SwitchField label={t('videos.shareTurnOffLater')} checked={lastDay !== null} disabled={saving} onChange={(on) => void (on ? until(dayOf(new Date(Date.now() + 14 * DAY_MS))) : save({ offAt: null }))} />}
      {lastDay && (
        <Field
          label={t('videos.shareLastDay')}
          type="date"
          min={dayOf(new Date())}
          max="9999-12-31"
          value={typed ?? lastDay}
          // Another setting is being saved.
          disabled={saving && !picking}
          onChange={(e) => {
            const day = e.target.value
            setTyped(day)
            // Also a year with five digits, which a date field takes.
            if (day.length !== 10 || day < dayOf(new Date())) return
            void pick(day)
          }}
          onBlur={() => setTyped(null)}
        />
      )}
      <SwitchField label={t('videos.shareDownload')} checked={allowDownload} disabled={saving} onChange={(on) => void save({ allowDownload: on })} />
      <SwitchField label={t('videos.shareEarlier')} checked={showEarlierVersions} disabled={saving} onChange={(on) => void save({ showEarlierVersions: on })} />
      <FormError message={error} />
      <div className="flex flex-wrap gap-2 border-t border-zinc-100 pt-5">
        <button type="button" autoFocus disabled={saving} onClick={() => onBack(null)} className={buttonClass('primary')}>{t('videos.shareBack')}</button>
        <button type="button" disabled={saving} onClick={() => setReplacing(true)} className={buttonClass('secondary')}>{t('videos.shareReplace')}</button>
        {off ? (
          <button type="button" disabled={saving} onClick={() => void save({ offAt: null })} className={buttonClass('secondary')}>{t('videos.shareTurnOn')}</button>
        ) : (
          <button type="button" disabled={saving} onClick={() => void save({ offAt: 'now' })} className={buttonClass('dangerSoft')}>{t('videos.shareTurnOff')}</button>
        )}
      </div>
    </div>
  )
}
