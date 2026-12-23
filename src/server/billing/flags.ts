// Feature flags for glendy billing.
// Self-hosted builds leave BILLING_ENABLED off: no metering, no gating, no /billing.
// Launch meters external agent calls (FREE_WEEKLY_MCP_LIMIT free per week, or a brand monthly plan) when BILLING_ENABLED=true.
import { env } from 'cloudflare:workers'
import { glendyAgentEnabled } from '#/server/glendy-agent'

const isTrue = (value: unknown) => String(value) === 'true'

/** Master switch for hosted billing. Self-hosted builds keep this false. */
export const billingEnabled = () => isTrue(env.BILLING_ENABLED)

/** Built-in Glendy AI agent (PR #219 on main). Off unless GLENDY_AGENT_ENABLED is "true". */
export { glendyAgentEnabled }

/**
 * Whether the built-in agent (board chat, styled drafts) and the MCP tools that call glendy's models may run.
 * Off whenever billing is on, because no plan pays for hosted model calls.
 */
export const hostedAiEnabled = () => glendyAgentEnabled() && !billingEnabled()
