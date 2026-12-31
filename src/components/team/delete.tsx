import { useServerFn } from '@tanstack/react-start'
import { useId, useState, type FormEvent } from 'react'
import { Dialog } from '#/components/sheet'
import { Button, buttonClass, Field, FormError } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
import { isTeamName } from '#/lib/team'
import { deleteTeam } from '#/server/team/functions'

type DeleteError = Extract<Awaited<ReturnType<typeof deleteTeam>>, { ok: false }>['error']
const ERROR = {
  forbidden: 'team.errorForbidden',
  not_found: 'team.errorChanged',
  // The button waits for the name on the page, so someone renamed the team since.
  name_mismatch: 'team.errorChanged',
  active_subscription: 'team.errorPlanActive',
  plan_unknown: 'team.errorPlanUnknown',
} as const satisfies Record<DeleteError, PlainKey>

/** Asks for the team's name before it deletes the team. `onDeleted` leaves the page, which belongs to that team. */
export function DeleteDialog({ team, billing, onClose, onDeleted }: { team: { id: string; name: string }; billing: boolean; onClose: () => void; onDeleted: () => void }) {
  const { t } = useI18n()
  const remove = useServerFn(deleteTeam)
  const [name, setName] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState<DeleteError | 'failed' | null>(null)
  const title = useId()

  async function submit(e: FormEvent) {
    e.preventDefault()
    setDeleting(true)
    setError(null)
    const result = await remove({ data: { brandId: team.id, confirmName: name } }).catch(() => null)
    if (result?.ok) return onDeleted()
    setError(result ? result.error : 'failed')
    setDeleting(false)
  }

  return (
    <Dialog labelledBy={title} onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="space-y-4">
        <h2 id={title} className="pe-10 text-lg font-semibold break-words">{t('team.deleteTitle', { team: team.name })}</h2>
        <p className="text-sm text-zinc-600">
          {t('team.deleteBody')} {billing && t('team.deleteWallet')}
        </p>
        <Field
          // React drops `autoFocus`, and the dialog would focus its × instead.
          ref={(input) => void input?.setAttribute('autofocus', '')}
          label={t('team.deleteConfirm', { team: team.name })}
          value={name}
          onChange={(e) => setName(e.target.value)}
          autoComplete="off"
          dir="auto"
        />
        <FormError message={error && t(error === 'failed' ? 'team.errorTryAgain' : ERROR[error])} />
        {error === 'active_subscription' && <a href="/billing" className={buttonClass('secondary')}>{t('team.openBilling')}</a>}
        <Button type="submit" variant="danger" disabled={deleting || !isTeamName(name, team.name)}>{t('team.delete')}</Button>
      </form>
    </Dialog>
  )
}
