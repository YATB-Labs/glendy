// Feature flags for glendy billing.
// Self-hosted builds leave BILLING_ENABLED off: no metering, no gating, no /billing.
// Launch meters external agent calls (FREE_WEEKLY_MCP_LIMIT free per week, or unlimited for everyone in a brand with a plan) when BILLING_ENABLED=true.
import { env } from 'cloudflare:workers'

const isTrue = (value: unknown) => String(value) === 'true'

/** Master switch for hosted billing. Self-hosted builds keep this false. */
export const billingEnabled = () => isTrue(env.BILLING_ENABLED)
