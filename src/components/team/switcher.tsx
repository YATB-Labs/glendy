import { useServerFn } from '@tanstack/react-start'
import { useState } from 'react'
import { Button, FormError, RAIL_LABEL } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { canManage, type Role } from '#/lib/team'
import type { MyInvite } from '#/server/team/invites'
import { joinTeam, switchTeam, turnDownInvite } from '#/server/team/functions'
import { DeleteDialog } from './delete'
import { Icon, Menu, MENU_ITEM, ROLE, TeamMark } from './parts'
import { RenameDialog } from './rename'

export type SwitcherTeam = { id: string; name: string; role: Role; active: boolean }

/** The section's own page, since what is open can belong to the team before. A reload, so that nothing of that team stays. */
const openSection = () => window.location.assign(`/${window.location.pathname.split('/')[1]}`)

/** The team the app shows, at the top of the sidebar. Its menu holds the user's other teams, the invites waiting for them, the rename for owners and admins, and the delete for owners. */
export function TeamSwitcher({ teams, invites: waiting, billing }: { teams: SwitcherTeam[]; invites: MyInvite[]; billing: boolean }) {
  const { t } = useI18n()
  const pick = useServerFn(switchTeam)
  const join = useServerFn(joinTeam)
  const decline = useServerFn(turnDownInvite)
  const [pending, setPending] = useState(false)
  const [failed, setFailed] = useState(false)
  const [declined, setDeclined] = useState<string[]>([])
  const [renaming, setRenaming] = useState<SwitcherTeam | null>(null)
  const [deleting, setDeleting] = useState<SwitcherTeam | null>(null)
  const active = teams.find((team) => team.active)
  const invites = waiting.filter((invite) => !declined.includes(invite.inviteId))
  if (!active) return null

  /** Runs a change. On success the page may be leaving, so `pending` stays on when `then` navigates. */
  async function run(change: Promise<boolean>, then?: () => void) {
    setPending(true)
    setFailed(false)
    const done = await change.catch(() => false)
    if (done && then) return then()
    setPending(false)
    setFailed(!done)
  }

  return (
    <div className="ms-3 min-w-0 md:ms-0 md:pb-3">
      <Menu
        label={t(invites.length ? 'team.switchWithInvites' : 'team.switch', { team: active.name })}
        className="start-0 w-72 max-md:-start-24"
        buttonClassName="group/item relative flex h-11 max-w-44 cursor-pointer items-center gap-2 rounded-2xl border border-zinc-200 ps-1.5 pe-2.5 hover:bg-zinc-50 focus-visible:outline-2 focus-visible:outline-brand-500 md:h-12 md:w-full md:max-w-none rail:size-10 rail:justify-center rail:border-0 rail:p-0"
        trigger={
          <>
            <span className="relative">
              <TeamMark name={active.name} className="size-7 rounded-lg text-xs md:size-8 md:text-sm" />
              {invites.length > 0 && <span aria-hidden className="absolute -end-1 -top-1 size-3 rounded-full border-2 border-white bg-brand-600" />}
            </span>
            <span className={`min-w-0 flex-1 truncate text-start text-sm font-medium rail:max-w-60 rail:group-aria-expanded/item:hidden ${RAIL_LABEL}`}><bdi>{active.name}</bdi></span>
            <Icon className="size-4 text-zinc-400 rail:hidden"><path d="m8 9 4-4 4 4M8 15l4 4 4-4" /></Icon>
          </>
        }
      >
        {(close) => (
          <div className="max-h-[70dvh] overflow-y-auto">
            {teams.map((team) => (
              <button
                key={team.id}
                type="button"
                role="menuitemradio"
                aria-checked={team.active}
                disabled={pending}
                className={MENU_ITEM}
                onClick={() => (team.active ? close() : void run(pick({ data: { brandId: team.id } }).then((result) => result.ok), openSection))}
              >
                <TeamMark name={team.name} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium"><bdi>{team.name}</bdi></span>
                  <span className="block text-xs text-zinc-500">{t(ROLE[team.role])}</span>
                </span>
                {team.active && <Icon className="size-4 text-brand-600"><path d="m5 13 4 4L19 7" /></Icon>}
              </button>
            ))}
            {invites.length > 0 && (
              <div role="group" aria-label={t('team.waiting')} className="mt-1 border-t border-zinc-100 pt-1">
                <p aria-hidden className="px-3 pt-2 pb-1 text-xs font-medium text-zinc-500">{t('team.waiting')}</p>
                {invites.map((invite) => (
                  <div key={invite.inviteId} className="flex items-center gap-2.5 px-3 py-2">
                    <TeamMark name={invite.brandName} />
                    <span className="min-w-0 flex-1 text-sm">
                      <span className="block truncate font-medium"><bdi>{invite.brandName}</bdi></span>
                      <span className="mt-1.5 flex gap-2">
                        <Button role="menuitem" type="button" size="sm" className="w-auto!" disabled={pending} onClick={() => void run(join({ data: { inviteId: invite.inviteId } }).then((result) => result.ok), () => window.location.assign('/accounts'))}>
                          {t('team.join')}
                        </Button>
                        <Button role="menuitem" type="button" size="sm" variant="secondary" className="w-auto!" disabled={pending} onClick={() => void run(decline({ data: { inviteId: invite.inviteId } }).then((result) => result.ok && (setDeclined([...declined, invite.inviteId]), true)))}>
                          {t('team.decline')}
                        </Button>
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            )}
            <FormError message={failed ? t('team.errorTryAgain') : null} />
            {canManage(active.role) && (
              <div className="mt-1 border-t border-zinc-100 pt-1">
                <button
                  type="button"
                  role="menuitem"
                  disabled={pending}
                  className={MENU_ITEM}
                  onClick={() => {
                    close()
                    setRenaming(active)
                  }}
                >
                  <span className="grid w-8 flex-none place-items-center text-zinc-500">
                    <Icon className="size-4"><path d="M4 20h4L19 9l-4-4L4 16zM13.5 6.5l4 4" /></Icon>
                  </span>
                  {t('team.rename')}
                </button>
                {active.role === 'owner' && (
                  <button
                    type="button"
                    role="menuitem"
                    disabled={pending}
                    className={`${MENU_ITEM} text-red-700!`}
                    onClick={() => {
                      close()
                      setDeleting(active)
                    }}
                  >
                    <span className="grid w-8 flex-none place-items-center">
                      <Icon className="size-4"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></Icon>
                    </span>
                    {t('team.delete')}
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </Menu>
      {renaming && <RenameDialog team={renaming} onClose={() => setRenaming(null)} />}
      {deleting && <DeleteDialog team={deleting} billing={billing} onClose={() => setDeleting(null)} onDeleted={openSection} />}
    </div>
  )
}
