import { useServerFn } from '@tanstack/react-start'
import { useId, useState } from 'react'
import { Dialog } from '#/components/sheet'
import { Button, FormError, Picker } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
import { grantable, mayManage, ROLES, type Role } from '#/lib/team'
import { setMemberRole, takeOutMember, transferTeam } from '#/server/team/functions'
import type { MemberView } from '#/server/team/members'
import { Icon, Menu, MENU_ITEM, ROLE } from './parts'

export const ROLE_DETAIL = { owner: 'team.ownerDetail', admin: 'team.adminDetail', member: 'team.memberDetail' } as const satisfies Record<Role, PlainKey>
const AFTER = { owner: 'team.stayOwner', admin: 'team.becomeAdmin', member: 'team.becomeMember' } as const satisfies Record<Role, PlainKey>

type ChangeError = Extract<Awaited<ReturnType<typeof setMemberRole | typeof transferTeam>>, { ok: false }>['error']
const ERROR = {
  last_owner: 'team.lastOwner',
  forbidden: 'team.errorForbidden',
  changed: 'team.errorChanged',
  member_not_found: 'team.errorChanged',
  not_found: 'team.errorChanged',
  // The page offers no transfer to yourself.
  same_user: 'team.errorTryAgain',
} as const satisfies Record<ChangeError, PlainKey>
const errorKey = (error: ChangeError | undefined): PlainKey => (error ? ERROR[error] : 'team.errorTryAgain')

/** A change that waits for a yes. */
type Pending = { kind: 'owner' | 'remove' | 'leave' | 'stepDown'; who: MemberView; role: Role }

export const CELL = 'px-5 py-3 align-middle'
export const HEAD = 'px-5 py-3 text-start text-xs font-medium text-zinc-500'
/** A table's row, which is a block of the card on phones. */
export const ROW = 'border-t border-zinc-100 first:border-t-0 max-sm:grid max-sm:grid-cols-[1fr_auto] max-sm:items-center max-sm:gap-x-2 max-sm:px-4 max-sm:py-3 max-sm:*:p-0'

export function useDay() {
  const { locale } = useI18n()
  const day = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
  return (date: Date) => day.format(date)
}

