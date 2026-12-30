// PostHog MCP Analytics for /api/mcp through @posthog/mcp's custom-dispatcher API (we have no MCP SDK server to wrap).
// Only `context`, `llm_model` and `get_more_tools` handling runs inline. Capture, session hashing, and flushing run after the response, in waitUntil.
import { Buffer } from 'node:buffer'
import { getMoreToolsResult, PostHogMCP } from '@posthog/mcp'
import type { McpClientInfo } from '#/lib/agent-actor'
import { siteConfig } from '#/lib/site'
import type { AgentCallAdmission } from '#/server/billing/agent-calls'
import { SERVER_VERSION } from './protocol'
import { NOTIFICATION_TOOLS } from './notification-tools'
import { BILLING_TOOLS, TEAM_TOOLS } from './team-tools'
import { listMcpTools, VIDEO_REVIEW_TOOLS, type McpToolDescriptor } from './tools'
import { VIDEO_SHARE_TOOLS } from './video-share-tools'

type Json = Record<string, unknown>
type Common = { distinctId: string; sessionId: string; protocolVersion?: string; clientUserAgent?: string }

export type McpToolCall = {
  /** The arguments to run the tool with, without `context` and `llm_model`. */
  args: Json | undefined
  finish(response: { structuredContent: Json; isError: boolean }): void
  unknown(): void
  /** Only on a call to `get_more_tools`, which PostHog adds to `tools/list`: records the agent's report and returns the answer. */
  reportMissing?(): ReturnType<typeof getMoreToolsResult>
}

export type McpAnalytics = {
  listTools(tools: McpToolDescriptor[]): McpToolDescriptor[]
  /** `clientModel` is what Glendy read from the client itself. It is recorded only when PostHog finds no model in the call. */
  startToolCall(name: string, args: Json | undefined, meta: Json | undefined, clientModel: string | undefined): McpToolCall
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
  // enableConversationId off: agents see the exact tool results they did before.
  // enableExceptionAutocapture off: a refused call is not a bug, and a tool that throws is reported by tools.ts.
  return (client ??= new PostHogMCP(token, { host, requestTimeout: 2000, fetchRetryCount: 0, enableConversationId: false, enableExceptionAutocapture: false }))
}

/** `ses_` + the first 32 hex characters of SHA-256, the docs' rule for an HTTP session id that every replica agrees on. */
async function sessionIdFor(key: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))
  return `ses_${Buffer.from(digest).toString('hex').slice(0, 32)}`
}

// glendy's own error codes are stable and low-cardinality; the docs' shared labels replace these two.
const ERROR_TYPES: Record<string, string> = { invalid_input: 'validation', internal_error: 'internal' }
// Billing working as intended, so PostHog's error rate leaves these out.
const LIMITS = new Set<string | undefined>(['weekly_free_limit_reached', 'monthly_limit_reached'] satisfies Extract<AgentCallAdmission, { ok: false }>['error'][])

/** Their arguments and answers hold people's emails, names and comments, links to billing and links that open a video, so only the outcome is recorded. */
const PRIVATE_TOOLS = new Set([...TEAM_TOOLS, ...BILLING_TOOLS, ...VIDEO_REVIEW_TOOLS, ...VIDEO_SHARE_TOOLS, ...NOTIFICATION_TOOLS].map(({ tool }) => tool.name))

/** These take or return a video draft's `prompt`, the creator's words from a private chat. Of their answers only the outcome is recorded: a refusal repeats what it refused. */
const PROMPT_TOOLS = new Set(['request_video_draft_upload', 'finalize_video_upload', 'get_video', 'list_video_drafts'])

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
    startToolCall(name, args, meta, clientModel) {
      const timestamp = new Date()
      const started = performance.now()
      // originalTool: without it the SDK relies on this isolate having served tools/list, and it keeps `llm_model` in the arguments.
      const prepared = swallow(() =>
        posthog.prepareToolCall(name, args, { requestMeta: meta, originalTool: listMcpTools().find((tool) => tool.name === name) ?? {} }),
      )
      const model = prepared?.llmModel
        ? { llmModel: prepared.llmModel, llmModelSource: prepared.llmModelSource }
        : { llmModel: clientModel, llmModelSource: 'client_metadata' as const }
      return {
        args: prepared ? prepared.args : args,
        finish(response) {
          const durationMs = performance.now() - started
          const code = typeof response.structuredContent.error === 'string' ? response.structuredContent.error : undefined
          const atLimit = LIMITS.has(code)
          const isError = response.isError && !atLimit
          const outcome = { structuredContent: { ok: response.structuredContent.ok, ...(code && { error: code }) }, isError: response.isError }
          const { prompt: _, ...unprompted } = prepared?.args ?? {}
          queue.push((common) =>
            posthog.captureToolCall({
              ...common,
              toolName: name,
              requestMeta: meta,
              ...(!PRIVATE_TOOLS.has(name) && { intent: prepared?.intent, intentSource: prepared?.intentSource }),
              ...model,
              ...(PRIVATE_TOOLS.has(name)
                ? { response: outcome }
                : PROMPT_TOOLS.has(name)
                  ? { parameters: unprompted, response: outcome }
                  : { parameters: prepared?.args, response }),
              durationMs,
              timestamp,
              isError,
              ...(isError && { error: code ?? 'error', errorType: (code && ERROR_TYPES[code]) ?? code }),
              properties: { ...properties(request.client), ...(atLimit && { limit_reached: code }) },
            }),
          )
        },
        unknown() {
          queue.push((common) => posthog.captureUnknownTool({ ...common, toolName: name, properties: properties(request.client) }))
        },
        ...(prepared?.isMissingCapability && {
          reportMissing() {
            queue.push((common) =>
              posthog.captureMissingCapability({
                ...common,
                context: prepared.intent,
                ...model,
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
