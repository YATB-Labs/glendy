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
    // A refused input is the caller's mistake. Only here: a ZodError from a third party's answer elsewhere is a real failure.
    if (!isValidatorRejection(error)) captureServerException(error, 'server_function')
    throw error
  }
})

export const startInstance = createStart(() => ({
  requestMiddleware: [csrfMiddleware],
  functionMiddleware: [trackServerFunctionErrors],
}))
