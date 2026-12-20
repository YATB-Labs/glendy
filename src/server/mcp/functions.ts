// Server functions for MCP connected agents and browser OAuth consent.
import { createServerFn } from '@tanstack/react-start'
import { getMcpCallsStatus } from '#/server/billing/agent-calls'
import { agentCallsEnabled } from '#/server/billing/flags'
import { requireVerifiedUser } from '#/server/session'
import {
  approveAuthorization,
  authorizeRequestInput,
  checkAuthorizeRequest,
  denyAuthorization,
  disconnectAgent,
  disconnectAgentInput,
  listConnectedAgents,
  mcpResource,
} from './oauth'
import { getMcpUsage } from './quota'

const actor = async () => ({ userId: (await requireVerifiedUser()).id })

const endpointOf = () => {
  try {
    return mcpResource()
  } catch {
    return '/api/mcp' // BETTER_AUTH_URL unset
  }
}

export const fetchMcpPage = createServerFn({ method: 'GET' }).handler(async () => {
  const who = await actor()
  const [{ agents }, usage] = await Promise.all([
    listConnectedAgents(who),
    agentCallsEnabled() ? getMcpCallsStatus(who).then((status) => ({ unlimited: false as const, ...status })) : getMcpUsage(who),
  ])
  return { agents, endpoint: endpointOf(), usage }
})

/** The agents with a live grant and the MCP URL, for the hand-off sheet to poll while it waits for a sign-in. */
export const fetchConnectedAgents = createServerFn({ method: 'GET' }).handler(async () => {
  const { agents } = await listConnectedAgents(await actor())
  return { clientNames: agents.map((a) => a.clientName), endpoint: endpointOf() }
})

export const disconnectMcpAgent = createServerFn({ method: 'POST' })
  .validator(disconnectAgentInput)
  .handler(async ({ data }) => disconnectAgent(await actor(), data))

export const inspectOAuthAuthorize = createServerFn({ method: 'GET' })
  .validator(authorizeRequestInput)
  .handler(async ({ data }) => checkAuthorizeRequest(data))

export const approveOAuthAuthorize = createServerFn({ method: 'POST' })
  .validator(authorizeRequestInput)
  .handler(async ({ data }) => approveAuthorization(await actor(), data))

export const denyOAuthAuthorize = createServerFn({ method: 'POST' })
  .validator(authorizeRequestInput)
  .handler(async ({ data }) => denyAuthorization(data))
