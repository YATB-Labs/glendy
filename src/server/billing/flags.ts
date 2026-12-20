// Feature flags for glendy billing.
// Self-hosted builds leave BILLING_ENABLED off: no metering, no gating, no /billing.
// Launch meters external agent calls (100 free per week, or a brand monthly plan) when BILLING_ENABLED=true.
// The Dec 16 AI-token wallet (#138-#140) and BYOM subscription (#137) stay intact behind default-off flags.
import { env } from 'cloudflare:workers'
import { glendyAgentEnabled } from '#/server/glendy-agent'

const isTrue = (value: unknown) => String(value) === 'true'

/** Master switch for hosted billing. Self-hosted builds keep this false. */
export const billingEnabled = () => isTrue(env.BILLING_ENABLED)

/** Dec 16 hosted AI-token wallet (#138-#140). Off by default for initial launch. */
export const aiWalletEnabled = () => billingEnabled() && isTrue(env.AI_WALLET_ENABLED)

/** Dec 16 BYOM flat subscription and weekly MCP quota (#137). Off by default for initial launch. */
export const byomEnabled = () => billingEnabled() && isTrue(env.BYOM_ENABLED)

/** Metered external agent calls: free weekly tier plus brand monthly plans. Active whenever billing is enabled and legacy BYOM is off. */
export const agentCallsEnabled = () => billingEnabled() && !byomEnabled()

/** Built-in Glendy AI agent (PR #219 on main). Off unless GLENDY_AGENT_ENABLED is "true". */
export { glendyAgentEnabled }

/**
 * Whether glendy's built-in board chat and drafting agent are active.
 * Requires GLENDY_AGENT_ENABLED="true", and when hosted billing is on also requires AI_WALLET_ENABLED="true"
 * so pure external-agent launches never expose unbilled hosted chat.
 */
export const hostedAiEnabled = () => glendyAgentEnabled() && (!billingEnabled() || isTrue(env.AI_WALLET_ENABLED))

/**
 * Whether MCP tools that invoke glendy's own hosted AI models may run.
 * Gated off whenever AI_WALLET_ENABLED or GLENDY_AGENT_ENABLED is not "true" so pure external-agent
 * launches cannot invoke hosted model calls at $0.001 per external agent call.
 */
export const hostedMcpAiEnabled = () => isTrue(env.AI_WALLET_ENABLED) && glendyAgentEnabled()
