import { createFileRoute, notFound } from '@tanstack/react-router'
import { RuleEditor } from '#/components/reply-rules'
import { getRepliesPage, getRule } from '#/server/replies/functions'

export const Route = createFileRoute('/_app/replies/$ruleId')({
  loader: async ({ params }) => {
    const [page, found] = await Promise.all([getRepliesPage({ data: {} }), getRule({ data: { ruleId: params.ruleId } })])
    if (!page.ok || !found.ok) throw notFound()
    const account = page.accounts.find((a) => a.connectionId === found.rule.connectionId)
    if (!account) throw notFound()
    const caption = account.rules.find((r) => r.id === found.rule.id)?.caption ?? null
    return { brandId: page.brand.id, canRemoveWatermark: page.canRemoveWatermark, account, rule: found.rule, caption }
  },
  gcTime: 0,
  head: ({ match: { context: { i18n: { t } } } }) => ({ meta: [{ title: t('replies.editRule') }] }),
  component: EditRulePage,
})

function EditRulePage() {
  const { brandId, canRemoveWatermark, account, rule, caption } = Route.useLoaderData()
  return <RuleEditor key={rule.id} brandId={brandId} canRemoveWatermark={canRemoveWatermark} accounts={[account]} initial={{ ...rule, caption }} />
}
