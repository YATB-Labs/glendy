import { describe, expect, it, vi } from 'vitest'

vi.mock('#/server/db/client', () => ({ db: {} }))
vi.mock('#/server/carousel/processor', () => ({ processorFetch: () => Promise.reject(new Error('unused')) }))
vi.mock('#/server/carousel/browser', () => ({ screenshotPages: async () => [] }))

const { BILLING_TOOL_NAMES, MCP_TOOLS, TOOL_FLAGS } = await import('#/server/mcp/tools')
const { toolInputSchema } = await import('#/server/carousel/tools')
const { env } = await import('cloudflare:workers')
const { API_ROUTES, matchPath, NOT_IN_API, pathParams } = await import('./routes')
const { openApiDocument } = await import('./openapi')

const inputsOf = (name: string) => Object.keys((toolInputSchema(MCP_TOOLS.find((entry) => entry.tool.name === name)!.tool.input).properties as object | undefined) ?? {})

describe('API and MCP parity', () => {
  it('gives every MCP tool one route or a reason to have none', () => {
    const routed = API_ROUTES.map((route) => route.tool)
    // A new tool fails here: add its route to API_ROUTES, or a reason to NOT_IN_API.
    expect(MCP_TOOLS.map((entry) => entry.tool.name).filter((name) => !routed.includes(name) && !(name in NOT_IN_API))).toEqual([])
    expect(routed.filter((name) => name in NOT_IN_API)).toEqual([])
    expect(new Set(routed).size).toBe(routed.length)
  })

  it('has no route without an MCP tool', () => {
    const tools = MCP_TOOLS.map((entry) => entry.tool.name)
    expect(API_ROUTES.map((route) => route.tool).filter((name) => !tools.includes(name))).toEqual([])
  })

  it.each(API_ROUTES.map((route) => [route.tool, route] as const))('%s names only inputs its tool has', (name, route) => {
    const named = [...pathParams(route.path), ...(route.hidden ?? []), ...(route.required ?? []), ...(route.once ? [route.once] : []), ...(route.list?.cursor ? [route.list.cursor] : [])]
    expect(named.filter((input) => !inputsOf(name).includes(input))).toEqual([])
  })

  it('never lets a read scope run a tool that changes something', () => {
    const reads = API_ROUTES.filter((route) => route.scope === 'read').map((route) => route.tool)
    expect(MCP_TOOLS.filter((entry) => reads.includes(entry.tool.name) && !entry.annotations.readOnlyHint).map((entry) => entry.tool.name)).toEqual([])
  })

  it('has one route for a method and path', () => {
    const keys = API_ROUTES.map((route) => `${route.method} ${route.path.replaceAll(/\{\w+\}/g, '{}')}`)
    expect(keys.filter((key, i) => keys.indexOf(key) !== i)).toEqual([])
  })

  it('finds each route by its own path, a fixed segment before a param', () => {
    for (const route of API_ROUTES) {
      const found = matchPath(route.path.replaceAll(/\{(\w+)\}/g, 'x-$1'))
      expect(found?.byMethod.get(route.method)?.tool).toBe(route.tool)
      expect(found?.params).toEqual(Object.fromEntries(pathParams(route.path).map((name) => [name, `x-${name}`])))
    }
    expect(matchPath('/carousels//frames')).toBeNull()
    expect(matchPath('/nope')).toBeNull()
  })
})

describe('OpenAPI document', () => {
  const make = (billing: boolean) => {
    Object.assign(env as object, { BETTER_AUTH_URL: 'http://localhost:3000', BILLING_ENABLED: String(billing) })
    return openApiDocument()
  }
  type Operation = { operationId: string; description?: string; 'x-limited-access'?: true; parameters: { name?: string; in?: string; required?: boolean }[]; responses: Record<string, unknown> }
  const operations = (doc: ReturnType<typeof make>) => Object.entries(doc.paths).flatMap(([path, methods]) => Object.values(methods).map((operation) => ({ path, ...(operation as Operation) })))

  it('describes every route, and marks those behind a feature flag', () => {
    const listed = operations(make(true)).map(({ operationId }) => operationId)
    expect(listed.sort()).toEqual([...API_ROUTES.map((route) => route.tool), 'download_export_image', 'download_export_zip'].sort())
    const limited = operations(make(true)).filter((operation) => operation['x-limited-access'])
    expect(limited.map(({ operationId }) => operationId).sort()).toEqual([...TOOL_FLAGS.keys()].filter((name) => !(name in NOT_IN_API)).sort())
    expect(limited.filter(({ description }) => !description?.startsWith('Limited access'))).toEqual([])
    // Once a deployment turns a feature on for everyone, its label goes.
    Object.assign(env as object, { VIDEO_EDITING_ENABLED: 'true' })
    expect(new Set(operations(make(true)).flatMap((operation) => (operation['x-limited-access'] ? [TOOL_FLAGS.get(operation.operationId)] : [])))).toEqual(new Set(['commentAutoReply']))
    Object.assign(env as object, { VIDEO_EDITING_ENABLED: 'false' })
    expect(operations(make(false)).filter(({ operationId }) => BILLING_TOOL_NAMES.has(operationId))).toEqual([])
  })

  it('declares every path param, and only refs that resolve', () => {
    const doc = make(true)
    expect(doc.openapi).toBe('3.1.0')
    for (const { path, parameters } of operations(doc)) {
      expect(parameters.filter((p) => p.in === 'path' && p.required).map((p) => p.name)).toEqual(pathParams(path))
    }
    const refs = [...JSON.stringify(doc).matchAll(/"\$ref":"#\/([^"]+)"/g)].map((match) => match[1]!)
    expect(refs.length).toBeGreaterThan(0)
    for (const ref of new Set(refs)) expect(ref.split('/').reduce<unknown>((part, name) => (part as Record<string, unknown> | undefined)?.[name], doc), ref).toBeDefined()
  })

  it('names routes where a tool was written for an AI agent to call', () => {
    const doc = make(true)
    const words: string[] = []
    JSON.stringify(doc.paths, (name, value: unknown) => {
      if (name === 'description' && typeof value === 'string') words.push(value)
      return value
    })
    const tools = new RegExp(`glendy://|\\b(?:${MCP_TOOLS.map((entry) => entry.tool.name).join('|')})\\b`)
    expect(words.filter((one) => tools.test(one))).toEqual([])
    expect(words).toContain('The style, by id (from GET /styles).')
  })

  it('says nothing of YouTube, or an input the key decides', () => {
    const text = JSON.stringify(make(true))
    expect(text).not.toMatch(/youtube|creator_must_post/i)
    expect(operations(make(true)).flatMap(({ parameters }) => parameters.filter((p) => p.in !== 'path').map((p) => p.name))).not.toContain('brandId')
  })
})
