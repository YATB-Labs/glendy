// Pure stateless MCP Streamable HTTP JSON-RPC 2.0 protocol handler. No Request, headers, or cookies.
import { Buffer } from 'node:buffer'
import type { McpClientInfo } from '#/lib/agent-actor'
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

const SERVER_INSTRUCTIONS = [
  'glendy carousel board & creation server.',
  'Workflow: list_brands -> create_carousel (blank freeform board with 1 linked slide) or list_carousels -> create_frame / update_frame / update_carousel (import_frames copies frames from another carousel of the brand) -> export_carousel -> get_export.',
  'Images: for a file on your local disk, call request_media_upload, PUT the file with the returned curl command, then finalize_media_upload; its uploadId works as a photoId in create_frame. Use upload_media only for an image at a public URL or a small inline image.',
  'Videos: to post a video from your local disk, call request_media_upload, run its uploadCommand, then finalize_media_upload; for a video at a public URL, give request_media_upload its videoUrls and call finalize_media_upload. The mediaId goes in the mediaIds of list_post_targets and schedule_post, which posts now or at scheduledAt.',
  'Visual context: get_style returns style instructions and reference images; get_frame returns one frame or slide as an image with its layers; get_photo returns any photo by id (an upload "as_…" or a carousel photo "ph_…"), uncropped.',
  'Coordinates: get_carousel returns boxes in px (1080 wide); create_frame and update_frame take fractional x/w/h of frame width and y of frame height. Loose board elements live on frameId "bd_board000".',
  'Always pass a UUID batchId on write calls when retrying, and pass the specific revision number to undo_carousel so you only undo your own edit.',
].join(' ')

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
        capabilities: { tools: { listChanged: false } },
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
