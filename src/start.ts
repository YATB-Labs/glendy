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
    // Redirects and not-founds aren't Errors, and pass through.
    if (!(error instanceof Error)) throw error
    captureServerException(error, 'server_function')
    console.error(error)
    // The browser gets whatever is thrown here, and a database error's message holds its SQL and values.
    // eslint-disable-next-line preserve-caught-error -- a cause would travel to the browser too
    throw new Error('internal_error')
  }
})

export const startInstance = createStart(() => ({
  requestMiddleware: [csrfMiddleware],
  functionMiddleware: [trackServerFunctionErrors],
}))
