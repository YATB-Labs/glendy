import { createCsrfMiddleware, createStart } from '@tanstack/react-start'

// Server functions are same-origin RPC; reject cross-site calls. /api/auth has Better Auth's own origin check.
const csrfMiddleware = createCsrfMiddleware({
  filter: (ctx) => ctx.handlerType === 'serverFn',
})

export const startInstance = createStart(() => ({
  requestMiddleware: [csrfMiddleware],
}))
