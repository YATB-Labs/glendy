// PostHog MCP Analytics for /api/mcp through @posthog/mcp's custom-dispatcher API (we have no MCP SDK server to wrap).
// Only `context` and `get_more_tools` handling runs inline. Capture, session hashing, and flushing run after the response, in waitUntil.
import { Buffer } from 'node:buffer'
import { getMoreToolsResult, PostHogMCP } from '@posthog/mcp'
import type { McpClientInfo } from '#/lib/agent-actor'
import { siteConfig } from '#/lib/site'
import { SERVER_VERSION } from './protocol'
import type { McpToolDescriptor } from './tools'

type Json = Record<string, unknown>
type Common = { distinctId: string; sessionId: string; protocolVersion?: string; clientUserAgent?: string }

export type McpToolCall = {
  /** The arguments to run the tool with, without `context`. */
  args: Json | undefined
  finish(response: { structuredContent: Json; isError: boolean }, model: string | undefined): void
  unknown(): void
  /** Only on a call to `get_more_tools`, which PostHog adds to `tools/list`: records the agent's report and returns the answer. */
  reportMissing?(model: string | undefined): ReturnType<typeof getMoreToolsResult>
}

export type McpAnalytics = {
  listTools(tools: McpToolDescriptor[]): McpToolDescriptor[]
  startToolCall(name: string, args: Json | undefined, meta: Json | undefined): McpToolCall
  initialize(client: McpClientInfo | undefined, protocolVersion: string): void
  /** Hashes the session, sends what this request captured, and flushes. Never rejects. */
  send(sessionKey: string): Promise<void>
}

let client: PostHogMCP | undefined

function analyticsClient(): PostHogMCP | undefined {
  const token = import.meta.env.VITE_PUBLIC_POSTHOG_PROJECT_TOKEN
  const host = import.meta.env.VITE_PUBLIC_POSTHOG_HOST
  if (!token || !host) return undefined
  // A dedicated client: PostHogMCP labels every event it sends `$lib: posthog-node-mcp`.
  // captureModel off: glendy already knows the model from client metadata, so tools get no `llm_model` argument.
  // enableConversationId off: agents see the exact tool results they did before.
  // enableExceptionAutocapture off: a refused call is not a bug, and a tool that throws is reported by tools.ts.
  return (client ??= new PostHogMCP(token, { host, requestTimeout: 2000, fetchRetryCount: 0, captureModel: false, enableConversationId: false, enableExceptionAutocapture: false }))
}

/** `ses_` + the first 32 hex characters of SHA-256, the docs' rule for an HTTP session id that every replica agrees on. */
async function sessionIdFor(key: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))
  return `ses_${Buffer.from(digest).toString('hex').slice(0, 32)}`
}

// glendy's own error codes are stable and low-cardinality; the docs' shared labels replace these two.
const ERROR_TYPES: Record<string, string> = { invalid_input: 'validation', internal_error: 'internal' }

function swallow<T>(fn: () => T): T | undefined {
  try {
    return fn()
  } catch {
    return undefined
  }
}

/** One recorder per `/api/mcp` request, or undefined (and no work at all) when PostHog is not configured. */
export function createMcpAnalytics(request: {
  userId: string
  client?: McpClientInfo
  protocolVersion?: string
  userAgent?: string
}): McpAnalytics | undefined {
  const posthog = analyticsClient()
  if (!posthog) return undefined
  const queue: ((common: Common) => void)[] = []
  const properties = (client: McpClientInfo | undefined) => ({
    $mcp_server_name: siteConfig.name,
    $mcp_server_version: SERVER_VERSION,
    ...(client && { $mcp_client_name: client.name }),
    ...(client?.version && { $mcp_client_version: client.version }),
  })

  return {
    listTools(tools) {
      const listed = swallow(() => posthog.prepareToolList(tools, { reportMissing: true })) ?? tools
      queue.push((common) => posthog.captureToolsList({ ...common, toolNames: listed.map((tool) => tool.name), properties: properties(request.client) }))
      return listed
    },
    startToolCall(name, args, meta) {
      const timestamp = new Date()
      const started = performance.now()
      const prepared = swallow(() => posthog.prepareToolCall(name, args, { requestMeta: meta }))
      return {
        args: prepared ? prepared.args : args,
        finish(response, model) {
          const durationMs = performance.now() - started
          const code = typeof response.structuredContent.error === 'string' ? response.structuredContent.error : undefined
          queue.push((common) =>
            posthog.captureToolCall({
              ...common,
              toolName: name,
              requestMeta: meta,
              intent: prepared?.intent,
              intentSource: prepared?.intentSource,
              llmModel: model,
              llmModelSource: 'client_metadata',
              parameters: prepared?.args,
              response,
              durationMs,
              timestamp,
              isError: response.isError,
              ...(response.isError && { error: code ?? 'error', errorType: (code && ERROR_TYPES[code]) ?? code }),
              properties: properties(request.client),
            }),
          )
        },
        unknown() {
          queue.push((common) => posthog.captureUnknownTool({ ...common, toolName: name, properties: properties(request.client) }))
        },
        ...(prepared?.isMissingCapability && {
          reportMissing(model) {
            queue.push((common) =>
              posthog.captureMissingCapability({
                ...common,
                context: prepared.intent,
                llmModel: model,
                llmModelSource: 'client_metadata',
                timestamp,
                properties: properties(request.client),
              }),
            )
            return getMoreToolsResult()
          },
        }),
      }
    },
    initialize(client, protocolVersion) {
      queue.push((common) =>
        posthog.captureInitialize({
          ...common,
          protocolVersion,
          clientName: client?.name,
          clientVersion: client?.version,
          properties: properties(client),
        }),
      )
    },
    async send(sessionKey) {
      if (!queue.length) return
      try {
        const common: Common = {
          distinctId: request.userId,
          sessionId: await sessionIdFor(sessionKey),
          protocolVersion: request.protocolVersion,
          clientUserAgent: request.userAgent,
        }
        for (const capture of queue) swallow(() => capture(common))
        await posthog.flush()
      } catch {
        // Analytics never fails an MCP request.
      }
    },
  }
}
