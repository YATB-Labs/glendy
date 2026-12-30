import { useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useId, useState, type FormEvent } from 'react'
import { Dialog } from '#/components/sheet'
import { Button, Field, FormError } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
import { BRAND_NAME_MAX } from '#/lib/team'
import { renameTeam } from '#/server/team/functions'

type RenameError = Extract<Awaited<ReturnType<typeof renameTeam>>, { ok: false }>['error']
const ERROR = {
  forbidden: 'team.errorForbidden',
  not_found: 'team.errorChanged',
} as const satisfies Record<Exclude<RenameError, 'name_taken'>, PlainKey>

export function RenameDialog({ team, onClose }: { team: { id: string; name: string }; onClose: () => void }) {
  const { t } = useI18n()
  const router = useRouter()
  const rename = useServerFn(renameTeam)
  const [name, setName] = useState(team.name)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const title = useId()

  async function submit(e: FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    const result = await rename({ data: { brandId: team.id, name } }).catch(() => null)
    if (result?.ok) {
      await router.invalidate()
      return onClose()
    }
    if (!result) setError(t('team.errorTryAgain'))
    else setError(result.error === 'name_taken' ? t('team.errorNameTaken', { name: name.trim() }) : t(ERROR[result.error]))
    setSaving(false)
  }

  return (
    <Dialog labelledBy={title} onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="space-y-4">
        <h2 id={title} className="pe-10 text-lg font-semibold">{t('team.rename')}</h2>
        <Field
          // React drops `autoFocus`, and the dialog would focus its × instead.
          ref={(input) => void input?.setAttribute('autofocus', '')}
          label={t('team.name')}
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={BRAND_NAME_MAX}
          dir="auto"
          required
        />
        <FormError message={error} />
        <Button type="submit" disabled={saving || !name.trim()}>{t('team.save')}</Button>
      </form>
    </Dialog>
  )
}
