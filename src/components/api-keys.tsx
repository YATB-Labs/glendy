// The API keys section of the MCP page: the user's keys and, for an owner or admin, the team's, making one (its secret shows once), and revoking one.
import { Link, useRouter } from '@tanstack/react-router'
import { useServerFn } from '@tanstack/react-start'
import { useId, useState, type FormEvent } from 'react'
import { useI18n } from '#/i18n/react'
import type { PlainKey } from '#/i18n/translate'
import { API_SCOPES, MAX_API_KEYS, MAX_KEY_NAME, type ApiScope } from '#/lib/api-keys'
import { endApiKey, makeApiKey } from '#/server/api/functions'
import type { ApiKeyView } from '#/server/api/keys'
import { GlendyMark } from './glendy-mark'
import { Dialog } from './sheet'
import { Button, buttonClass, CHECKBOX, CopyButton, Field, FormError } from './ui'

export const SCOPE = {
  read: ['api.scopeRead', 'api.scopeReadDetail'],
  write: ['api.scopeWrite', 'api.scopeWriteDetail'],
  publish: ['api.scopePublish', 'api.scopePublishDetail'],
  manage: ['api.scopeManage', 'api.scopeManageDetail'],
} as const satisfies Record<ApiScope, readonly [PlainKey, PlainKey]>

type Team = { brandId: string; name: string }

export function ApiKeys({ keys, team }: { keys: ApiKeyView[]; team: Team | null }) {
  const { t } = useI18n()
  const [making, setMaking] = useState(false)
  const [revoking, setRevoking] = useState<ApiKeyView | null>(null)
  return (
    <section id="api-keys" aria-labelledby="api-keys-heading" className="mt-10 scroll-mt-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="api-keys-heading" className="text-base font-semibold">{t('api.keysTitle')}</h2>
        <div className="flex gap-1">
          <Link to="/docs/api" className={buttonClass('quiet', 'sm')}>{t('api.keysDocs')}</Link>
          {team && <Button type="button" size="sm" className="w-auto!" onClick={() => setMaking(true)}>{t('api.create')}</Button>}
        </div>
      </div>
      {keys.length === 0 ? (
        <div className="mt-3 flex items-center gap-3.5 rounded-[20px] border-2 border-dashed border-zinc-200 p-4">
          <GlendyMark size={44} />
          <p className="text-sm font-semibold">{t('api.keysNone')}</p>
        </div>
      ) : (
        <ul className="mt-2 divide-y divide-zinc-100">
          {keys.map((key) => <KeyRow key={key.keyId} apiKey={key} onRevoke={() => setRevoking(key)} />)}
        </ul>
      )}
      {making && team && <CreateDialog team={team} onClose={() => setMaking(false)} />}
      {revoking && <RevokeDialog apiKey={revoking} onClose={() => setRevoking(null)} />}
    </section>
  )
}

function KeyRow({ apiKey, onRevoke }: { apiKey: ApiKeyView; onRevoke: () => void }) {
  const { t, list, locale } = useI18n()
  const day = new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
  return (
    <li data-testid="api-key-row" className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 text-sm">
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium text-zinc-900">
          <bdi>{apiKey.name}</bdi> <code dir="ltr" className="ms-1 text-xs font-normal text-zinc-500">{`${apiKey.prefix}…`}</code>
        </p>
        <p className="text-xs text-zinc-500">
          <bdi>{apiKey.brandName}</bdi> · {list(apiKey.scopes.map((scope) => t(SCOPE[scope][0])))} · {apiKey.you ? t('api.created', { date: day.format(apiKey.createdAt) }) : t('api.createdBy', { name: apiKey.madeBy, date: day.format(apiKey.createdAt) })} ·{' '}
          {apiKey.lastUsedAt ? t('api.lastUsed', { date: day.format(apiKey.lastUsedAt) }) : t('api.neverUsed')}
        </p>
      </div>
      <Button type="button" variant="dangerSoft" size="sm" className="w-auto!" aria-label={t('api.revokeNamed', { name: apiKey.name })} onClick={onRevoke}>
        {t('api.revoke')}
      </Button>
    </li>
  )
}

