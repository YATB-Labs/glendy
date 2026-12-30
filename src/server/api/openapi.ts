// The OpenAPI 3.1 description of the public API, made from the routes and the tools' own input schemas.
import { env } from 'cloudflare:workers'
import { API_RATE_LIMIT, API_RATE_WINDOW_S } from '#/lib/api-keys'
import { siteConfig } from '#/lib/site'
import { billingEnabled } from '#/server/billing/flags'
import { flagOverride } from '#/server/feature-flags'
import { BILLING_TOOL_NAMES, TOOL_FLAGS } from '#/server/mcp/tools'
import { DEFAULT_PAGE, routeInput, type JsonSchema } from './input'
import { ERROR_STATUS, statusOf } from './problem'
import { API_BASE, API_DOWNLOADS, API_ROUTES, takesIdempotencyKey, type ApiRoute } from './routes'

/** The routes to tell people about: all but those of billing where it is off. */
export const publicRoutes = () => API_ROUTES.filter(({ tool }) => billingEnabled() || !BILLING_TOOL_NAMES.has(tool))

/** Behind a feature flag that this deployment doesn't turn on for everyone. */
export const isLimited = ({ tool }: ApiRoute) => {
  const flag = TOOL_FLAGS.get(tool)
  return flag !== undefined && !flagOverride(flag)
}
const LIMITED = 'Limited access: on only for some accounts. Others get a 403 with the code `feature_not_enabled`.'

const parameter = (where: 'path' | 'query', name: string, { description, ...schema }: JsonSchema, required: boolean) => ({
  name,
  in: where,
  required,
  ...(description && { description }),
  schema,
  ...(where === 'query' && schema.type === 'object' && { style: 'deepObject', explode: true }),
})

const PROBLEMS = { 400: 'The request is malformed.', 401: 'The API key is missing, unknown or revoked.', 403: "The key's scopes or your role don't allow this.", 404: 'No such resource in the brand of the key.', 409: 'The resource is not in a state that allows this.', 422: 'The values were understood and refused.', 429: 'The rate limit, or the allowance of calls, is used up.', 500: 'Something went wrong on our side.' }
const problems = Object.fromEntries(Object.keys(PROBLEMS).map((status) => [status, { $ref: `#/components/responses/${status}` }]))

const RESPONSE_HEADERS = Object.fromEntries(['X-Request-Id', 'RateLimit-Limit', 'RateLimit-Remaining', 'RateLimit-Reset'].map((name) => [name, { $ref: `#/components/headers/${name}` }]))

// shortcut: results are typed only as objects, because the tools declare no output schema; add one to each tool to type them here and over MCP.
const LIST = {
  type: 'object',
  required: ['data', 'nextCursor', 'hasMore'],
  properties: {
    data: { type: 'array', items: { type: 'object' } },
    nextCursor: { type: ['string', 'null'], description: 'Send it as cursor for the next page. Null on the last one.' },
    hasMore: { type: 'boolean' },
  },
}

function operation(route: ApiRoute) {
  const input = routeInput(route)
  const required = (name: string) => input.required.includes(name)
  const query = input.inBody ? [] : Object.entries(input.fields).map(([name, schema]) => parameter('query', name, schema, required(name)))
  const paging = route.list
    ? [
        ...(input.limit ? [parameter('query', 'limit', { type: 'integer', minimum: 1, maximum: input.limit, default: Math.min(DEFAULT_PAGE, input.limit), description: 'The most items to return.' }, false)] : []),
        parameter('query', 'cursor', { type: 'string', description: 'The nextCursor of the page before.' }, false),
      ]
    : []
  const once = takesIdempotencyKey(route) ? [{ $ref: '#/components/parameters/IdempotencyKey' }] : []
  const description = [isLimited(route) && LIMITED, route.description].filter(Boolean).join(' ')
  const hasBody = input.inBody && Object.keys(input.fields).length > 0
  return {
    operationId: route.tool,
    tags: [route.tag],
    summary: route.summary,
    ...(description && { description }),
    'x-required-scope': route.scope,
    ...(isLimited(route) && { 'x-limited-access': true }),
    parameters: [...Object.entries(input.path).map(([name, schema]) => parameter('path', name, schema, true)), ...query, ...paging, ...once],
    ...(hasBody && {
      requestBody: {
        required: input.required.length > 0,
        content: { 'application/json': { schema: { type: 'object', properties: input.fields, ...(input.required.length && { required: input.required }), additionalProperties: false } } },
      },
    }),
    responses: {
      [route.status ?? 200]: {
        description: route.status === 202 ? 'Accepted. The work goes on in the background.' : 'Success.',
        headers: RESPONSE_HEADERS,
        content: { 'application/json': { schema: route.list ? LIST : { type: 'object' } } },
      },
      ...problems,
    },
  }
}

