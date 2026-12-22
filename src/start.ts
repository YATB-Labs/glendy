import { createCsrfMiddleware, createMiddleware, createStart } from '@tanstack/react-start'
import { ExpectedError } from '#/server/expected-error'
import { errorCode, log } from '#/server/log'
import { captureServerException } from '#/server/posthog'
import { isValidatorRejection } from '#/server/validator-error'

// Server functions are same-origin RPC; reject cross-site calls. /api/auth has Better Auth's own origin check.
const csrfMiddleware = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === 'serverFn',
})

const trackServerFunctionErrors = createMiddleware({ type: 'function' }).server(async ({ next }) => {
  try {
    return await next()
  } catch (error) {
    // Redirects and not-founds aren't Errors, and pass through.
    if (!(error instanceof Error)) throw error
    // A refused input is the caller's mistake.
    if (!isValidatorRejection(error)) {
      captureServerException(error, 'server_function')
      log('error', 'Server function failed', errorCode(error))
    }
    // The browser gets whatever is thrown here, and a database error's message holds its SQL and values. An ExpectedError,
    // so a page that calls the function doesn't report the same crash again. No `cause`: it would travel too.
    throw new ExpectedError('internal_error')
  }
})

// Start answers a crash in an API route with a 500 itself, so the Worker's own catch (src/server.ts) never sees it.
const trackRequestErrors = createMiddleware().server(async ({ next, request, handlerType }) => {
  try {
    return await next()
  } catch (error) {
    if (handlerType !== 'serverFn' && !request.signal.aborted) captureServerException(error, 'worker')
    throw error
  }
})

export const startInstance = createStart(() => ({
  requestMiddleware: [trackRequestErrors, csrfMiddleware],
  functionMiddleware: [trackServerFunctionErrors],
}))
