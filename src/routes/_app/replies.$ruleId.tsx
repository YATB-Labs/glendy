import { createFileRoute, notFound } from '@tanstack/react-router'
import { RuleEditor } from '#/components/reply-rules'
import { fetchCallPlan } from '#/server/billing/functions'
import { getRepliesPage, getRule } from '#/server/replies/functions'

export const Route = createFileRoute('/_app/replies/$ruleId')({
  loader: async ({ params }) => {
    const [page, found] = await Promise.all([getRepliesPage({ data: {} }), getRule({ data: { ruleId: params.ruleId } })])
    if (!page.ok || !found.ok) throw notFound()
    const account = page.accounts.find((a) => a.connectionId === found.rule.connectionId)
    if (!account) throw notFound()
    const caption = account.rules.find((r) => r.id === found.rule.id)?.caption ?? null
    const billing = page.canRemoveWatermark || !page.canManageBilling ? null : await fetchCallPlan({ data: { brandId: page.brand.id } })
    return { brand: page.brand, canRemoveWatermark: page.canRemoveWatermark, canManageBilling: page.canManageBilling, billing, account, rule: found.rule, caption }
  },
  gcTime: 0,
  head: ({ match: { context: { i18n: { t } } } }) => ({ meta: [{ title: t('replies.editRule') }] }),
  component: EditRulePage,
})

function EditRulePage() {
  const { brand, canRemoveWatermark, canManageBilling, billing, account, rule, caption } = Route.useLoaderData()
  return <RuleEditor key={rule.id} brand={brand} canRemoveWatermark={canRemoveWatermark} canManageBilling={canManageBilling} billing={billing} accounts={[account]} initial={{ ...rule, caption }} />
}
