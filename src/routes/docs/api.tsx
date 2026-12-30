// The public docs of the REST API. The endpoints, their inputs and the error codes come from the same routes and schemas
// as the server's (apiReference). They are in English, as in the OpenAPI spec; the words around them are translated.
import { createFileRoute, Link } from '@tanstack/react-router'
import type { ReactNode } from 'react'
import { SCOPE } from '#/components/api-keys'
import { SiteFooter } from '#/components/site-footer'
import { buttonClass, CopyButton, GlendyLogo } from '#/components/ui'
import { useI18n } from '#/i18n/react'
import { API_RATE_LIMIT, API_RATE_WINDOW_S, API_SCOPES } from '#/lib/api-keys'
import { siteConfig } from '#/lib/site'
import { fetchApiReference } from '#/server/api/functions'
import type { ApiReference } from '#/server/api/openapi'

export const Route = createFileRoute('/docs/api')({
  loader: () => fetchApiReference(),
  head: ({ match: { context: { i18n: { t } } } }) => ({
    meta: [{ title: t('api.docsTitle') }, { name: 'description', content: t('api.docsDescription') }],
    links: [{ rel: 'canonical', href: `${siteConfig.url}/docs/api` }],
  }),
  component: ApiDocs,
})

const SECTIONS = [
  ['authentication', 'api.authTitle'],
  ['create', 'api.createTitle'],
  ['pagination', 'api.pagesTitle'],
  ['rate-limits', 'api.limitsTitle'],
  ['errors', 'api.errorsTitle'],
  ['endpoints', 'api.endpointsTitle'],
] as const

const HEADERS = [
  ['RateLimit-Limit', 'api.limitHeader'],
  ['RateLimit-Remaining', 'api.limitRemaining'],
  ['RateLimit-Reset', 'api.limitReset'],
  ['Retry-After', 'api.limitRetry'],
  ['X-Request-Id', 'api.limitRequestId'],
] as const

const PROBLEM = `{
  "type": "${siteConfig.url}/docs/api#errors",
  "title": "Not found",
  "status": 404,
  "detail": "Nothing with that id in this key's brand, or no such route.",
  "instance": "/api/v1/carousels/123",
  "code": "not_found",
  "requestId": "0b0c1a52-7c4e-4d0b-9d0e-3f6c1f0a9c11"
}`

const slug = (tag: string) => tag.toLowerCase().replace(/\W+/g, '-')
const LINK = 'font-medium text-brand-600 underline underline-offset-2 hover:text-brand-700'

