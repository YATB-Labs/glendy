import { createCsrfMiddleware, createMiddleware, createStart } from '@tanstack/react-start'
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
    // A refused input is the caller's mistake.
    if (!isValidatorRejection(error)) captureServerException(error, 'server_function')
    throw error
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
