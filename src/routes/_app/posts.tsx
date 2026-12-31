import { createFileRoute, redirect } from '@tanstack/react-router'
import { parseConnectReturn } from '#/components/connect-card'

// The page moved to /accounts. Old links keep working, with the result of an account connect.
export const Route = createFileRoute('/_app/posts')({
  validateSearch: parseConnectReturn,
  beforeLoad: ({ search }) => {
    throw redirect({ to: '/accounts', search })
  },
})
