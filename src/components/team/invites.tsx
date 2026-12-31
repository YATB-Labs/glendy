import { useServerFn } from '@tanstack/react-start'
import { useId, useState, type FormEvent } from 'react'
import { z } from 'zod'
import { Dialog } from '#/components/sheet'
import { Button, Field, FormError } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { I18n } from '#/i18n/translate'
import { grantable, MAX_INVITE_EMAILS, mayManage, type Role } from '#/lib/team'
import type { SeatPlan } from '#/server/billing/seats'
import { sendInviteAgain, sendInvites, withdrawInvite } from '#/server/team/functions'
import type { InviteResult, InviteView } from '#/server/team/invites'
import { Bill } from './bill'
import { CELL, HEAD, ROLE_DETAIL, ROW, useDay } from './members'
import { ROLE } from './parts'

const DAY_MS = 86_400_000

export function Invites({ invites, mine, now, onChanged }: { invites: InviteView[]; mine: Role; now: number; onChanged: (words: string) => Promise<void> }) {
  const { t } = useI18n()
  const day = useDay()
  const resend = useServerFn(sendInviteAgain)
  const withdraw = useServerFn(withdrawInvite)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function change(invite: InviteView, kind: 'resend' | 'withdraw') {
    setSaving(true)
    setError(null)
    const result = await (kind === 'resend' ? resend : withdraw)({ data: { inviteId: invite.inviteId } }).catch(() => null)
    if (result?.ok) await onChanged(t(kind === 'resend' ? 'team.noticeResent' : 'team.noticeRevoked', { name: invite.email }))
    else {
      const code = result?.error
      setError(t(code === 'rate_limited' ? 'team.errorRateLimited' : code === 'not_pending' || code === 'not_found' ? 'team.errorAnswered' : code === 'forbidden' ? 'team.errorForbidden' : 'team.errorTryAgain'))
    }
    setSaving(false)
  }

  if (!invites.length) return <p className="p-10 text-center text-sm text-zinc-500">{t('team.noInvites')}</p>
  return (
    <>
      <table className="w-full text-sm max-sm:block">
        <thead className="max-sm:hidden">
          <tr>
            {(['auth.email', 'team.role', 'team.invitedBy', 'team.sent'] as const).map((key) => <th key={key} className={HEAD}>{t(key)}</th>)}
            <th className={HEAD}><span className="sr-only">{t('team.actions')}</span></th>
          </tr>
        </thead>
        <tbody className="max-sm:block sm:border-t sm:border-zinc-100">
          {invites.map((invite) => (
            <tr key={invite.inviteId} data-testid="invite-row" className={ROW.replace('grid-cols-[1fr_auto]', 'grid-cols-1')}>
              <td className={CELL}>
                <p className="font-medium break-all"><bdi>{invite.email}</bdi></p>
                <p className={invite.expired ? 'text-red-700' : 'text-zinc-500'}>
                  <span className="sm:hidden">{t(ROLE[invite.role])}{' · '}</span>
                  {invite.expired ? t('team.expired') : t('team.expiresIn', { count: Math.ceil((invite.expiresAt.getTime() - now) / DAY_MS) })}
                </p>
              </td>
              <td className={`${CELL} max-sm:hidden`}>{t(ROLE[invite.role])}</td>
              <td className={`${CELL} text-zinc-500 max-sm:hidden`}><bdi>{invite.invitedBy}</bdi></td>
              <td className={`${CELL} whitespace-nowrap text-zinc-500 max-sm:hidden`}>{day(invite.sentAt)}</td>
              <td className={`${CELL} text-end whitespace-nowrap max-sm:-ms-4 max-sm:text-start`}>
                {mayManage(mine, invite.role) && (
                  <>
                    <Button type="button" variant="quiet" size="sm" disabled={saving} aria-label={t('team.resendTo', { email: invite.email })} className="w-auto!" onClick={() => void change(invite, 'resend')}>{t('team.resend')}</Button>
                    <Button type="button" variant="quietDanger" size="sm" disabled={saving} aria-label={t('team.revokeFor', { email: invite.email })} className="w-auto!" onClick={() => void change(invite, 'withdraw')}>{t('team.revoke')}</Button>
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {error && <div className="p-4 pt-0"><FormError message={error} /></div>}
    </>
  )
}

const validEmail = z.email()

/** The addresses someone typed or pasted, or what is wrong with them. */
export function readEmails(t: I18n['t'], text: string): { emails: string[]; problem: string | null } {
  const emails = [...new Set(text.toLowerCase().split(/[\s,;]+/).filter(Boolean))]
  const bad = emails.find((email) => !validEmail.safeParse(email).success)
  if (bad) return { emails, problem: t('team.emailInvalid', { email: bad }) }
  return { emails, problem: emails.length > MAX_INVITE_EMAILS ? t('team.tooMany', { max: MAX_INVITE_EMAILS }) : null }
}

function failure(t: I18n['t'], result: Extract<InviteResult, { ok: false }>) {
  const { email } = result
  if (result.error === 'already_member') return t('team.alreadyMember', { email })
  if (result.error === 'send_failed') return t('team.errorSend', { email })
  return t(result.error === 'rate_limited' ? 'team.errorRateLimited' : 'team.errorForbidden')
}

export function InviteDialog({ brandId, mine, seatPlan, onClose, onChanged }: { brandId: string; mine: Role; seatPlan: SeatPlan | null; onClose: () => void; onChanged: (words: string | null) => Promise<void> }) {
  const { t, list } = useI18n()
  const send = useServerFn(sendInvites)
  const [text, setText] = useState('')
  const [role, setRole] = useState<Role>('member')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const title = useId()
  const typed = readEmails(t, text).emails.filter((email) => validEmail.safeParse(email).success)

  async function submit(e: FormEvent) {
    e.preventDefault()
    const { emails, problem } = readEmails(t, text)
    if (problem) return setError(problem)
    if (!emails.length) return
    setSaving(true)
    setError(null)
    const result = await send({ data: { brandId, emails, role } }).catch(() => null)
    if (!result?.ok) {
      setSaving(false)
      return setError(t(result?.error === 'forbidden' ? 'team.errorForbidden' : 'team.errorTryAgain'))
    }
    const sent = result.results.flatMap((one) => (one.ok ? [one.email] : []))
    const failed = result.results.flatMap((one) => (one.ok ? [] : [one]))
    await onChanged(sent.length ? t('team.noticeInvited', { names: list(sent) }) : null)
    if (!failed.length) return onClose()
    // Only what still needs them stays in the form.
    setText(failed.map((one) => one.email).join(', '))
    setError([...new Set(failed.map((one) => failure(t, one)))].join(' '))
    setSaving(false)
  }

  return (
    <Dialog labelledBy={title} onClose={onClose} wide={Boolean(seatPlan)}>
      <form onSubmit={(e) => void submit(e)} className={`grid gap-4 ${seatPlan ? 'sm:grid-cols-[1fr_19rem] sm:grid-rows-[auto_1fr] sm:gap-x-8' : ''}`} noValidate>
        <div className="min-w-0 space-y-4">
          <h2 id={title} className="pe-10 text-lg font-semibold">{t('team.invitePeople')}</h2>
          <Field label={t('team.emails')} type="text" inputMode="email" autoComplete="off" placeholder={t('team.emailsHint')} value={text} onChange={(e) => setText(e.target.value)} autoFocus required />
          <fieldset className="space-y-2">
            <legend className="mb-1.5 text-sm font-medium text-zinc-700">{t('team.role')}</legend>
            {grantable(mine).map((one) => (
              <label key={one} className="flex cursor-pointer items-center gap-3 rounded-2xl border border-zinc-200 px-4 py-3 transition-colors has-checked:border-brand-500 has-checked:bg-brand-50 has-focus-visible:ring-4 has-focus-visible:ring-brand-100">
                <input type="radio" name="role" className="size-4 accent-brand-600" checked={role === one} onChange={() => setRole(one)} />
                <span>
                  <span className="block text-sm font-medium">{t(ROLE[one])}</span>
                  <span className="block text-xs text-zinc-500">{t(ROLE_DETAIL[one])}</span>
                </span>
              </label>
            ))}
          </fieldset>
        </div>
        {seatPlan && <Bill plan={seatPlan} emails={typed} />}
        <div className="space-y-4">
          <FormError message={error} />
          <Button type="submit" disabled={saving || !text.trim()}>{t('team.sendInvites', { count: typed.length || 1 })}</Button>
        </div>
      </form>
    </Dialog>
  )
}