function CreateDialog({ team, onClose }: { team: Team; onClose: () => void }) {
  const { t } = useI18n()
  const router = useRouter()
  const make = useServerFn(makeApiKey)
  const title = useId()
  const [name, setName] = useState('')
  const [scopes, setScopes] = useState<ApiScope[]>(['read'])
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [secret, setSecret] = useState<string | null>(null)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    const made = await make({ data: { brandId: team.brandId, name, scopes } }).catch(() => null)
    setSaving(false)
    if (!made?.ok) return setError(made?.error === 'too_many_keys' ? t('api.tooMany', { max: MAX_API_KEYS }) : t('api.failed'))
    setSecret(made.secret)
    await router.invalidate()
  }

  if (secret) {
    return (
      <Dialog labelledBy={title} onClose={onClose}>
        <div className="space-y-4">
          <h2 id={title} className="pe-10 text-lg font-semibold">{t('api.madeTitle')}</h2>
          <div className="flex items-center gap-2 rounded-2xl bg-zinc-50 p-3 ring-1 ring-zinc-900/5">
            {/* ph-no-capture keeps it out of PostHog. */}
            <code data-testid="api-key-secret" dir="ltr" className="ph-no-capture min-w-0 flex-1 text-sm break-all">{secret}</code>
            <CopyButton text={secret} label={t('api.copyKey')} />
          </div>
          <p className="text-sm text-zinc-600">{t('api.madeOnce')}</p>
          <Button type="button" onClick={onClose}>{t('common.done')}</Button>
        </div>
      </Dialog>
    )
  }
  return (
    <Dialog labelledBy={title} onClose={onClose}>
      <form onSubmit={(e) => void submit(e)} className="space-y-4">
        <div className="pe-10">
          <h2 id={title} className="text-lg font-semibold">{t('api.create')}</h2>
          <p className="text-sm text-zinc-500"><bdi>{team.name}</bdi></p>
        </div>
        <Field label={t('api.keyName')} value={name} onChange={(e) => setName(e.target.value)} maxLength={MAX_KEY_NAME} autoComplete="off" autoFocus required />
        <fieldset className="space-y-2">
          <legend className="mb-1.5 text-sm font-medium text-zinc-700">{t('api.keyScopes')}</legend>
          {API_SCOPES.map((scope) => (
            <label key={scope} className="flex cursor-pointer items-center gap-3 rounded-2xl border border-zinc-200 px-4 py-3 transition-colors has-checked:border-brand-500 has-checked:bg-brand-50">
              <input type="checkbox" className={CHECKBOX} checked={scopes.includes(scope)} onChange={(e) => setScopes(e.target.checked ? [...scopes, scope] : scopes.filter((one) => one !== scope))} />
              <span>
                <span className="block text-sm font-medium">{t(SCOPE[scope][0])}</span>
                <span className="block text-xs text-zinc-500">{t(SCOPE[scope][1])}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <FormError message={error} />
        <Button type="submit" disabled={saving || !name.trim() || !scopes.length}>{t('api.create')}</Button>
      </form>
    </Dialog>
  )
}

function RevokeDialog({ apiKey, onClose }: { apiKey: ApiKeyView; onClose: () => void }) {
  const { t } = useI18n()
  const router = useRouter()
  const end = useServerFn(endApiKey)
  const title = useId()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function revoke() {
    setSaving(true)
    setError(null)
    try {
      await end({ data: { keyId: apiKey.keyId } })
      await router.invalidate()
      onClose()
    } catch {
      setError(t('api.failed'))
      setSaving(false)
    }
  }

  return (
    <Dialog labelledBy={title} onClose={onClose}>
      <div className="space-y-4">
        <h2 id={title} className="pe-10 text-lg font-semibold wrap-anywhere">{t('api.revokeTitle', { name: apiKey.name })}</h2>
        <p className="text-sm text-zinc-600">{t('api.revokeBody')}</p>
        <FormError message={error} />
        <Button type="button" variant="danger" disabled={saving} onClick={() => void revoke()}>{t('api.revoke')}</Button>
      </div>
    </Dialog>
  )
}
