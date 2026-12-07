import { createCsrfMiddleware, createMiddleware, createStart } from '@tanstack/react-start'
import { captureServerException } from '#/server/posthog'

// Server functions are same-origin RPC; reject cross-site calls. /api/auth has Better Auth's own origin check.
const csrfMiddleware = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === 'serverFn',
})

const trackServerFunctionErrors = createMiddleware({ type: 'function' }).server(async ({ next }) => {
  try {
    return await next()
  } catch (error) {
    if (error instanceof Error) captureServerException(error, 'server_function')
    throw error
  }
})

export const startInstance = createStart(() => ({
  requestMiddleware: [csrfMiddleware],
  functionMiddleware: [trackServerFunctionErrors],
}))