export function openApiDocument() {
  const paths: Record<string, Record<string, unknown>> = {}
  for (const route of publicRoutes()) (paths[route.path] ??= {})[route.method.toLowerCase()] = operation(route)
  for (const { path, operationId, summary, contentType, query } of API_DOWNLOADS) {
    const names = [...path.matchAll(/\{(\w+)\}/g)].map((match) => match[1]!)
    paths[path] = {
      get: {
        operationId,
        tags: ['Exports'],
        summary,
        'x-required-scope': 'read',
        parameters: [
          ...names.map((name) => parameter('path', name, name === 'ordinal' ? { type: 'integer', minimum: 0 } : { type: 'string' }, true)),
          ...Object.entries(query).map(([name, description]) => parameter('query', name, { type: 'string', description }, false)),
        ],
        responses: { 200: { description: 'The file.', headers: RESPONSE_HEADERS, content: { [contentType]: {} } }, ...problems },
      },
    }
  }
  const integer = (description: string) => ({ description, schema: { type: 'integer' } })
  return {
    openapi: '3.1.0',
    info: {
      title: `${siteConfig.name} API`,
      version: '1.0.0',
      description: `Everything an AI agent can do in ${siteConfig.name} over MCP, over HTTP. An API key belongs to one brand, and does what its scopes and your role in the brand allow. ${API_RATE_LIMIT} requests per ${API_RATE_WINDOW_S} seconds for each key.`,
    },
    servers: [{ url: env.BETTER_AUTH_URL ? new URL(API_BASE, env.BETTER_AUTH_URL).href : API_BASE }],
    security: [{ apiKey: [] }],
    tags: [...new Set(publicRoutes().map(({ tag }) => tag))].map((name) => ({ name })),
    paths,
    components: {
      securitySchemes: { apiKey: { type: 'http', scheme: 'bearer', description: 'An API key, made in the app.' } },
      parameters: {
        IdempotencyKey: {
          name: 'Idempotency-Key',
          in: 'header',
          required: false,
          description: 'A new value, such as a UUID, for each new request. A retry with the same value gets the first answer, for 24 hours, with Idempotency-Replayed: true.',
          schema: { type: 'string', minLength: 1, maxLength: 255 },
        },
      },
      headers: {
        'X-Request-Id': { description: 'Yours when you sent one, or a new one.', schema: { type: 'string' } },
        'RateLimit-Limit': integer('Requests allowed in a window.'),
        'RateLimit-Remaining': integer('Requests left in this window.'),
        'RateLimit-Reset': integer('Seconds until the next window.'),
        'Retry-After': integer('Seconds to wait before you try again.'),
      },
      responses: Object.fromEntries(
        Object.entries(PROBLEMS).map(([status, description]) => [
          status,
          { description, ...(status === '429' && { headers: { 'Retry-After': { $ref: '#/components/headers/Retry-After' } } }), content: { 'application/problem+json': { schema: { $ref: '#/components/schemas/Problem' } } } },
        ]),
      ),
      schemas: {
        Problem: {
          type: 'object',
          description: 'RFC 9457 problem details. An error can have more members of its own.',
          required: ['type', 'title', 'status', 'detail', 'instance', 'code', 'requestId'],
          properties: {
            type: { type: 'string', format: 'uri-reference' },
            title: { type: 'string' },
            status: { type: 'integer', examples: [statusOf('not_found')] },
            detail: { type: 'string' },
            instance: { type: 'string', format: 'uri-reference' },
            code: { type: 'string', description: 'Stable, for your code to act on.', examples: ['not_found'] },
            requestId: { type: 'string' },
            errors: {
              type: 'array',
              items: { type: 'object', properties: { path: { type: 'string' }, message: { type: 'string' }, expected: { type: 'string' } } },
            },
          },
        },
      },
    },
  }
}

/** A schema's type in a word or two: "string[]", "integer | null". */
function typeOf({ type, items, enum: values, anyOf }: JsonSchema): string {
  if (Array.isArray(values)) return values.map((value) => JSON.stringify(value)).join(' | ')
  if (Array.isArray(anyOf)) return [...new Set((anyOf as JsonSchema[]).map(typeOf))].join(' | ')
  if (type === 'array') return items ? `${typeOf(items)}[]`.replace(/^(.* \| .*)\[\]$/, '($1)[]') : 'array'
  return Array.isArray(type) ? type.join(' | ') : (type ?? 'any')
}

/** The same routes for the docs page: what each takes, by name, without the schemas inside. */
export function apiReference() {
  const field = (where: 'path' | 'query' | 'body', required: boolean, name: string, schema: JsonSchema) => ({ name, in: where, required, type: typeOf(schema), description: schema.description ?? null })
  const endpoints = publicRoutes().map((route) => {
    const { path, fields, required, inBody } = routeInput(route)
    return {
      id: route.tool,
      limited: isLimited(route),
      tag: route.tag,
      method: route.method,
      path: route.path,
      summary: route.summary,
      description: route.description ?? null,
      scope: route.scope,
      fields: [
        ...Object.entries(path).map(([name, schema]) => field('path', true, name, schema)),
        ...Object.entries(fields).map(([name, schema]) => field(inBody ? 'body' : 'query', required.includes(name), name, schema)),
      ],
    }
  })
  return {
    baseUrl: env.BETTER_AUTH_URL ? new URL(API_BASE, env.BETTER_AUTH_URL).href : API_BASE,
    metered: billingEnabled(),
    groups: [...new Set(endpoints.map(({ tag }) => tag))].map((tag) => {
      const own = endpoints.filter((endpoint) => endpoint.tag === tag)
      return { tag, limited: own.every(({ limited }) => limited), endpoints: own }
    }),
    errors: [...new Set(Object.values(ERROR_STATUS))].sort((a, b) => a - b).map((status) => ({ status, codes: Object.keys(ERROR_STATUS).filter((code) => ERROR_STATUS[code] === status) })),
  }
}
export type ApiReference = ReturnType<typeof apiReference>
