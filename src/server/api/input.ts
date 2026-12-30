// A request's path, query and body as the input of the tool a route runs. The tool's own schema says what each value is.
import type { InputIssue } from '#/server/input-issues'
import { toolInputSchema } from '#/server/carousel/tools'
import { TOOL_MAP } from '#/server/mcp/tools'
import { API_ROUTES, pathParams, type ApiRoute } from './routes'

export type JsonSchema = { type?: string | string[]; items?: JsonSchema; properties?: Record<string, JsonSchema>; required?: string[]; maximum?: number; description?: string; [key: string]: unknown }

export const DEFAULT_PAGE = 50
export const MAX_PAGE = 100

/** What a route takes, by name: in the path, and in the query (GET, DELETE) or the JSON body (the rest). */
export type RouteInput = { path: Record<string, JsonSchema>; fields: Record<string, JsonSchema>; required: string[]; inBody: boolean; /** The tool takes a brandId, which is the key's. */ takesBrand: boolean; cursor?: JsonSchema; limit?: number }

const ROUTE_OF = new Map(API_ROUTES.map(({ tool, method, path }) => [tool, `${method} ${path}`]))
/** Words written for an AI agent, for a caller over HTTP: a tool's name becomes its route, and a sentence about a glendy:// guide goes. */
export const forHttp = (words: string) =>
  words.replace(/\s?glendy:\/\/[^.]*\./g, '').replace(/\b[a-z]+(?:_[a-z]+)+\b(?:\(\))?/g, (name) => ROUTE_OF.get(name.replace('()', '')) ?? name)

const inputs = new Map<string, RouteInput>()

export function routeInput(route: ApiRoute): RouteInput {
  const known = inputs.get(route.tool)
  if (known) return known
  const entry = TOOL_MAP.get(route.tool)
  if (!entry) throw new Error(`No tool ${route.tool}`)
  const { properties = {}, required = [] } = JSON.parse(JSON.stringify(toolInputSchema(entry.tool.input)), (name, value: unknown) => (name === 'description' && typeof value === 'string' ? forHttp(value) : value)) as JsonSchema
  const inPath = pathParams(route.path)
  const { list } = route
  const out = new Set(['brandId', ...inPath, ...(route.hidden ?? []), ...(route.once ? [route.once] : []), ...(list ? ['limit', ...(list.cursor ? [list.cursor] : [])] : [])])
  const input: RouteInput = {
    path: Object.fromEntries(inPath.map((name) => [name, properties[name] ?? {}])),
    fields: Object.fromEntries(Object.entries(properties).filter(([name]) => !out.has(name))),
    required: [...required.filter((name) => !out.has(name)), ...(route.required ?? [])],
    inBody: route.method !== 'GET' && route.method !== 'DELETE',
    takesBrand: 'brandId' in properties,
    ...(list?.cursor && { cursor: properties[list.cursor] }),
    // A tool with a cursor and no limit decides the size of its pages.
    ...(list && (!list.cursor || properties.limit) && { limit: Math.min(properties.limit?.maximum ?? MAX_PAGE, MAX_PAGE) }),
  }
  inputs.set(route.tool, input)
  return input
}

const isType = (schema: JsonSchema | undefined, type: string) => schema?.type === type || (Array.isArray(schema?.type) && schema.type.includes(type))

/** A query value as its schema's type. One that doesn't fit stays text, for the tool's schema to refuse. */
function coerce(schema: JsonSchema | undefined, text: string): unknown {
  if ((isType(schema, 'integer') || isType(schema, 'number')) && text.trim() !== '' && Number.isFinite(Number(text))) return Number(text)
  if (isType(schema, 'boolean') && (text === 'true' || text === 'false')) return text === 'true'
  return text
}

export type Page = { limit: number; /** Where the page starts, of a list that is cut into pages here. */ start: number }
type Issue = Omit<InputIssue, 'received'>
const unknown = (path: string): Issue => ({ path, message: `This route takes no ${path}.`, expected: 'omitted' })

/** The tool's input, and the page asked for of a list; or what is wrong with the request itself. */
export function readInput(
  route: ApiRoute,
  { params, query, body, brandId }: { params: Record<string, string>; query: URLSearchParams; body: Record<string, unknown>; brandId: string },
): { ok: true; args: Record<string, unknown>; page: Page } | { ok: false; errors: Issue[] } {
  const input = routeInput(route)
  const errors: Issue[] = []
  const args: Record<string, unknown> = {}
  const page: Page = { limit: Math.min(DEFAULT_PAGE, input.limit ?? DEFAULT_PAGE), start: 0 }

  for (const key of new Set(query.keys())) {
    const values = query.getAll(key)
    const [, name = key, part] = /^(\w+)\[(\w+)\]$/.exec(key) ?? []
    const schema = input.fields[name]
    if (route.list && key === 'cursor') {
      if (route.list.cursor) args[route.list.cursor] = coerce(input.cursor, values[0]!)
      else if (/^\d{1,9}$/.test(values[0]!)) page.start = Number(values[0])
      else errors.push({ path: 'cursor', message: 'That is no cursor of this list.', expected: 'the nextCursor of the page before' })
    } else if (input.limit && key === 'limit') {
      page.limit = Number(values[0])
      if (!Number.isInteger(page.limit) || page.limit < 1 || page.limit > input.limit) errors.push({ path: 'limit', message: `limit is a whole number from 1 to ${input.limit}.`, expected: `1 to ${input.limit}` })
    } else if (input.inBody || !schema || Boolean(part) !== isType(schema, 'object')) errors.push(unknown(key))
    else if (part) args[name] = { ...(args[name] as object | undefined), [part]: coerce(schema.properties?.[part], values[0]!) }
    else args[name] = isType(schema, 'array') ? values.map((value) => coerce(schema.items, value)) : coerce(schema, values[0]!)
  }
  if (route.list?.cursor && input.limit) args.limit = page.limit

  for (const [name, value] of Object.entries(body)) {
    if (input.inBody && Object.hasOwn(input.fields, name)) args[name] = value
    else errors.push(unknown(name))
  }
  for (const name of route.required ?? []) if (args[name] === undefined) errors.push({ path: name, message: `Give ${name}.`, expected: name })
  if (errors.length) return { ok: false, errors }
  return { ok: true, args: { ...args, ...params, ...(input.takesBrand && { brandId }) }, page }
}