function ApiDocs() {
  const { baseUrl, metered, groups, errors } = Route.useLoaderData()
  const { t, rich, lang } = useI18n()
  return (
    <div className="flex min-h-dvh flex-col bg-white text-zinc-900">
      <header className="border-b border-zinc-100">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between px-4">
          <GlendyLogo />
          <Link to="/mcp" hash="api-keys" className={buttonClass('primary', 'sm')}>{t('api.docsGetKey')}</Link>
        </div>
      </header>
      <div className="mx-auto grid w-full max-w-6xl flex-1 gap-12 px-4 pt-10 pb-20 lg:grid-cols-[200px_minmax(0,1fr)]">
        <nav aria-label={t('api.docsContents')} className="sticky top-6 hidden max-h-[calc(100dvh-3rem)] self-start overflow-y-auto text-sm lg:block">
          <ul className="space-y-1">
            {SECTIONS.map(([id, title]) => <li key={id}><TocLink id={id}>{t(title)}</TocLink></li>)}
          </ul>
          <ul lang="en" className="ms-3 mt-1 space-y-1 border-s border-zinc-100 ps-2">
            {groups.map(({ tag }) => <li key={tag}><TocLink id={slug(tag)}>{tag}</TocLink></li>)}
          </ul>
        </nav>
        <main className="min-w-0 space-y-12 leading-relaxed text-zinc-700">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight text-zinc-900 sm:text-4xl">{t('api.docsTitle')}</h1>
            <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
              <Code>{baseUrl}</Code>
              <a href="/api/v1/openapi.json" className={LINK}>{t('api.docsSpec')}</a>
            </p>
          </div>

          <Section id="authentication" title={t('api.authTitle')}>
            <p>{rich('api.authBody', { page: (words) => <Link to="/mcp" hash="api-keys" className={LINK}>{words}</Link> })}</p>
            <Example text={`curl ${baseUrl}/carousels \\\n  -H "Authorization: Bearer $API_KEY"`} />
            <p>{t('api.authSecret')}</p>
            <Table head={[t('api.scope'), t('api.allows')]}>
              {API_SCOPES.map((scope) => <Row key={scope} code={scope}>{t(SCOPE[scope][1])}</Row>)}
            </Table>
          </Section>

          <Section id="create" title={t('api.createTitle')}>
            <p>{rich('api.createBody', { header: <Code>{'Idempotency-Key'}</Code> })}</p>
            <Example text={`curl ${baseUrl}/carousels \\\n  -H "Authorization: Bearer $API_KEY" \\\n  -H "Idempotency-Key: $(uuidgen)" \\\n  -H "Content-Type: application/json" \\\n  -d '{"title": "Five hooks that work"}'`} />
          </Section>

          <Section id="pagination" title={t('api.pagesTitle')}>
            <p>{rich('api.pagesBody', { data: <Code>{'data'}</Code>, next: <Code>{'nextCursor'}</Code>, more: <Code>{'hasMore'}</Code>, cursor: <Code>{'cursor'}</Code> })}</p>
            <Example text={`curl "${baseUrl}/carousels?limit=20&cursor=$NEXT_CURSOR" \\\n  -H "Authorization: Bearer $API_KEY"`} />
          </Section>

          <Section id="rate-limits" title={t('api.limitsTitle')}>
            <p>{t('api.limitsBody', { limit: API_RATE_LIMIT, seconds: API_RATE_WINDOW_S })}</p>
            <Table head={[t('api.limitsHeader'), t('api.limitsMeaning')]}>
              {HEADERS.map(([name, meaning]) => <Row key={name} code={name}>{t(meaning)}</Row>)}
            </Table>
            {metered && <p>{t('api.limitsAllowance')}</p>}
          </Section>

          <Section id="errors" title={t('api.errorsTitle')}>
            <p>{rich('api.errorsBody', { code: <Code>{'code'}</Code>, errors: <Code>{'errors'}</Code> })}</p>
            <Example text={PROBLEM} />
            <Table head={[t('api.errorsStatus'), t('api.errorsCodes')]}>
              {errors.map(({ status, codes }) => (
                <Row key={status} code={String(status)}>
                  <span className="flex flex-wrap gap-1.5">
                    {codes.map((code) => <Code key={code}>{code}</Code>)}
                    {status === 422 && <span>{t('api.errorsOther')}</span>}
                  </span>
                </Row>
              ))}
            </Table>
          </Section>

          <Section id="endpoints" title={t('api.endpointsTitle')}>
            <p>{t('api.endpointsYoutube')}</p>
            <div lang="en" className="space-y-10 pt-4">
              {groups.map(({ tag, limited, endpoints }) => (
                <section key={tag} id={slug(tag)} className="scroll-mt-6">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <h3 className="text-lg font-semibold text-zinc-900">{tag}</h3>
                    {limited && <span lang={lang} className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-medium text-brand-700">{t('api.limited')}</span>}
                  </div>
                  {limited && <p lang={lang} className="mt-1 text-sm">{rich('api.limitedBody', { code: <Code>{'feature_not_enabled'}</Code> })}</p>}
                  <div className="mt-3 divide-y divide-zinc-100 rounded-2xl border border-zinc-200">
                    {endpoints.map((endpoint) => <Endpoint key={endpoint.id} endpoint={endpoint} />)}
                  </div>
                </section>
              ))}
            </div>
          </Section>
        </main>
      </div>
      <SiteFooter />
    </div>
  )
}

const IN = { path: 'api.inPath', query: 'api.inQuery', body: 'api.inBody' } as const

function Endpoint({ endpoint: { id, method, path, summary, description, scope, fields } }: { endpoint: ApiReference['groups'][number]['endpoints'][number] }) {
  const { t } = useI18n()
  return (
    <details id={id} className="group scroll-mt-6">
      <summary className="flex cursor-pointer flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-sm hover:bg-zinc-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500">
        <span dir="ltr" className="flex min-w-0 items-baseline gap-2 font-mono text-xs">
          <span className={`w-12 flex-none font-semibold ${method === 'GET' ? 'text-brand-700' : method === 'DELETE' ? 'text-red-700' : 'text-zinc-900'}`}>{method}</span>
          <span className="break-all text-zinc-900">{path}</span>
        </span>
        <span className="ms-auto text-zinc-500">{summary}</span>
      </summary>
      <div className="space-y-3 px-4 pt-1 pb-4 text-sm">
        {description && <p>{description}</p>}
        <p className="text-zinc-500">{t('api.scope')}: <Code>{scope}</Code></p>
        {fields.length > 0 && (
          <ul className="space-y-3 border-t border-zinc-100 pt-3">
            {fields.map((field) => (
              <li key={field.name}>
                <p dir="ltr" className="flex flex-wrap items-baseline gap-x-2 text-xs text-zinc-500">
                  <Code>{field.name}</Code> <span className="break-all">{field.type}</span> · {t(IN[field.in])}
                  {field.required && <span className="font-medium text-zinc-900"> · {t('api.required')}</span>}
                </p>
                {field.description && <p className="mt-0.5 wrap-anywhere">{field.description}</p>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  )
}

const TocLink = ({ id, children }: { id: string; children: ReactNode }) => (
  <a href={`#${id}`} className="block rounded-lg px-2 py-1 text-zinc-600 hover:bg-zinc-50 hover:text-zinc-900 focus-visible:outline-2 focus-visible:outline-brand-500">{children}</a>
)

const Code = ({ children }: { children: ReactNode }) => <code dir="ltr" className="rounded-md bg-zinc-100 px-1.5 py-0.5 font-mono text-[0.85em] break-all text-zinc-900">{children}</code>

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="scroll-mt-6 space-y-4">
      <h2 className="text-xl font-semibold tracking-tight text-zinc-900">{title}</h2>
      {children}
    </section>
  )
}

function Example({ text }: { text: string }) {
  const { t } = useI18n()
  return (
    <div dir="ltr" className="flex items-start gap-2 rounded-2xl bg-zinc-50 py-2 ps-4 pe-2 ring-1 ring-zinc-900/5">
      <pre lang="en" className="min-w-0 flex-1 overflow-x-auto py-2 font-mono text-xs/5 text-zinc-900">{text}</pre>
      <CopyButton text={text} label={t('api.docsCopyCode')} />
    </div>
  )
}

function Table({ head, children }: { head: [string, string]; children: ReactNode }) {
  return (
    <table className="w-full text-sm">
      <thead>
        <tr>{head.map((words) => <th key={words} scope="col" className="py-2 pe-4 text-start text-xs font-medium text-zinc-500">{words}</th>)}</tr>
      </thead>
      <tbody className="divide-y divide-zinc-100 border-y border-zinc-100">{children}</tbody>
    </table>
  )
}

const Row = ({ code, children }: { code: string; children: ReactNode }) => (
  <tr>
    <th scope="row" className="py-2 pe-4 text-start align-top font-normal whitespace-nowrap"><Code>{code}</Code></th>
    <td className="py-2">{children}</td>
  </tr>
)
