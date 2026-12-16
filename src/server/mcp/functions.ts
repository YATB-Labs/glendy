// Server functions for MCP connected agents and browser OAuth consent.
import { createServerFn } from '@tanstack/react-start'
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

export const fetchMcpPage = createServerFn({ method: 'GET' }).handler(async () => {
  const who = await actor()
  const [{ agents }, usage] = await Promise.all([listConnectedAgents(who), getMcpUsage(who)])
  let endpoint = '/api/mcp'
  try {
    endpoint = mcpResource()
  } catch {
    // fallback if BETTER_AUTH_URL unset
  }
  return { agents, endpoint, usage }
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
