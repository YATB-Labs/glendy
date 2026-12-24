import { createFileRoute, Link, notFound } from '@tanstack/react-router'
import { useState, type MouseEvent, type SubmitEvent } from 'react'
import { AppPreview, GoalsFirst, UnlockList, type ConnectMockupProps } from '#/components/connect-mockups'
import type { ConnectReturn, ConnectionRow } from '#/components/connect-card'
import { GlendyLogo, buttonClass } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import type { ConnectFeature } from '#/lib/connect'
import type { Platform } from '#/server/social/types'

const VARIANTS = [
  { name: 'Unlock list', View: UnlockList },
  { name: 'App preview', View: AppPreview },
  { name: 'Goals first', View: GoalsFirst },
]

// Dev only: three mockups of /onboarding/connect to choose from. Connecting is faked, so no login or platform is needed.
// ?variant=1|2|3, ?replies=true for a viewer with the comment auto-reply flag, ?connected=true to start with an account.
export const Route = createFileRoute('/dev/onboarding-connect')({
  validateSearch: (search: Record<string, unknown>): { variant?: 1 | 2 | 3; replies?: boolean; connected?: boolean } => ({
    variant: search.variant === 2 || search.variant === 3 ? search.variant : 1,
    replies: search.replies === true || undefined,
    connected: search.connected === true || undefined,
  }),
  beforeLoad: () => {
    if (!import.meta.env.DEV) throw notFound()
  },
  component: ConnectMockups,
})

const BOTH: ConnectFeature[] = ['view', 'publish']
/** What connectOptions() returns with every platform set up: the picker comes only with the auto-reply flag. */
const optionsFor = (replies: boolean): ConnectMockupProps['options'] => [
  { platform: 'tiktok', combos: replies ? [['view'], ['publish'], BOTH] : [BOTH], initial: BOTH },
  { platform: 'instagram', combos: replies ? [['view'], BOTH, ['view', 'replies'], ['view', 'publish', 'replies']] : [BOTH], initial: BOTH },
  { platform: 'facebook', combos: [BOTH], initial: BOTH },
]

type Connected = { row: ConnectionRow; features: ConnectFeature[] }
const connect = (platform: Platform, features: ConnectFeature[]): Connected => ({
  features,
  row: { id: platform, platform, status: 'active', handle: platform === 'facebook' ? null : 'juniperkitchen', displayName: 'Juniper Kitchen', avatarUrl: null, followerCount: 12_400 },
})

function ConnectMockups() {
  const { variant = 1, replies = false, connected = false } = Route.useSearch()
  const link = (search: { variant?: 1 | 2 | 3; replies?: boolean; connected?: boolean }, label: string, on: boolean) => (
    <Link to="/dev/onboarding-connect" search={{ variant, replies, connected, ...search }} aria-current={on || undefined} className={buttonClass(on ? 'primary' : 'secondary', 'sm')}>
      {label}
    </Link>
  )
  return (
    <>
      <nav aria-label="Mockup" className="flex flex-wrap items-center justify-center gap-2 border-b border-zinc-200 p-3">
        {VARIANTS.map(({ name }, i) => <span key={name}>{link({ variant: (i + 1) as 1 | 2 | 3 }, `${i + 1}. ${name}`, variant === i + 1)}</span>)}
        <span className="mx-2 h-6 w-px bg-zinc-200" />
        {link({ replies: !replies }, 'Auto-reply flag', replies)}
        {link({ connected: !connected }, 'Instagram connected', connected)}
      </nav>
      <Mockup key={`${variant} ${replies} ${connected}`} variant={variant} replies={replies} connected={connected} />
    </>
  )
}

function Mockup({ variant, replies, connected }: { variant: 1 | 2 | 3; replies: boolean; connected: boolean }) {
  const { t } = useI18n()
  const { View } = VARIANTS[variant - 1]
  const [accounts, setAccounts] = useState<Connected[]>(() => (connected ? [connect('instagram', BOTH)] : []))
  const [result, setResult] = useState<ConnectReturn>({})
  const [left, setLeft] = useState<string | null>(null)

  /** Stands in for the trip to the platform, which ConnectPicker starts with a link or a GET form to /api/auth/<platform>. */
  function fake(event: MouseEvent | SubmitEvent, url: string, features: FormDataEntryValue[]) {
    event.preventDefault()
    const account = connect(url.split('/').at(-1) as Platform, features as ConnectFeature[])
    setAccounts([...accounts.filter((a) => a.row.id !== account.row.id), account])
    setResult({ platform: account.row.platform, connected: account.row.handle ?? account.row.displayName ?? '' })
  }

  return (
    <main
      className="flex flex-col items-center px-4 py-10"
      onClickCapture={(e) => {
        const a = (e.target as Element).closest<HTMLAnchorElement>('a[href^="/api/auth/"]')
        if (a) fake(e, a.pathname, new URL(a.href).searchParams.getAll('feature'))
      }}
      onSubmitCapture={(e) => {
        const form = e.target as HTMLFormElement
        fake(e, form.action, new FormData(form).getAll('feature'))
        // The real trip reloads the page, which closes the picker.
        form.closest('details')?.removeAttribute('open')
      }}
    >
      <div className="mb-8">
        <GlendyLogo />
      </div>
      <View
        brand={{ id: 'demo', name: 'Juniper Kitchen' }}
        options={optionsFor(replies)}
        connections={accounts.map((a) => a.row)}
        granted={accounts.flatMap((a) => a.features)}
        result={result}
        onBack={() => setLeft('Back goes to the brand step.')}
        onFinish={() => setLeft('Onboarding finishes here and opens /mcp.')}
      />
      <p className="mt-6 text-sm text-zinc-500">{t('onboarding.notYou')}</p>
      {left && <p role="status" className="fixed bottom-4 rounded-full bg-zinc-900 px-4 py-2 text-sm text-white">{left}</p>}
    </main>
  )
}
