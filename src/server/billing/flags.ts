// Feature flags for glendy billing.
// Self-hosted builds leave BILLING_ENABLED off: no metering, no gating, no /billing.
// Launch meters external agent calls (100 free per week, or a brand monthly plan) when BILLING_ENABLED=true.
// The Dec 16 BYOM subscription (#137) stays intact behind a default-off flag.
import { env } from 'cloudflare:workers'
import { glendyAgentEnabled } from '#/server/glendy-agent'

const isTrue = (value: unknown) => String(value) === 'true'

/** Master switch for hosted billing. Self-hosted builds keep this false. */
export const billingEnabled = () => isTrue(env.BILLING_ENABLED)

/** Dec 16 BYOM flat subscription and weekly MCP quota (#137). Off by default for initial launch. */
export const byomEnabled = () => billingEnabled() && isTrue(env.BYOM_ENABLED)

/** Metered external agent calls (free weekly tier, brand monthly plans). On whenever billing is on and legacy BYOM is off. */
export const agentCallsEnabled = () => billingEnabled() && !byomEnabled()

/** Built-in Glendy AI agent (PR #219 on main). Off unless GLENDY_AGENT_ENABLED is "true". */
export { glendyAgentEnabled }

/**
 * Whether glendy's own hosted AI may run: the built-in board chat, the drafting agent, and the MCP tools that call
 * glendy's models. Off whenever billing is on, because no plan pays for hosted model calls.
 */
export const hostedAiEnabled = () => glendyAgentEnabled() && !billingEnabled()
