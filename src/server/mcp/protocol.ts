// Pure stateless MCP Streamable HTTP JSON-RPC 2.0 protocol handler. No Request, headers, or cookies.
import { Buffer } from 'node:buffer'
import type { McpClientInfo } from '#/lib/agent-actor'
import { GETTING_STARTED, GETTING_STARTED_MESSAGE, GUIDE, GUIDE_URI, SERVER_INSTRUCTIONS } from '#/lib/agent-guide'
import { siteConfig } from '#/lib/site'
import type { McpAnalytics } from './analytics'
import type { McpActor } from './oauth'
import { executeMcpTool, listMcpToolsFor } from './tools'

export type McpImage = {
  bytes: Uint8Array
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp'
}

export type McpTextContent = { type: 'text'; text: string }
export type McpImageContent = { type: 'image'; data: string; mimeType: string }
export type McpContent = McpTextContent | McpImageContent

const MCP_RICH = Symbol('glendy.mcp.richResult')

/** Tool output carrying extra MCP content blocks (such as images) alongside a compact JSON result. */
export type McpRichResult = {
  readonly [MCP_RICH]: true
  readonly result: Record<string, unknown>
  readonly content: readonly McpContent[]
}

/** Encodes raw image bytes into an MCP `image` content block. Operations stay binary; only this adapter base64-encodes. */
export function imageContent(image: McpImage): McpImageContent {
  return {
    type: 'image',
    data: Buffer.from(image.bytes).toString('base64'),
    mimeType: image.mimeType,
  }
}

/** Attaches extra MCP content blocks after the JSON text block while keeping `structuredContent` free of base64. */
export function withContent(result: Record<string, unknown>, content: readonly McpContent[]): McpRichResult {
  return { [MCP_RICH]: true, result, content }
}

export function isRichResult(value: unknown): value is McpRichResult {
  return typeof value === 'object' && value !== null && MCP_RICH in value
}

/** Builds the MCP `tools/call` content array: JSON text first, followed by any extra content blocks (e.g. images). */
export function toolContent(result: Record<string, unknown>, extra: readonly McpContent[] = []): McpContent[] {
  return [{ type: 'text', text: JSON.stringify(result) }, ...extra]
}

export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'] as const
export const LATEST_PROTOCOL_VERSION = SUPPORTED_PROTOCOL_VERSIONS[0]
export const SERVER_VERSION = '0.1.0'

const PROMPTS = [{ name: GETTING_STARTED, title: `Get started with ${siteConfig.name}`, description: 'A guided first session: set up, find a style, collect photos and make a first carousel.' }]
const RESOURCES = [{ uri: GUIDE_URI, name: 'getting-started', title: `Getting started with ${siteConfig.name}`, description: `How to use every part of ${siteConfig.name}, and the first-session script for a new creator.`, mimeType: 'text/markdown' }]

// Transparent PNGs from `npm run brand:assets`, so clients draw the mascot without a white box behind it.
const SERVER_ICONS = (
  [
    ['favicon-32.png', 32],
    ['favicon-64.png', 64],
    ['android-chrome-192x192.png', 192],
    ['android-chrome-512x512.png', 512],
  ] as const
).map(([file, size]) => ({ src: new URL(file, siteConfig.url).href, mimeType: 'image/png', sizes: [`${size}x${size}`] }))

export type JsonRpcId = string | number | null

export type JsonRpcSuccess = { jsonrpc: '2.0'; id: JsonRpcId; result: unknown }
export type JsonRpcFailure = { jsonrpc: '2.0'; id: JsonRpcId; error: { code: number; message: string; data?: unknown } }
export type JsonRpcResponse = JsonRpcSuccess | JsonRpcFailure

const rpcOk = (id: JsonRpcId, result: unknown): JsonRpcSuccess => ({ jsonrpc: '2.0', id, result })
const rpcErr = (id: JsonRpcId, code: number, message: string, data?: unknown): JsonRpcFailure => ({
  jsonrpc: '2.0',
  id,
  error: { code, message, ...(data !== undefined ? { data } : {}) },
})

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function negotiateVersion(requested: unknown): string {
  if (typeof requested === 'string' && (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested)) {
    return requested
  }
  return LATEST_PROTOCOL_VERSION
}

function boundedString(value: unknown, max = 120): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed ? trimmed.slice(0, max) : undefined
}

/** Extracts `clientInfo` (name, optional version, optional model) from MCP `initialize` params. */
export function parseInitializeClientInfo(params: Record<string, unknown>): McpClientInfo | undefined {
  if (!isRecord(params.clientInfo)) return undefined
  const name = boundedString(params.clientInfo.name)
  if (!name) return undefined
  const version = boundedString(params.clientInfo.version, 60)
  const meta = isRecord(params._meta) ? params._meta : undefined
  const model = boundedString(params.clientInfo.model ?? meta?.model ?? params.model, 80)
  return { name, ...(version && { version }), ...(model && { model }) }
}

export type McpHandleOptions = {
  onClientInfo?: (client: McpClientInfo) => void | Promise<void>
  analytics?: McpAnalytics
}