/** `onChanged` gets the words that say what happened, once it is saved. `paidSeats`: the team pays for each person in it. */
export function Members({ brandId, teamName, mine, members, paidSeats, onChanged }: { brandId: string; teamName: string; mine: Role; members: MemberView[]; paidSeats: boolean; onChanged: (words: string) => Promise<void> }) {
  const { t } = useI18n()
  const day = useDay()
  const saveRole = useServerFn(setMemberRole)
  const [asking, setAsking] = useState<Pending | null>(null)
  const [saving, setSaving] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const owners = members.filter((m) => m.role === 'owner').length

  async function pick(who: MemberView, role: Role) {
    setError(null)
    if (role === 'owner') return setAsking({ kind: 'owner', who, role })
    if (who.you) return setAsking({ kind: 'stepDown', who, role })
    setSaving(who.userId)
    const result = await saveRole({ data: { brandId, userId: who.userId, role } }).catch(() => null)
    if (result?.ok) await onChanged(t('team.noticeRole', { name: who.name, role: t(ROLE[role]) }))
    else setError(t(errorKey(result?.error)))
    setSaving(null)
  }

  return (
    <>
      <table className="w-full text-sm max-sm:block">
        <thead className="max-sm:hidden">
          <tr>
            <th className={HEAD}>{t('team.person')}</th>
            <th className={HEAD}>{t('team.role')}</th>
            <th className={HEAD}>{t('team.joined')}</th>
            <th className={HEAD}><span className="sr-only">{t('team.actions')}</span></th>
          </tr>
        </thead>
        <tbody className="max-sm:block sm:border-t sm:border-zinc-100">
          {members.map((who) => {
            const mayChange = mayManage(mine, who.role)
            const lastOwner = who.role === 'owner' && owners === 1
            const label = t(ROLE[who.role])
            return (
              <tr key={who.userId} className={ROW} data-testid="member-row">
                <td className={CELL}>
                  <div className="flex items-center gap-3">
                    <span aria-hidden className="grid size-9 flex-none place-items-center rounded-full bg-brand-100 text-sm font-semibold text-brand-700">{[...who.name][0]?.toUpperCase()}</span>
                    <div className="min-w-0">
                      <p className="flex items-center gap-2 font-medium">
                        <bdi className="break-words">{who.name}</bdi>
                        {who.you && <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-xs font-medium text-zinc-600">{t('team.you')}</span>}
                      </p>
                      <p className="break-all text-zinc-500"><bdi>{who.email}</bdi></p>
                    </div>
                  </div>
                </td>
                <td className={`${CELL} max-sm:order-3 max-sm:col-span-2 max-sm:mt-2 max-sm:ps-12!`}>
                  {mayChange ? (
                    <Picker
                      label={t('team.roleOf', { name: who.name })}
                      hideLabel
                      compact
                      value={who.role}
                      disabled={saving !== null}
                      options={grantable(mine).map((role) => ({ value: role, label: t(ROLE[role]), detail: lastOwner && role !== 'owner' ? t('team.lastOwner') : t(ROLE_DETAIL[role]), disabled: lastOwner && role !== 'owner' }))}
                      onChange={(role) => role !== who.role && void pick(who, role as Role)}
                    />
                  ) : (
                    <span className="text-zinc-700">{label}</span>
                  )}
                </td>
                <td className={`${CELL} text-zinc-500 max-sm:hidden`}>{day(who.joinedAt)}</td>
                <td className={`${CELL} text-end`}>
                  {(who.you || mayChange) && (
                    <Menu
                      label={t('team.moreFor', { name: who.name })}
                      className="end-0 w-60"
                      buttonClassName="grid size-11 cursor-pointer place-items-center rounded-full text-zinc-500 hover:bg-zinc-100 focus-visible:outline-2 focus-visible:outline-brand-500 sm:size-9"
                      trigger={<Icon className="size-5 stroke-3!"><path d="M5 12h.01M12 12h.01M19 12h.01" /></Icon>}
                    >
                      {(close) => (
                        <button
                          type="button"
                          role="menuitem"
                          disabled={lastOwner}
                          className={`${MENU_ITEM} text-red-700!`}
                          onClick={() => {
                            close()
                            setError(null)
                            setAsking({ kind: who.you ? 'leave' : 'remove', who, role: who.role })
                          }}
                        >
                          <span>
                            {t(who.you ? 'team.leave' : 'team.remove')}
                            {lastOwner && <span className="block text-xs text-zinc-500">{t('team.lastOwner')}</span>}
                          </span>
                        </button>
                      )}
                    </Menu>
                  )}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {error && <div className="p-4 pt-0"><FormError message={error} /></div>}
      {asking && <ConfirmChange brandId={brandId} teamName={teamName} pending={asking} paidSeats={paidSeats} onClose={() => setAsking(null)} onChanged={onChanged} />}
    </>
  )
}

function ConfirmChange({ brandId, teamName, pending, paidSeats, onClose, onChanged }: { brandId: string; teamName: string; pending: Pending; paidSeats: boolean; onClose: () => void; onChanged: (words: string) => Promise<void> }) {
  const { t } = useI18n()
  const saveRole = useServerFn(setMemberRole)
  const remove = useServerFn(takeOutMember)
  const transfer = useServerFn(transferTeam)
  const [after, setAfter] = useState<Role>('owner')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const title = useId()
  const { kind, who, role } = pending
  const { name } = who
  const copy = {
    owner: { title: t('team.transferTitle', { name }), body: t('team.transferBody'), button: t('team.makeOwner') },
    remove: { title: t('team.removeTitle', { name }), body: t('team.removeBody', { team: teamName }), button: t('team.remove') },
    stepDown: { title: t('team.stepDownTitle'), body: t(who.role === 'owner' ? 'team.stepDownBody' : 'team.stepDownAdminBody'), button: t('team.stepDown') },
    leave: { title: t('team.leaveTitle', { team: teamName }), body: t('team.leaveBody'), button: t('team.leave') },
  }[kind]

  async function change() {
    if (kind === 'remove' || kind === 'leave') return remove({ data: { brandId, userId: who.userId } })
    if (kind === 'owner' && after !== 'owner') return transfer({ data: { brandId, userId: who.userId, yourRole: after } })
    return saveRole({ data: { brandId, userId: who.userId, role } })
  }

  async function confirm() {
    setSaving(true)
    setError(null)
    const result = await change().catch(() => null)
    if (!result?.ok) {
      setSaving(false)
      return setError(t(errorKey(result?.error)))
    }
    // What the app shows next is another team, or making one.
    if (kind === 'leave') return window.location.assign('/accounts')
    await onChanged(
      kind === 'remove'
        ? t('team.noticeRemoved', { name })
        : kind === 'owner'
          ? t('team.noticeTransferred', { name, role: t(ROLE[after]) })
          : t('team.noticeMyRole', { role: t(ROLE[role]) }),
    )
    onClose()
  }

  return (
    <Dialog labelledBy={title} onClose={onClose}>
      <h2 id={title} className="pe-10 text-lg font-semibold">{copy.title}</h2>
      <p className="mt-1 text-sm text-zinc-600">{copy.body}</p>
      {paidSeats && (kind === 'remove' || kind === 'leave') && <p className="mt-2 text-sm text-zinc-600">{t('team.seatCredit')}</p>}
      {kind === 'owner' && (
        <fieldset className="mt-5">
          <legend className="mb-1 text-sm font-medium text-zinc-700">{t('team.yourRole')}</legend>
          {ROLES.map((role) => (
            <label key={role} className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
              <input type="radio" name="after" className="size-4 accent-brand-600" checked={after === role} onChange={() => setAfter(role)} />
              {t(AFTER[role])}
            </label>
          ))}
        </fieldset>
      )}
      <div className="mt-6 space-y-3">
        <FormError message={error} />
        <Button type="button" variant={kind === 'owner' ? 'primary' : 'danger'} disabled={saving} onClick={() => void confirm()}>{copy.button}</Button>
      </div>
    </Dialog>
  )
}
