// The calendar's filters: account chips over the calendar (one Connect chip when there are none), and the list's
// pickers for accounts, status and source. Both write the URL through `onChange`.
import { useI18n } from '#/i18n/react'
import type { CalendarSearch } from '#/lib/calendar'
import { POST_SOURCES, POST_STATUSES } from '#/lib/publish'
import type { AccountList } from '#/server/social/accounts'
import { PlatformBadge } from '../platform-badge'
import { PLATFORM_LABEL } from '../publish'
import { Picker } from '../ui'
import { POST_STATUS, SOURCE_LABEL } from './views'

type Account = AccountList['accounts'][number]
type Filters = Pick<CalendarSearch, 'accounts' | 'statuses' | 'sources'>

const CHIP =
  'inline-flex h-9 flex-none cursor-pointer items-center gap-2.5 rounded-full border text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-brand-500'
const OFF = 'border-zinc-200 bg-white text-zinc-700 hover:border-zinc-300 hover:bg-zinc-50 hover:text-zinc-900'
const ON = 'border-transparent bg-brand-50 text-brand-700'
const nameOf = (a: Account) => (a.handle ? `@${a.handle}` : (a.displayName ?? PLATFORM_LABEL[a.platform]))
const toggle = <T,>(list: readonly T[] | undefined, value: T) => {
  const next = list?.includes(value) ? list.filter((v) => v !== value) : [...(list ?? []), value]
  return next.length ? next : undefined
}

function Avatar({ account }: { account: Account }) {
  return (
    <span className="relative inline-flex size-6 flex-none" aria-hidden>
      {account.avatarUrl ? <img src={account.avatarUrl} alt="" referrerPolicy="no-referrer" className="size-6 rounded-full bg-zinc-100 object-cover" /> : <span className="size-6 rounded-full bg-brand-100" />}
      <PlatformBadge platform={account.platform} />
    </span>
  )
}

/** Over the calendar: All, a chip per account, and the status colors. */
export function AccountChips({ accounts, picked, onChange, onConnect }: { accounts: Account[]; picked: string[] | undefined; onChange: (f: Filters) => void; onConnect: () => void }) {
  const { t } = useI18n()
  if (!accounts.length) {
    return (
      <div className="mt-5 flex border-b border-zinc-100 pb-4">
        <button type="button" onClick={onConnect} className={`${CHIP} border-dashed border-brand-500 px-4 text-brand-700 hover:bg-brand-50`}>
          {t('publishing.filterConnect')}
        </button>
      </div>
    )
  }
  return (
    <div className="mt-5 flex items-center gap-2 border-b border-zinc-100 pb-4">
      <div role="group" aria-label={t('publishing.filterByAccount')} className="flex min-w-0 flex-1 flex-wrap gap-2">
        <button type="button" aria-pressed={!picked} onClick={() => onChange({ accounts: undefined })} className={`${CHIP} px-4 ${picked ? OFF : ON}`}>
          {t('publishing.filterAllCount', { count: accounts.length })}
        </button>
        {accounts.map((a) => (
          <button key={a.accountId} type="button" aria-pressed={!!picked?.includes(a.accountId)} onClick={() => onChange({ accounts: toggle(picked, a.accountId) })} className={`${CHIP} px-3 ${picked?.includes(a.accountId) ? ON : OFF}`}>
            <Avatar account={a} />
            <span className="max-w-48 truncate"><bdi>{nameOf(a)}</bdi></span>
          </button>
        ))}
      </div>
      <span className="hidden flex-none items-center gap-3 text-xs text-zinc-600 lg:flex">
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2 rounded-full border border-dashed border-brand-600" />
          {t('publishing.calendarPlanned')}
        </span>
        {(['scheduled', 'published', 'posting', 'failed'] as const).map((s) => (
          <span key={s} className="inline-flex items-center gap-1.5">
            <span className={`size-2 rounded-full ${POST_STATUS[s].dot}`} />
            {t(POST_STATUS[s].label)}
          </span>
        ))}
      </span>
    </div>
  )
}

/** Over the list: a picker each for accounts, status and source, and Clear. */
export function ListFilters({ accounts, filters, onChange }: { accounts: Account[]; filters: Filters; onChange: (f: Filters) => void }) {
  const { t } = useI18n()
  const any = !!(filters.accounts || filters.statuses || filters.sources)
  return (
    <div className="mt-5 flex items-center gap-2 border-b border-zinc-100 pb-4">
      <div className="flex min-w-0 flex-1 flex-wrap gap-2">
        <Picker
          compact
          hideLabel
          label={t('publishing.filterAccounts')}
          placeholder={t('publishing.filterAllAccounts')}
          value={filters.accounts ?? []}
          options={accounts.map((a) => ({ value: a.accountId, label: nameOf(a), icon: <Avatar account={a} /> }))}
          onChange={(v) => onChange({ accounts: toggle(filters.accounts, v) })}
        />
        <Picker
          compact
          hideLabel
          label={t('publishing.filterStatus')}
          placeholder={t('publishing.filterAllStatuses')}
          value={filters.statuses ?? []}
          options={POST_STATUSES.map((s) => ({ value: s, label: t(POST_STATUS[s].label), icon: <span className={`size-2 rounded-full ${POST_STATUS[s].dot}`} /> }))}
          onChange={(v) => onChange({ statuses: toggle(filters.statuses, v as (typeof POST_STATUSES)[number]) })}
        />
        <Picker
          compact
          hideLabel
          label={t('publishing.filterSource')}
          placeholder={t('publishing.filterAllSources')}
          value={filters.sources ?? []}
          options={POST_SOURCES.map((s) => ({ value: s, label: t(SOURCE_LABEL[s]) }))}
          onChange={(v) => onChange({ sources: toggle(filters.sources, v as (typeof POST_SOURCES)[number]) })}
        />
      </div>
      {any && (
        <button type="button" onClick={() => onChange({ accounts: undefined, statuses: undefined, sources: undefined })} className="h-9 flex-none cursor-pointer rounded-full px-3 text-sm font-medium text-brand-700 hover:bg-brand-50">
          {t('publishing.filterClear')}
        </button>
      )}
    </div>
  )
}
