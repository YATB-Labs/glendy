// What TanStack Start's execValidator throws when a server function refuses its input.

const isIssue = (issue: unknown) => {
  const { message, path } = (issue ?? {}) as { message?: unknown; path?: unknown }
  return typeof message === 'string' && Array.isArray(path)
}

/** A plain Error whose message is the schema's issues as JSON. A ZodError is not one: it comes from a handler's own parse. */
export function isValidatorRejection(error: unknown) {
  // Strict, so a crash whose message only starts with "[" is still reported.
  if (!(error instanceof Error) || error.name !== 'Error' || !error.message.startsWith('[')) return false
  try {
    const issues: unknown = JSON.parse(error.message)
    return Array.isArray(issues) && issues.length > 0 && issues.every(isIssue)
  } catch {
    return false
  }
}
