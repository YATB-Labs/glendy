// What TanStack Start's execValidator throws when a server function refuses its input.
import { ZodError } from 'zod'

const isIssue = (issue: unknown) => {
  const { message, path } = (issue ?? {}) as { message?: unknown; path?: unknown }
  return typeof message === 'string' && Array.isArray(path)
}

/** A ZodError, or a plain Error whose message is a standard schema's issues as JSON. */
export function isValidatorRejection(error: unknown) {
  if (error instanceof ZodError) return true
  // Strict, so a crash whose message only starts with "[" is still reported.
  if (!(error instanceof Error) || error.name !== 'Error' || !error.message.startsWith('[')) return false
  try {
    const issues: unknown = JSON.parse(error.message)
    return Array.isArray(issues) && issues.length > 0 && issues.every(isIssue)
  } catch {
    return false
  }
}