/** Handles one JSON-RPC 2.0 message. Returns null for notifications (which expect no JSON-RPC response body). */
export async function handleMcpMessage(actor: McpActor, raw: unknown, options: McpHandleOptions = {}): Promise<JsonRpcResponse | null> {
  if (!isRecord(raw) || raw.jsonrpc !== '2.0' || typeof raw.method !== 'string') {
    return rpcErr(null, -32600, 'Invalid Request')
  }
  const hasId = Object.prototype.hasOwnProperty.call(raw, 'id')
  const id = hasId ? (typeof raw.id === 'string' || typeof raw.id === 'number' || raw.id === null ? raw.id : null) : undefined
  if (hasId && raw.id !== null && typeof raw.id !== 'string' && typeof raw.id !== 'number') {
    return rpcErr(null, -32600, 'Invalid Request: id must be a string, number, or null')
  }

  // Notifications carry no `id` and expect HTTP 202 with no JSON-RPC body.
  if (id === undefined) return null

  const params = isRecord(raw.params) ? raw.params : {}

  switch (raw.method) {
    case 'initialize': {
      const clientInfo = parseInitializeClientInfo(params)
      if (clientInfo) await options.onClientInfo?.(clientInfo)
      const protocolVersion = negotiateVersion(params.protocolVersion)
      options.analytics?.initialize(clientInfo, protocolVersion)
      return rpcOk(id, {
        protocolVersion,
        capabilities: { tools: { listChanged: false }, prompts: { listChanged: false }, resources: { listChanged: false } },
        serverInfo: { name: siteConfig.name, version: SERVER_VERSION, icons: SERVER_ICONS },
        instructions: SERVER_INSTRUCTIONS,
      })
    }
    case 'ping':
      return rpcOk(id, {})
    case 'tools/list': {
      const tools = await listMcpToolsFor(actor)
      return rpcOk(id, { tools: options.analytics?.listTools(tools) ?? tools })
    }
    case 'tools/call': {
      const name = typeof params.name === 'string' ? params.name : ''
      if (!name) return rpcErr(id, -32602, 'Invalid params: tool name is required')
      if (params.arguments !== undefined && !isRecord(params.arguments)) {
        return rpcErr(id, -32602, 'Invalid params: arguments must be an object')
      }
      const meta = isRecord(params._meta) ? params._meta : undefined
      const callModel = boundedString(meta?.model, 80)
      const effectiveActor: McpActor =
        callModel && actor.client
          ? { ...actor, client: { ...actor.client, model: callModel } }
          : callModel
            ? { ...actor, client: { name: 'MCP', model: callModel } }
            : actor
      const args = params.arguments as Record<string, unknown> | undefined
      // Takes out the `context` argument the analytics tools/list adds, before the tool validates its input.
      const call = options.analytics?.startToolCall(name, args, meta)
      if (call?.reportMissing) return rpcOk(id, call.reportMissing(effectiveActor.client?.model))
      const executed = await executeMcpTool(effectiveActor, name, (call ? call.args : args) ?? {})
      if (executed.kind === 'unknown_tool') {
        call?.unknown()
        return rpcErr(id, -32602, `Unknown tool: ${name}`)
      }
      const response = {
        content: toolContent(executed.result, executed.content),
        structuredContent: executed.result,
        isError: executed.isError,
      }
      call?.finish(response, effectiveActor.client?.model)
      return rpcOk(id, response)
    }
    case 'prompts/list':
      return rpcOk(id, { prompts: PROMPTS })
    case 'prompts/get': {
      const prompt = PROMPTS.find((p) => p.name === params.name)
      if (!prompt) return rpcErr(id, -32602, `Unknown prompt: ${String(params.name)}`)
      return rpcOk(id, { description: prompt.description, messages: [{ role: 'user', content: { type: 'text', text: GETTING_STARTED_MESSAGE } }] })
    }
    case 'resources/list':
      return rpcOk(id, { resources: RESOURCES })
    // Clients that see the resources capability ask for templates too.
    case 'resources/templates/list':
      return rpcOk(id, { resourceTemplates: [] })
    case 'resources/read': {
      const resource = RESOURCES.find((r) => r.uri === params.uri)
      if (!resource) return rpcErr(id, -32002, 'Resource not found', { uri: params.uri })
      return rpcOk(id, { contents: [{ uri: resource.uri, mimeType: resource.mimeType, text: GUIDE }] })
    }
    default:
      return rpcErr(id, -32601, `Method not found: ${raw.method}`)
  }
}

/** Handles either a single JSON-RPC message or a JSON-RPC batch array. Returns null when every message was a notification. */
export async function handleMcpPayload(
  actor: McpActor,
  payload: unknown,
  options: McpHandleOptions = {},
): Promise<JsonRpcResponse | JsonRpcResponse[] | null> {
  if (Array.isArray(payload)) {
    if (payload.length === 0) return rpcErr(null, -32600, 'Invalid Request: empty batch')
    if (payload.length > 25) return rpcErr(null, -32600, 'Invalid Request: batch too large')
    const responses: JsonRpcResponse[] = []
    for (const item of payload) {
      const res = await handleMcpMessage(actor, item, options)
      if (res) responses.push(res)
    }
    return responses.length > 0 ? responses : null
  }
  return handleMcpMessage(actor, payload, options)
}
