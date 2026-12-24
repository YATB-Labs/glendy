// One shape for every `invalid_input` an agent tool returns, over MCP and in the board chat: each issue names the
// field, what the agent sent, and what the tool expected, so the agent can fix its call and retry on its own.
import type { z } from 'zod'

export type InputIssue = { path: string; message: string; received: string; expected: string }

const MAX_ISSUES = 8
const MAX_RECEIVED = 120

export const invalidInput = (issues: readonly InputIssue[]) => ({ ok: false, error: 'invalid_input', issues }) as const

/** A value as the agent sent it, short enough to echo back: clipped JSON, or `missing`. */
export function received(value: unknown): string {
  if (value === undefined) return 'missing'
  const json = JSON.stringify(value) ?? String(value)
  return json.length > MAX_RECEIVED ? `${json.slice(0, MAX_RECEIVED)}…` : json
}

const valueAt = (input: unknown, path: readonly PropertyKey[]) =>
  path.reduce<unknown>((value, key) => (value !== null && typeof value === 'object' ? (value as Record<PropertyKey, unknown>)[key] : undefined), input)

const bound = (origin: string, op: string, limit: number | bigint) =>
  ['number', 'int', 'bigint', 'date'].includes(origin) ? `${origin} ${op} ${limit}` : `${origin} with length ${op} ${limit}`

function expected(issue: z.core.$ZodIssue): string {
  switch (issue.code) {
    case 'invalid_type':
      return issue.expected
    case 'too_big':
      return bound(issue.origin, issue.inclusive === false ? '<' : '<=', issue.maximum)
    case 'too_small':
      return bound(issue.origin, issue.inclusive === false ? '>' : '>=', issue.minimum)
    case 'invalid_format':
      return issue.format === 'regex' && issue.pattern ? `string matching ${issue.pattern}` : `${issue.format} string`
    case 'invalid_value':
      return `one of ${issue.values.map((v) => JSON.stringify(v)).join(', ')}`
    case 'not_multiple_of':
      return `multiple of ${issue.divisor}`
    case 'unrecognized_keys':
      return `no keys ${issue.keys.join(', ')}`
    default:
      return issue.message
  }
}

/** A zod failure as issues, each with the value found at its path in the raw input. */
export function zodIssues(error: z.ZodError, input: unknown): InputIssue[] {
  return error.issues.slice(0, MAX_ISSUES).map((issue) => ({
    path: issue.path.map(String).join('.') || '(root)',
    message: issue.message,
    received: received(valueAt(input, issue.path)),
    expected: expected(issue),
  }))
}

/** Two fields a tool takes one of at most: the issue names the second. */
export const notBoth = (input: Record<string, unknown>, first: string, second: string): InputIssue => ({
  path: second,
  message: `Give ${first} or ${second}, not both.`,
  received: received(input[second]),
  expected: `omitted when ${first} is given`,
})

/** Two fields a tool needs exactly one of, and the agent gave neither. */
export const oneOf = (first: string, second: string): InputIssue => ({
  path: first,
  message: `Give ${first} or ${second}.`,
  received: 'missing',
  expected: `${first} or ${second}`,
})
